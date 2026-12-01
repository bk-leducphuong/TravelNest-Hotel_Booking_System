jest.mock('@platform/database', () => ({
  notification_preferences: { findAll: jest.fn(), upsert: jest.fn() },
}));

const { notification_preferences: Preference } = require('@platform/database');
const preferenceRepository = require('@modules/notification/infrastructure/preference.repository');

function pref(scope, key, enabled) {
  return { scope, preference_key: key, channel: 'email', enabled };
}

const transactionalDefinition = { email: { policy: 'transactional', defaultEnabled: true } };
const optionalDefinition = { email: { policy: 'optional', defaultEnabled: false } };
const marketingDefinition = { email: { policy: 'marketing', defaultEnabled: false } };

describe('notification/infrastructure/preference.repository', () => {
  beforeEach(() => {
    Preference.findAll.mockResolvedValue([]);
    Preference.upsert.mockResolvedValue([{}, true]);
  });

  it('defaults transactional email on and optional/marketing email off', async () => {
    await expect(
      preferenceRepository.shouldSendEmail({
        userId: 'u1',
        templateKey: 'booking.new.property',
        definition: transactionalDefinition,
      })
    ).resolves.toBe(true);

    await expect(
      preferenceRepository.shouldSendEmail({
        userId: 'u1',
        templateKey: 'review.new.property',
        definition: optionalDefinition,
      })
    ).resolves.toBe(false);

    await expect(
      preferenceRepository.shouldSendEmail({
        userId: 'u1',
        templateKey: 'promotion.any',
        definition: marketingDefinition,
      })
    ).resolves.toBe(false);
  });

  it('respects explicit channel opt-outs and opt-ins', async () => {
    Preference.findAll.mockResolvedValue([
      pref('transactional', 'all', false),
      pref('marketing', 'all', true),
    ]);

    await expect(
      preferenceRepository.shouldSendEmail({
        userId: 'u1',
        templateKey: 'payment.refund.guest',
        definition: transactionalDefinition,
      })
    ).resolves.toBe(false);

    await expect(
      preferenceRepository.shouldSendEmail({
        userId: 'u1',
        templateKey: 'promotion.any',
        definition: marketingDefinition,
      })
    ).resolves.toBe(true);
  });

  it('prefers a per-template override over the channel policy', async () => {
    Preference.findAll.mockResolvedValue([
      pref('optional', 'all', true),
      pref('type', 'review.new.property', false),
    ]);

    await expect(
      preferenceRepository.shouldSendEmail({
        userId: 'u1',
        templateKey: 'review.new.property',
        definition: optionalDefinition,
      })
    ).resolves.toBe(false);
  });

  it('returns effective toggles plus type overrides', async () => {
    Preference.findAll.mockResolvedValue([
      pref('transactional', 'all', true),
      pref('optional', 'all', true),
      pref('type', 'review.new.property', false),
    ]);

    await expect(preferenceRepository.getEffectivePreferences('u1')).resolves.toEqual({
      transactionalEmail: true,
      optionalEmails: true,
      marketingEmail: false,
      overrides: [{ templateKey: 'review.new.property', channel: 'email', enabled: false }],
    });
  });

  it('only upserts provided global toggles', async () => {
    await preferenceRepository.setGlobalPreferences('u1', { marketingEmail: true });

    expect(Preference.upsert).toHaveBeenCalledTimes(1);
    expect(Preference.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'u1',
        scope: 'marketing',
        preference_key: 'all',
        channel: 'email',
        enabled: true,
      }),
      expect.anything()
    );
  });
});
