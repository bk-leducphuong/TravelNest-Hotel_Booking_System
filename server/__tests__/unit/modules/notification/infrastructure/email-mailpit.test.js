const {
  EMAIL_TEMPLATE_KEYS,
  getTemplateDefinition,
} = require('@modules/notification/domain/template-registry');
const { renderEmail } = require('@modules/notification/domain/render-template');
const { sendEmail, isEnabled } = require('@modules/notification/infrastructure/email-adapter');

/**
 * Mailpit smoke test for every email-enabled template.
 *
 * Skipped by default. Run against the local Compose stack with:
 *
 *   NOTIFICATION_MAILPIT_TEST=1 \
 *   SMTP_HOST=127.0.0.1 SMTP_PORT=1025 DEFAULT_FROM_EMAIL=notifications@travelnest.local \
 *   MAILPIT_HTTP_URL=http://127.0.0.1:8025 \
 *   yarn workspace @travelnest/server test:unit -- email-mailpit
 */
const enabled = process.env.NOTIFICATION_MAILPIT_TEST === '1';
const maybe = enabled ? describe : describe.skip;

function variablesFor(definition) {
  const variables = {};
  for (const [name, type] of Object.entries({
    ...definition.requiredVariables,
    ...definition.emailRequiredVariables,
  })) {
    if (type === 'number' || type === 'money') variables[name] = 25;
    else if (type === 'date') variables[name] = '2026-12-01';
    else if (type === 'datetime') variables[name] = '2026-12-01T12:00:00.000Z';
    else if (type === 'boolean') variables[name] = true;
    else variables[name] = `Mailpit ${name}`;
  }
  if (definition.format?.amount === 'money') variables.currency = 'USD';
  if (definition.format?.checkInDate === 'date') {
    variables.checkInDate = '2026-12-01';
    variables.checkOutDate = '2026-12-03';
  }
  return variables;
}

maybe('notification email Mailpit smoke test', () => {
  beforeAll(() => {
    process.env.SMTP_HOST = process.env.SMTP_HOST || '127.0.0.1';
    process.env.SMTP_PORT = process.env.SMTP_PORT || '1025';
    process.env.SMTP_SECURE = process.env.SMTP_SECURE || 'false';
    process.env.DEFAULT_FROM_EMAIL =
      process.env.DEFAULT_FROM_EMAIL || 'notifications@travelnest.local';
  });

  it('has SMTP configured', () => {
    expect(isEnabled()).toBe(true);
  });

  it('sends every enabled email template to Mailpit', async () => {
    const sentKeys = [];
    for (const key of EMAIL_TEMPLATE_KEYS) {
      const definition = getTemplateDefinition(key);
      const email = renderEmail(key, {
        locale: 'en',
        variables: variablesFor(definition),
      });

      await sendEmail({
        to: `mailpit+${key.replace(/[^a-z0-9]/gi, '-')}@example.com`,
        subject: email.subject,
        html: email.html,
        text: email.text,
        deliveryKey: `mailpit-${key}`,
      });
      sentKeys.push(key);
    }

    const base = (process.env.MAILPIT_HTTP_URL || 'http://127.0.0.1:8025').replace(/\/+$/, '');
    const response = await fetch(`${base}/api/v1/messages?limit=100`);
    expect(response.ok).toBe(true);

    const payload = await response.json();
    const messages = payload.messages || [];
    expect(payload.total ?? messages.length).toBeGreaterThanOrEqual(sentKeys.length);
  });
});
