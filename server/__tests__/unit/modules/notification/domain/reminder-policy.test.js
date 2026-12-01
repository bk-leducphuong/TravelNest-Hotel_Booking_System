const {
  addDaysToDateString,
  isCheckInReminderDue,
  isPaymentDueReminderDue,
  localDateString,
  normalizeDateOnly,
} = require('@modules/notification/domain/reminder-policy');

describe('notification/domain/reminder-policy', () => {
  it('adds days across month and year boundaries', () => {
    expect(addDaysToDateString('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysToDateString('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('normalizes date-only and timestamp values', () => {
    expect(normalizeDateOnly('2026-12-01')).toBe('2026-12-01');
    expect(normalizeDateOnly(new Date('2026-12-01T23:00:00.000Z'))).toBe('2026-12-01');
  });

  it('uses the hotel time zone rather than the server zone', () => {
    const instant = new Date('2026-11-30T17:30:00.000Z'); // 00:30 on Dec 1 in Vietnam
    expect(localDateString(instant, 'Asia/Ho_Chi_Minh')).toBe('2026-12-01');
    expect(localDateString(instant, 'UTC')).toBe('2026-11-30');
  });

  it('is due at 09:00 hotel-local on the day before check-in', () => {
    const now = new Date('2026-11-30T02:00:00.000Z'); // 09:00 Vietnam
    expect(
      isCheckInReminderDue({ now, checkInDate: '2026-12-01', timeZone: 'Asia/Ho_Chi_Minh' })
    ).toBe(true);

    const beforeNine = new Date('2026-11-30T01:59:00.000Z'); // 08:59 Vietnam
    expect(
      isCheckInReminderDue({
        now: beforeNine,
        checkInDate: '2026-12-01',
        timeZone: 'Asia/Ho_Chi_Minh',
      })
    ).toBe(false);
  });

  it('does not send when check-in is not tomorrow or has started', () => {
    const now = new Date('2026-11-30T02:00:00.000Z');
    expect(
      isCheckInReminderDue({ now, checkInDate: '2026-12-02', timeZone: 'Asia/Ho_Chi_Minh' })
    ).toBe(false);
    expect(
      isCheckInReminderDue({ now, checkInDate: '2026-11-30', timeZone: 'Asia/Ho_Chi_Minh' })
    ).toBe(false);
  });

  it('handles a DST transition using the IANA zone', () => {
    // 2026-03-08 is the US DST start. On 2026-03-07 at 09:00 EST the reminder
    // for a 2026-03-08 check-in is due.
    const now = new Date('2026-03-07T14:00:00.000Z'); // 09:00 EST
    expect(
      isCheckInReminderDue({
        now,
        checkInDate: '2026-03-08',
        timeZone: 'America/New_York',
      })
    ).toBe(true);

    // One hour earlier is 08:00 EST and not due yet.
    expect(
      isCheckInReminderDue({
        now: new Date('2026-03-07T13:00:00.000Z'),
        checkInDate: '2026-03-08',
        timeZone: 'America/New_York',
      })
    ).toBe(false);
  });

  it('falls back to UTC for an invalid or missing time zone', () => {
    const now = new Date('2026-11-30T09:00:00.000Z');
    expect(isCheckInReminderDue({ now, checkInDate: '2026-12-01' })).toBe(true);
    expect(isCheckInReminderDue({ now, checkInDate: '2026-12-01', timeZone: 'Not/AZone' })).toBe(
      true
    );
  });

  it('sends a payment reminder only within the lead window', () => {
    const now = new Date('2026-11-30T10:00:00.000Z');
    const due = new Date('2026-11-30T10:15:00.000Z');
    const created = new Date('2026-11-30T09:00:00.000Z');

    expect(isPaymentDueReminderDue({ now, paymentDueAt: due, bookingCreatedAt: created })).toBe(
      true
    );

    expect(
      isPaymentDueReminderDue({
        now,
        paymentDueAt: new Date('2026-11-30T10:16:00.000Z'),
        bookingCreatedAt: created,
      })
    ).toBe(false);

    expect(
      isPaymentDueReminderDue({
        now,
        paymentDueAt: new Date('2026-11-30T09:59:00.000Z'),
        bookingCreatedAt: created,
      })
    ).toBe(false);
  });

  it('skips bookings whose payment window is shorter than 30 minutes', () => {
    const now = new Date('2026-11-30T10:00:00.000Z');
    const due = new Date('2026-11-30T10:15:00.000Z');

    expect(
      isPaymentDueReminderDue({
        now,
        paymentDueAt: due,
        bookingCreatedAt: new Date('2026-11-30T09:55:00.000Z'),
      })
    ).toBe(false);
  });
});
