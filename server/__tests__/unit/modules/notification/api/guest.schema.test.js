const validate = require('@middlewares/validate.middleware');
const schema = require('@modules/notification/api/guest.schema');

describe('notification/api/guest.schema', () => {
  it('sanitizes string unreadOnly values to booleans for the controller', () => {
    const req = { query: { page: '2', limit: '10', unreadOnly: 'true' } };
    const next = jest.fn();

    validate(schema.getNotifications)(req, {}, next);

    expect(next).toHaveBeenCalledWith();
    expect(req.query).toEqual({ page: 2, limit: 10, unreadOnly: true });
  });

  it('defaults unreadOnly to false', () => {
    const req = { query: {} };
    const next = jest.fn();

    validate(schema.getNotifications)(req, {}, next);

    expect(req.query).toEqual(expect.objectContaining({ unreadOnly: false }));
  });

  it('keeps supported category, type and priority filters', () => {
    const req = {
      query: { category: 'booking', type: 'booking_confirmed', priority: 'high' },
    };
    const next = jest.fn();

    validate(schema.getNotifications)(req, {}, next);

    expect(next).toHaveBeenCalledWith();
    expect(req.query).toEqual(
      expect.objectContaining({
        category: 'booking',
        type: 'booking_confirmed',
        priority: 'high',
      })
    );
  });

  it.each([
    ['category', 'nonsense'],
    ['type', 'nonsense'],
    ['priority', 'nonsense'],
  ])('rejects an unsupported %s filter', (key, value) => {
    const next = jest.fn();

    validate(schema.getNotifications)({ query: { [key]: value } }, {}, next);

    expect(next).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: 400,
        details: expect.objectContaining({ [key]: expect.any(String) }),
      })
    );
  });

  it('validates email preference toggles', () => {
    const req = { body: { transactionalEmail: false, marketingEmail: true } };
    const next = jest.fn();

    validate(schema.updatePreferences)(req, {}, next);

    expect(next).toHaveBeenCalledWith();
    expect(req.body).toEqual({ transactionalEmail: false, marketingEmail: true });
  });

  it('rejects an empty email preference update', () => {
    const next = jest.fn();

    validate(schema.updatePreferences)({ body: {} }, {}, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400 }));
  });
});
