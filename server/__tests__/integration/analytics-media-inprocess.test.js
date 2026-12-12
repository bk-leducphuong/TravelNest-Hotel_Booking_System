const { Op } = require('sequelize');
const { uuidv7 } = require('uuidv7');

const {
  analytics_search_logs: searchLogs,
  analytics_hotel_view_events: viewEvents,
  images,
  image_variants: imageVariants,
} = require('@platform/database');
const analyticsRepository = require('@modules/analytics/repositories/analytics.repository');
const {
  insertSearchLog,
  insertHotelViewEvent,
  purgeSearchLogsBefore,
} = require('@modules/analytics/repositories/analytics-ingestion.repository');
const mapper = require('@modules/analytics/services/analytics-event.mapper');
const imageRepository = require('@modules/media/repositories/image.repository');
const imageProcessingRepository = require('@modules/media/repositories/image-processing.repository');

const DAY = 24 * 60 * 60 * 1000;
const now = Date.now();

function daysFromNow(days) {
  return new Date(now + days * DAY);
}

function searchRow(overrides = {}) {
  return {
    search_id: uuidv7(),
    user_id: 'user-1',
    destination_id: 'destination-1',
    destination_type: 'city',
    latitude: 21.03,
    longitude: 105.8,
    radius: 5,
    search_time: daysFromNow(-1),
    adults: 2,
    children: 1,
    rooms: 1,
    check_in_date: daysFromNow(1).toISOString().slice(0, 10),
    check_out_date: daysFromNow(4).toISOString().slice(0, 10),
    nights: 3,
    is_deleted: false,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  };
}

function viewRow(overrides = {}) {
  const eventId = uuidv7();
  return mapper.view({
    eventId,
    occurredAt: daysFromNow(-1),
    hotelId: 'hotel-1',
    userId: 'user-1',
    sessionId: 'session-1',
    ipAddress: '203.0.113.10',
    userAgent: 'jest',
    ...overrides,
  });
}

const createdImageIds = [];
const createdSearchIds = [];

beforeAll(async () => {
  await searchLogs.destroy({ where: { search_id: { [Op.like]: '%' } } });
  await viewEvents.destroy({ where: { event_id: { [Op.like]: '%' } } });

  const first = searchRow({ search_id: 'itest-search-1', user_id: 'user-1' });
  const second = searchRow({
    search_id: 'itest-search-2',
    user_id: 'user-2',
    search_time: daysFromNow(-2),
  });
  const noDestination = searchRow({
    search_id: 'itest-search-3',
    user_id: 'user-1',
    destination_id: null,
    destination_type: '',
    search_time: daysFromNow(-3),
  });

  createdSearchIds.push(first.search_id, second.search_id, noDestination.search_id);
  await searchLogs.bulkCreate([first, second, noDestination]);

  await viewEvents.bulkCreate([
    viewRow({ hotelId: 'itest-hotel-1' }),
    viewRow({ hotelId: 'itest-hotel-1', userId: 'user-2' }),
    viewRow({ hotelId: 'itest-hotel-2' }),
  ]);
});

afterAll(async () => {
  await searchLogs.destroy({ where: { search_id: { [Op.in]: createdSearchIds } } });
  await viewEvents.destroy({ where: { hotel_id: { [Op.like]: 'itest-%' } } });
  await imageVariants.destroy({ where: { image_id: { [Op.in]: createdImageIds } } });
  await images.destroy({ where: { id: { [Op.in]: createdImageIds } } });
});

describe('analytics reads (in-process)', () => {
  it('returns trending hotels ordered by view count', async () => {
    const rows = await analyticsRepository.getTrendingHotels({ limit: 10, days: 2 });

    expect(rows[0]).toEqual({ hotelId: 'itest-hotel-1', views: 2 });
    expect(rows).toEqual(expect.arrayContaining([{ hotelId: 'itest-hotel-2', views: 1 }]));
  });

  it('returns trending destinations with unique users', async () => {
    const rows = await analyticsRepository.getTrendingDestinations({ limit: 5, days: 30 });

    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          destinationId: 'destination-1',
          destinationType: 'city',
          searchCount: 2,
          uniqueUsers: 2,
        }),
      ])
    );
  });

  it('aggregates search demand by check-in date and destination', async () => {
    const rows = await analyticsRepository.getSearchDemand({ nextDays: 30, limit: 50 });

    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          destinationId: 'destination-1',
          searchCount: 2,
          avgNights: 3,
          avgGuests: 3,
        }),
      ])
    );
  });

  it('returns the user search summary and recent searches', async () => {
    const summary = await analyticsRepository.getUserSearchSummary('user-1');

    expect(summary).toMatchObject({
      userId: 'user-1',
      totalSearches: 2,
      locationsVisited: ['destination-1'],
      uniqueLocations: 1,
    });
    expect(summary.lastSearchTime).toMatch(/T.*Z$/);

    const searches = await analyticsRepository.getUserSearches('user-1', { limit: 10 });
    expect(searches).toHaveLength(2);
    expect(searches[0].searchId).toBe('itest-search-1');
    expect(searches[0].checkInDate).toMatch(/T00:00:00\.000Z$/);
  });

  it('returns null for a user with no searches', async () => {
    await expect(analyticsRepository.getUserSearchSummary('missing-user')).resolves.toBeNull();
  });
});

describe('analytics writes and purge', () => {
  it('inserts idempotently on the event id', async () => {
    const row = searchRow({ search_id: 'itest-search-duplicate' });
    createdSearchIds.push(row.search_id);

    await insertSearchLog(row);
    await insertSearchLog(row);

    await expect(searchLogs.count({ where: { search_id: row.search_id } })).resolves.toBe(1);
  });

  it('purges rows older than the cutoff in batches', async () => {
    const oldRow = searchRow({
      search_id: 'itest-search-old',
      search_time: new Date(now - 800 * DAY),
    });
    createdSearchIds.push(oldRow.search_id);
    await insertSearchLog(oldRow);

    const deleted = await purgeSearchLogsBefore(new Date(now - 700 * DAY), 1);

    expect(deleted).toBe(1);
    await expect(searchLogs.count({ where: { search_id: oldRow.search_id } })).resolves.toBe(0);
  });
});

describe('media image persistence', () => {
  it('creates a variant once and marks the image active', async () => {
    const imageId = uuidv7();
    createdImageIds.push(imageId);

    await images.create({
      id: imageId,
      entity_type: 'hotel',
      entity_id: 'itest-hotel-1',
      bucket_name: 'uploads',
      object_key: `hotel/itest-hotel-1/${imageId}.jpg`,
      original_filename: 'photo.jpg',
      file_size: 100,
      mime_type: 'image/jpeg',
      status: 'processing',
      uploaded_at: new Date(now - 20 * 60 * 1000),
    });

    const stuck = await imageProcessingRepository.findProcessingOlderThan(
      new Date(now - 15 * 60 * 1000)
    );
    expect(stuck.map((row) => row.id)).toContain(imageId);

    const variant = {
      id: uuidv7(),
      imageId,
      variantType: 'medium_webp',
      bucketName: 'uploads',
      objectKey: `hotel/itest-hotel-1/${imageId}_medium.webp`,
      fileSize: 80,
      width: 800,
      height: 600,
    };

    await imageProcessingRepository.createVariantIfMissing(variant);
    await imageProcessingRepository.createVariantIfMissing({ ...variant, id: uuidv7() });

    await expect(imageVariants.count({ where: { image_id: imageId } })).resolves.toBe(1);

    await imageProcessingRepository.markProcessed(imageId, { width: 1600, height: 1200 });
    const image = await imageRepository.findById(imageId);
    expect(image.status).toBe('active');
    expect(image.width).toBe(1600);

    const stored = await images.findOne({ where: { id: imageId } });
    expect(stored.has_thumbnail).toBe(true);
  });

  it('keeps a single active primary image per entity', async () => {
    const firstId = uuidv7();
    const secondId = uuidv7();
    createdImageIds.push(firstId, secondId);

    for (const [id, isPrimary] of [
      [firstId, true],
      [secondId, null],
    ]) {
      await images.create({
        id,
        entity_type: 'hotel',
        entity_id: 'itest-primary-hotel',
        bucket_name: 'uploads',
        object_key: `hotel/itest-primary-hotel/${id}.jpg`,
        original_filename: 'photo.jpg',
        file_size: 100,
        mime_type: 'image/jpeg',
        status: 'active',
        is_primary: isPrimary,
      });
    }

    await imageRepository.setPrimaryImage('hotel', 'itest-primary-hotel', secondId);

    const rows = await images.findAll({ where: { entity_id: 'itest-primary-hotel' } });
    expect(rows.find((row) => row.id === secondId).is_primary).toBe(true);
    expect(rows.find((row) => row.id === firstId).is_primary).not.toBe(true);
  });

  it('clears the primary flag on soft delete so later primary deletes do not conflict', async () => {
    const firstId = uuidv7();
    const secondId = uuidv7();
    createdImageIds.push(firstId, secondId);

    const makePrimary = (id) =>
      images.create({
        id,
        entity_type: 'hotel',
        entity_id: 'itest-delete-primary-hotel',
        bucket_name: 'uploads',
        object_key: `hotel/itest-delete-primary-hotel/${id}.jpg`,
        original_filename: 'photo.jpg',
        file_size: 100,
        mime_type: 'image/jpeg',
        status: 'active',
        is_primary: true,
      });

    await makePrimary(firstId);
    await imageRepository.softDeleteImage(firstId);
    const deleted = await images.findOne({ where: { id: firstId } });
    expect(deleted.status).toBe('deleted');
    expect(deleted.is_primary).not.toBe(true);

    await makePrimary(secondId);
    await expect(imageRepository.softDeleteImage(secondId)).resolves.toBe(1);
  });
});

afterAll(require('./cleanup').closeAppResources);
