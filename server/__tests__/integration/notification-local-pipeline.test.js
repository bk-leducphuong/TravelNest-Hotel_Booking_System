/** Real MySQL handoff/creation/outbox and SMTP to disposable Mailpit.
 * Only realtime broker publishing and the BullMQ wake-up are stubbed.
 */
jest.mock('@platform/realtime/publisher', () => ({
  publish: jest.fn(),
}));
jest.mock('@modules/notification/jobs', () => ({ wakeDelivery: jest.fn() }));

const { GenericContainer } = require('testcontainers');
const { uuidv7 } = require('uuidv7');
const db = require('@platform/database');
const { publish } = require('@platform/realtime/publisher');
const inbound = require('@modules/notification/repositories/inbound-event.repository');
const { processInboundEvents } = require('@modules/notification/services/processInboundEvents');
const { deliverPending } = require('@modules/notification/services/deliverPending');
const preferenceRepository = require('@modules/notification/repositories/preference.repository');
const preferenceMigration = require('../../infra/database/migrations/20261130020000-canonical-notification-preference-keys');

let mailpit;
let recipient;
let booking;

beforeAll(async () => {
  mailpit = await new GenericContainer('axllent/mailpit:latest')
    .withExposedPorts(1025, 8025)
    .start();
  process.env.SMTP_HOST = mailpit.getHost();
  process.env.SMTP_PORT = String(mailpit.getMappedPort(1025));
  process.env.SMTP_SECURE = 'false';
  process.env.SMTP_USER = '';
  process.env.SMTP_PASS = '';
  process.env.DEFAULT_FROM_EMAIL = 'notifications@example.test';
  process.env.NOTIFICATION_DELIVERY_ENABLED = 'true';
});

beforeEach(async () => {
  // Other suites share this disposable database. Start with an empty outbox so
  // batch-size and replay assertions concern only the event created here.
  await db.notification_deliveries.destroy({ where: {} });
  await db.notification_event_receipts.destroy({ where: {} });
  await db.notification_inbound_events.destroy({ where: {} });
  await db.notifications.destroy({ where: {} });
  publish.mockResolvedValue({ published: true, transport: 'test' });
  recipient = await db.users.create({
    email: `${uuidv7()}@example.test`,
    first_name: 'Mail',
    last_name: 'Test',
    status: 'active',
    preferred_locale: 'en',
  });
  const hotel = await db.hotels.create({
    name: 'Notification test hotel',
    latitude: 1,
    longitude: 1,
    status: 'active',
    timezone: 'Asia/Ho_Chi_Minh',
  });
  const room = await db.rooms.create({ hotel_id: hotel.id, room_name: 'Test room', quantity: 1 });
  booking = await db.bookings.create({
    buyer_id: recipient.id,
    hotel_id: hotel.id,
    room_id: room.id,
    booking_code: uuidv7(),
    status: 'pending_payment',
    check_in_date: '2026-12-05',
    check_out_date: '2026-12-08',
    number_of_guests: 1,
    quantity: 1,
    total_price: 125,
    currency: 'USD',
  });
});

afterAll(async () => {
  require('@modules/notification/adapters/email-adapter').closeTransport();
  if (mailpit) await mailpit.stop();
});

test('business rollback leaves no inbound work', async () => {
  const key = `rollback-${uuidv7()}`;
  await expect(
    db.sequelize.transaction(async (transaction) => {
      await inbound.record(key, 'payment.failed', { bookingId: booking.id }, { transaction });
      throw new Error('business operation failed');
    })
  ).rejects.toThrow('business operation failed');
  expect(await db.notification_inbound_events.count({ where: { event_key: key } })).toBe(0);
});

test('preference normalization preserves opt-outs and gives current template keys precedence', async () => {
  await db.notification_preferences.bulkCreate([
    {
      user_id: recipient.id,
      scope: 'type',
      preference_key: 'email.booking_confirmation',
      channel: 'email',
      enabled: false,
    },
    {
      user_id: recipient.id,
      scope: 'type',
      preference_key: 'email.payment_failure',
      channel: 'email',
      enabled: true,
    },
    {
      user_id: recipient.id,
      scope: 'type',
      preference_key: 'payment.failed.guest',
      channel: 'email',
      enabled: false,
    },
  ]);
  const queryInterface = db.sequelize.getQueryInterface();
  await preferenceMigration.up(queryInterface);
  await preferenceMigration.up(queryInterface);
  const preferences = await preferenceRepository.getEffectivePreferences(recipient.id);
  expect(preferences.overrides).toHaveLength(2);
  expect(preferences.overrides).toEqual(
    expect.arrayContaining([
      { templateKey: 'booking.confirmed.guest', channel: 'email', enabled: false },
      { templateKey: 'payment.failed.guest', channel: 'email', enabled: false },
    ])
  );
  for (const templateKey of ['booking.confirmed.guest', 'payment.failed.guest']) {
    await expect(
      preferenceRepository.shouldSendEmail({
        userId: recipient.id,
        templateKey,
        definition: { email: { policy: 'transactional', defaultEnabled: true } },
      })
    ).resolves.toBe(false);
  }
});

test('one local event creates inbox and email, survives repeat processing, and reaches SMTP', async () => {
  const key = `payment-failed-${uuidv7()}`;
  const payload = {
    bookingId: booking.id,
    buyerId: recipient.id,
    paymentIntentId: key,
    reason: 'Card declined',
  };
  await db.sequelize.transaction((transaction) =>
    inbound.record(key, 'payment.failed', payload, { transaction })
  );
  await inbound.record(key, 'payment.failed', payload);
  await processInboundEvents();
  await processInboundEvents();

  expect(await db.notifications.count({ where: { receiver_id: recipient.id } })).toBe(1);
  const rows = await db.notification_deliveries.findAll({ where: { recipient_id: recipient.id } });
  expect(rows.map((row) => row.channel).sort()).toEqual(['email', 'in_app']);

  const first = await deliverPending();
  expect(first.failed).toBe(0);
  const deliveries = await db.notification_deliveries.findAll({
    where: { recipient_id: recipient.id },
  });
  expect(deliveries.every((row) => row.status === 'completed')).toBe(true);
  expect((await deliverPending()).claimed).toBe(0);

  const base = `http://${mailpit.getHost()}:${mailpit.getMappedPort(8025)}`;
  const list = await (await fetch(`${base}/api/v1/messages`)).json();
  const messages = list.messages.filter((message) =>
    message.To.some((to) => to.Address === recipient.email)
  );
  expect(messages).toHaveLength(1);
  const mail = await (await fetch(`${base}/api/v1/message/${messages[0].ID}`)).json();
  expect(mail.Subject).toContain('Payment Failed');
  expect(mail.Text).toContain('Card declined');
  expect(mail.HTML).not.toContain('undefined');
});

afterAll(require('./cleanup').closeAppResources);
