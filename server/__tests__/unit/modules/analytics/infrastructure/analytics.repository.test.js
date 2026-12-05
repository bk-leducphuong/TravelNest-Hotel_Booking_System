const {
  clamp,
  startOfDayUtc,
  toSqlDate,
  toSqlDateTime,
} = require('@modules/analytics/infrastructure/analytics.repository');

describe('analytics repository helpers', () => {
  it('clamps limits the way the Go service did', () => {
    expect(clamp(10, 10, 1, 100)).toBe(10);
    expect(clamp(0, 10, 1, 100)).toBe(10);
    expect(clamp(undefined, 5, 1, 100)).toBe(5);
    expect(clamp(-5, 10, 1, 100)).toBe(1);
    expect(clamp(1000, 10, 1, 100)).toBe(100);
    expect(clamp('7', 10, 1, 100)).toBe(7);
  });

  it('computes UTC day boundaries', () => {
    const start = startOfDayUtc(new Date('2026-03-15T23:59:59.999Z'));
    expect(start.toISOString()).toBe('2026-03-15T00:00:00.000Z');
  });

  it('formats MySQL date and datetime replacements in UTC', () => {
    const date = new Date('2026-03-15T10:20:30.456Z');
    expect(toSqlDate(date)).toBe('2026-03-15');
    expect(toSqlDateTime(date)).toBe('2026-03-15 10:20:30');
  });
});
