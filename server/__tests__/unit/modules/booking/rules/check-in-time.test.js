const {
  getHotelCheckInDateTime,
  getTimezoneOffset,
} = require('@modules/booking/rules/check-in-time');

describe('booking/rules/check-in-time', () => {
  it('accepts an ISO date string', () => {
    expect(getHotelCheckInDateTime('2027-01-27', '14:00:00', 'Europe/London').toISOString()).toBe(
      '2027-01-27T14:00:00.000Z'
    );
  });

  it('accepts a Joi Date (UTC midnight) without stringifying it', () => {
    const date = new Date('2027-01-27T00:00:00.000Z');
    expect(getHotelCheckInDateTime(date, '14:00:00', 'Europe/London').toISOString()).toBe(
      '2027-01-27T14:00:00.000Z'
    );
  });

  it('computes the timezone offset', () => {
    const offset = getTimezoneOffset(new Date('2027-01-27T12:00:00.000Z'), 'UTC');
    expect(offset).toBe(0);
  });
});
