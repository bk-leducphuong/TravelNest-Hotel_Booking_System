const {
  calculateNights,
  search,
  toDateOnly,
  view,
} = require('@modules/analytics/application/analytics-event.mapper');

describe('analytics event mapper', () => {
  it('parses date-only and ISO values into UTC midnight', () => {
    expect(toDateOnly('2026-11-10').toISOString()).toBe('2026-11-10T00:00:00.000Z');
    expect(toDateOnly('2026-11-10T18:30:00.000Z').toISOString()).toBe('2026-11-10T00:00:00.000Z');
    expect(toDateOnly(new Date('2026-11-10T18:30:00.000Z')).toISOString()).toBe(
      '2026-11-10T00:00:00.000Z'
    );
  });

  it('maps missing and empty dates to null', () => {
    expect(toDateOnly(null)).toBeNull();
    expect(toDateOnly(undefined)).toBeNull();
    expect(toDateOnly('')).toBeNull();
    expect(toDateOnly('not-a-date')).toBeNull();
  });

  it('clamps nights to zero for missing or reversed dates', () => {
    expect(calculateNights(null, new Date('2026-11-10T00:00:00Z'))).toBe(0);
    expect(
      calculateNights(new Date('2026-11-10T00:00:00Z'), new Date('2026-11-08T00:00:00Z'))
    ).toBe(0);
    expect(
      calculateNights(new Date('2026-11-10T00:00:00Z'), new Date('2026-11-13T00:00:00Z'))
    ).toBe(3);
  });

  it('builds a search row with Go-compatible defaults', () => {
    const row = search({
      eventId: 'event-1',
      occurredAt: new Date('2026-11-01T10:00:00Z'),
      checkInDate: '2026-11-10',
      checkOutDate: '2026-11-13',
      adults: 2,
      children: undefined,
      rooms: undefined,
      destinationType: undefined,
    });

    expect(row).toMatchObject({
      search_id: 'event-1',
      user_id: null,
      destination_id: null,
      destination_type: '',
      latitude: null,
      longitude: null,
      radius: null,
      adults: 2,
      children: 0,
      rooms: 1,
      nights: 3,
      is_deleted: false,
    });
  });

  it('builds a view row with string defaults', () => {
    const row = view({
      eventId: 'event-2',
      hotelId: 'hotel-1',
      occurredAt: new Date('2026-11-01T10:00:00Z'),
    });

    expect(row).toMatchObject({
      event_id: 'event-2',
      hotel_id: 'hotel-1',
      user_id: null,
      session_id: '',
      ip_address: '',
      user_agent: '',
    });
  });
});
