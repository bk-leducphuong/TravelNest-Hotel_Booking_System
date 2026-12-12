const ApiError = require('@shared/ApiError');
const { auditService } = require('@platform/audit');
const hotelRepository = require('../repositories/hotel.repository');
const roomRepository = require('../repositories/room-admin.repository');

/**
 * Paginated hotel list for the back-office.
 */
async function listHotels(filters = {}) {
  const page = Math.max(parseInt(filters.page, 10) || 1, 1);
  const limit = Math.min(Math.max(parseInt(filters.limit, 10) || 20, 1), 100);

  const result = await hotelRepository.findAllForAdmin({
    search: filters.search,
    status: filters.status,
    cityId: filters.cityId,
    hotelIds: filters.hotelIds,
    limit,
    offset: (page - 1) * limit,
  });

  return {
    hotels: result.rows,
    page,
    limit,
    total: result.count,
  };
}

/**
 * Hotel detail for the property editor: the hotel plus its rooms and active
 * policies.
 */
async function getHotel(hotelId) {
  const hotel = await hotelRepository.findByIdForAdmin(hotelId);

  if (!hotel) {
    throw new ApiError(404, 'HOTEL_NOT_FOUND', 'Hotel not found');
  }

  const [rooms, policies] = await Promise.all([
    roomRepository.findByHotelId(hotelId),
    hotelRepository.findPoliciesByHotelId(hotelId),
  ]);

  return { hotel, rooms, policies };
}

/** Input field -> hotels column. Only these are editable through the back-office. */
const EDITABLE_FIELDS = {
  name: 'name',
  description: 'description',
  address: 'address',
  cityId: 'city_id',
  countryId: 'country_id',
  phoneNumber: 'phone_number',
  latitude: 'latitude',
  longitude: 'longitude',
  hotelClass: 'hotel_class',
  checkInTime: 'check_in_time',
  checkOutTime: 'check_out_time',
  checkInPolicy: 'check_in_policy',
  checkOutPolicy: 'check_out_policy',
  minPrice: 'min_price',
  status: 'status',
  timezone: 'timezone',
};

/**
 * Update a hotel's editable fields. Audited.
 */
async function updateHotel(hotelId, payload = {}, { actorUserId, requestId } = {}) {
  const existing = await hotelRepository.findByIdForAdmin(hotelId);

  if (!existing) {
    throw new ApiError(404, 'HOTEL_NOT_FOUND', 'Hotel not found');
  }

  const values = {};
  for (const [input, column] of Object.entries(EDITABLE_FIELDS)) {
    if (payload[input] !== undefined) {
      values[column] = payload[input];
    }
  }

  if (Object.keys(values).length === 0) {
    throw new ApiError(
      400,
      'NO_HOTEL_CHANGES',
      `No editable fields provided (${Object.keys(EDITABLE_FIELDS).join(', ')})`
    );
  }

  await hotelRepository.updateHotel(hotelId, values);

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'hotel.updated',
    entityType: 'hotel',
    entityId: hotelId,
    hotelId,
    before: existing.toJSON ? existing.toJSON() : existing,
    after: values,
    requestId,
  });

  const hotel = await hotelRepository.findByIdForAdmin(hotelId);
  return { hotel };
}

module.exports = { listHotels, getHotel, updateHotel, EDITABLE_FIELDS };
