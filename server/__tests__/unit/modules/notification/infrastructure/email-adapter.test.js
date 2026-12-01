const mockSendMail = jest.fn();

jest.mock('nodemailer', () => ({
  createTransport: jest.fn(() => ({ sendMail: mockSendMail })),
}));

const nodemailer = require('nodemailer');
const {
  isEnabled,
  sendEmail,
  smtpConfig,
} = require('@modules/notification/infrastructure/email-adapter');

describe('notification/infrastructure/email-adapter', () => {
  const original = { ...process.env };

  beforeEach(() => {
    process.env.SMTP_HOST = 'mailpit';
    process.env.SMTP_PORT = '1025';
    process.env.SMTP_USER = '';
    process.env.SMTP_PASS = '';
    process.env.SMTP_SECURE = 'false';
    process.env.DEFAULT_FROM_EMAIL = 'notifications@trestay.com';
    nodemailer.createTransport.mockImplementation(() => ({ sendMail: mockSendMail }));
    mockSendMail.mockResolvedValue({ messageId: '<delivery@trestay.local>' });
  });

  afterEach(() => {
    process.env = { ...original };
  });

  it('reports enabled when host, port and from are configured', () => {
    expect(isEnabled()).toBe(true);
    expect(smtpConfig()).toMatchObject({
      host: 'mailpit',
      port: 1025,
      from: 'notifications@trestay.com',
    });
  });

  it('reuses one pooled connection and paces SMTP logins', async () => {
    await sendEmail({
      to: 'guest@example.com',
      subject: 'Pooled',
      html: '<p>Pooled</p>',
      text: 'Pooled',
    });

    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        pool: true,
        maxConnections: 1,
        maxMessages: 100,
        rateDelta: 1000,
        rateLimit: 1,
      })
    );
  });

  it('sends HTML plus plain text with a stable Message-ID', async () => {
    await sendEmail({
      to: 'guest@example.com',
      subject: 'Booking cancelled',
      html: '<p>Booking cancelled</p>',
      text: 'Booking cancelled',
      deliveryKey: 'notification:abc:email',
    });

    expect(mockSendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'notifications@trestay.com',
        to: 'guest@example.com',
        subject: 'Booking cancelled',
        html: '<p>Booking cancelled</p>',
        text: 'Booking cancelled',
        messageId: '<notification-abc-email@trestay.local>',
      })
    );
  });

  it('throws when SMTP is not configured so the delivery row stays retryable', async () => {
    delete process.env.SMTP_HOST;

    await expect(
      sendEmail({ to: 'guest@example.com', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi' })
    ).rejects.toThrow('SMTP is not configured');
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it('rejects email without a recipient or subject', async () => {
    await expect(sendEmail({ to: '', subject: 'Hi' })).rejects.toThrow(/recipient or subject/);
    await expect(sendEmail({ to: 'a@b.c', subject: '' })).rejects.toThrow(/recipient or subject/);
  });
});
