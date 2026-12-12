jest.mock('@modules/catalog/services/getHotelDetails', () => ({ getHotelDetails: jest.fn() }));
jest.mock('@modules/catalog/services/getHotelPolicies', () => ({ getHotelPolicies: jest.fn() }));
jest.mock('@modules/catalog/services/getNearbyPlaces', () => ({ getNearbyPlaces: jest.fn() }));
jest.mock('@modules/catalog/services/getHotelsByIds', () => ({ getHotelsByIds: jest.fn() }));
jest.mock('@modules/catalog/services/getRecentlyViewedHotels', () => ({
  getRecentlyViewedHotels: jest.fn(),
}));
jest.mock('@modules/catalog/services/getTrendingHotels', () => ({ getTrendingHotels: jest.fn() }));
jest.mock('@modules/catalog/services/searchRooms', () => ({ searchRooms: jest.fn() }));
jest.mock('@modules/catalog/services/recordRecentlyViewedHotel', () => ({
  recordRecentlyViewedHotel: jest.fn(),
}));
jest.mock('@modules/analytics', () => ({
  hotelViewEvents: { publishHotelViewEvent: jest.fn() },
}));

const controller = require('@modules/catalog/hotel.controller');
const { getHotelDetails } = require('@modules/catalog/services/getHotelDetails');
const { searchRooms } = require('@modules/catalog/services/searchRooms');
const {
  recordRecentlyViewedHotel,
} = require('@modules/catalog/services/recordRecentlyViewedHotel');
const { hotelViewEvents } = require('@modules/analytics');

beforeEach(() => {
  hotelViewEvents.publishHotelViewEvent.mockResolvedValue(undefined);
  recordRecentlyViewedHotel.mockResolvedValue(undefined);
});

it('returns hotel details with parsed stay options and records the authenticated view', async () => {
  const req = global.testUtils.mockRequest({
    params: { hotelId: 'hotel-1' },
    query: {
      checkInDate: '2026-12-20',
      checkOutDate: '2026-12-22',
      numberOfRooms: '2',
      numberOfGuests: '3',
    },
    user: { id: 'user-1' },
    auth: { subject: 'keycloak-1' },
    ip: '127.0.0.1',
    get: () => 'test-agent',
  });
  const res = global.testUtils.mockResponse();
  const hotel = { id: 'hotel-1', name: 'Test hotel' };
  getHotelDetails.mockResolvedValue(hotel);

  await controller.getHotelDetails(req, res);

  expect(getHotelDetails).toHaveBeenCalledWith('hotel-1', {
    checkInDate: '2026-12-20',
    checkOutDate: '2026-12-22',
    numberOfNights: 2,
    numberOfRooms: 2,
    numberOfGuests: 3,
  });
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.json).toHaveBeenCalledWith({ data: hotel });
  expect(hotelViewEvents.publishHotelViewEvent).toHaveBeenCalledWith({
    hotelId: 'hotel-1',
    userId: 'user-1',
    sessionId: 'keycloak-1',
    ipAddress: '127.0.0.1',
    userAgent: 'test-agent',
  });
  expect(recordRecentlyViewedHotel).toHaveBeenCalledWith('user-1', 'hotel-1');
});

it('returns anonymous details even if background view tracking fails', async () => {
  const req = global.testUtils.mockRequest({
    params: { hotelId: 'hotel-1' },
    get: () => undefined,
  });
  const res = global.testUtils.mockResponse();
  getHotelDetails.mockResolvedValue({ id: 'hotel-1' });
  hotelViewEvents.publishHotelViewEvent.mockRejectedValue(new Error('queue unavailable'));

  await controller.getHotelDetails(req, res);

  expect(res.json).toHaveBeenCalledWith({ data: { id: 'hotel-1' } });
  expect(recordRecentlyViewedHotel).not.toHaveBeenCalled();
});

it('uses default room pagination and preserves the API response envelope', async () => {
  const req = global.testUtils.mockRequest({ params: { hotelId: 'hotel-1' } });
  const res = global.testUtils.mockResponse();
  searchRooms.mockResolvedValue({ rooms: [{ id: 'room-1' }], page: 1, limit: 20, total: 1 });

  await controller.searchRooms(req, res);

  expect(searchRooms).toHaveBeenCalledWith('hotel-1', {
    checkInDate: undefined,
    checkOutDate: undefined,
    numberOfNights: undefined,
    numberOfRooms: 1,
    numberOfGuests: undefined,
    page: 1,
    limit: 20,
  });
  expect(res.json).toHaveBeenCalledWith({
    data: [{ id: 'room-1' }],
    meta: { page: 1, limit: 20, total: 1 },
  });
});
