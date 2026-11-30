const {
  EMAIL_TEMPLATE_KEYS,
  TEMPLATE_REGISTRY,
  getInAppTemplateKey,
  getTemplateDefinition,
} = require('@modules/notification/domain/template-registry');
const {
  TemplateError,
  renderEmail,
  renderInApp,
} = require('@modules/notification/domain/render-template');

describe('notification/domain/template-registry', () => {
  it('registers both locales for every in-app template', () => {
    const en = require('@modules/notification/domain/templates/en');
    const vi = require('@modules/notification/domain/templates/vi');

    for (const [key, definition] of Object.entries(TEMPLATE_REGISTRY)) {
      if (!definition.channels.includes('in_app')) continue;
      expect(en[key]).toBeDefined();
      expect(vi[key]).toBeDefined();
    }
  });

  it('has a stable version for every template and email content for email templates', () => {
    for (const definition of Object.values(TEMPLATE_REGISTRY)) {
      expect(Number.isInteger(definition.version)).toBe(true);
      expect(definition.version).toBeGreaterThan(0);
    }
    expect(EMAIL_TEMPLATE_KEYS).toEqual(
      expect.arrayContaining(['booking.confirmed.guest', 'payment.failed.guest'])
    );
  });

  it('resolves an audience-specific template and an any-audience fallback', () => {
    expect(getInAppTemplateKey({ notificationType: 'booking_cancelled', audience: 'guest' })).toBe(
      'booking.cancelled.guest'
    );
    expect(
      getInAppTemplateKey({ notificationType: 'booking_cancelled', audience: 'property' })
    ).toBe('booking.cancelled.property');
    expect(getInAppTemplateKey({ notificationType: 'message_new', audience: 'guest' })).toBe(
      'message.new.any'
    );
  });
});

describe('notification/domain/render-template', () => {
  it('renders English guest content with a trusted action route', () => {
    const rendered = renderInApp('booking.confirmed.guest', {
      locale: 'en',
      timeZone: 'Asia/Ho_Chi_Minh',
      variables: {
        bookingCode: 'ABC123',
        hotelName: 'Trestay',
        checkInDate: '2026-12-01',
        checkOutDate: '2026-12-03',
      },
    });

    expect(rendered).toMatchObject({
      templateKey: 'booking.confirmed.guest',
      templateVersion: 2,
      locale: 'en',
      notificationType: 'booking_confirmed',
      actionUrl: '/bookings/ABC123',
    });
    expect(rendered.title).toContain('ABC123');
    expect(rendered.message).toContain('Trestay');
  });

  it('renders Vietnamese content and falls back to en for unsupported locales', () => {
    expect(
      renderInApp('payment.refund.guest', {
        locale: 'vi',
        variables: { amount: 12.5, currency: 'USD', bookingCode: 'ABC123' },
      }).title
    ).toBe('Đã xử lý hoàn tiền');

    expect(
      renderInApp('payment.refund.guest', {
        locale: 'fr',
        variables: { amount: 12.5, currency: 'USD', bookingCode: 'ABC123' },
      }).locale
    ).toBe('en');
  });

  it('formats money without undefined values', () => {
    const rendered = renderInApp('payment.refund.guest', {
      locale: 'en',
      variables: { amount: 1250, currency: 'VND', bookingCode: 'ABC' },
    });

    expect(rendered.message).toContain('VND');
    expect(rendered.message).not.toContain('undefined');
  });

  it('rejects missing and invalid required variables', () => {
    expect(() =>
      renderInApp('booking.confirmed.guest', {
        variables: { bookingCode: 'ABC' },
      })
    ).toThrow(TemplateError);

    expect(() =>
      renderInApp('booking.confirmed.guest', {
        variables: {
          bookingCode: 'ABC',
          hotelName: 'Hotel',
          checkInDate: 'not-a-date',
          checkOutDate: '2026-12-03',
        },
      })
    ).toThrow(/valid date/);
  });

  it('rejects protocol-relative provided action URLs', () => {
    const rendered = renderInApp('system.alert.any', {
      variables: {
        title: 'Hello',
        message: 'World',
        actionUrl: '//evil.example.com',
        actionLabel: 'Open',
      },
    });

    expect(rendered.actionUrl).toBeNull();
  });

  it('allows a same-origin provided action URL', () => {
    const rendered = renderInApp('system.alert.any', {
      variables: { title: 'Hello', message: 'World', actionUrl: '/settings' },
    });

    expect(rendered.actionUrl).toBe('/settings');
  });

  it('escapes HTML in email content and includes a text alternative', () => {
    const email = renderEmail('payment.failed.guest', {
      locale: 'en',
      variables: {
        bookingCode: 'ABC',
        failureMessage: '<script>alert(1)</script>',
        buyerName: '<b>Guest</b>',
      },
    });

    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(email.text).toContain('<script>'); // plain text is not markup
  });

  it('registers email channels on business templates rather than standalone email types', () => {
    for (const key of EMAIL_TEMPLATE_KEYS) {
      expect(getTemplateDefinition(key).channels).toContain('in_app');
      expect(getTemplateDefinition(key).notificationType).toBeTruthy();
    }
  });

  it('exposes template definitions by key', () => {
    expect(getTemplateDefinition('booking.new.property').notificationType).toBe('booking_new');
    expect(getTemplateDefinition('missing')).toBeNull();
  });

  it('renders every registered in-app template in both locales without undefined values', () => {
    for (const [key, definition] of Object.entries(TEMPLATE_REGISTRY)) {
      if (!definition.channels.includes('in_app')) continue;

      for (const locale of ['en', 'vi']) {
        const variables = {};
        for (const [name, type] of Object.entries({
          ...definition.requiredVariables,
          ...definition.emailRequiredVariables,
        })) {
          if (type === 'number' || type === 'money') variables[name] = 25;
          else if (type === 'date') variables[name] = '2026-12-01';
          else if (type === 'datetime') variables[name] = '2026-12-01T12:00:00.000Z';
          else if (type === 'boolean') variables[name] = true;
          else variables[name] = 'X';
        }
        if (definition.format?.amount === 'money') variables.currency = 'USD';

        const rendered = renderInApp(key, { locale, variables });
        expect(rendered.title).toBeTruthy();
        expect(rendered.message).toBeTruthy();
        expect(rendered.title).not.toContain('undefined');
        expect(rendered.message).not.toContain('undefined');
      }
    }
  });

  it('renders every email template in both locales with escaped HTML and text', () => {
    for (const key of EMAIL_TEMPLATE_KEYS) {
      const definition = getTemplateDefinition(key);
      for (const locale of ['en', 'vi']) {
        const variables = {};
        for (const [name, type] of Object.entries({
          ...definition.requiredVariables,
          ...definition.emailRequiredVariables,
        })) {
          if (type === 'number' || type === 'money') variables[name] = 25;
          else if (type === 'date') variables[name] = '2026-12-01';
          else if (type === 'datetime') variables[name] = '2026-12-01T12:00:00.000Z';
          else if (type === 'boolean') variables[name] = true;
          else variables[name] = '<b>X</b>';
        }
        if (definition.format?.amount === 'money') variables.currency = 'USD';

        const email = renderEmail(key, { locale, variables });
        expect(email.subject).toBeTruthy();
        expect(email.html).toContain('<!doctype html>');
        expect(email.html).not.toContain('<b>X</b>');
        expect(email.text).toBeTruthy();
      }
    }
  });
});
