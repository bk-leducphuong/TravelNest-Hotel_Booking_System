const logger = require('@config/logger.config');

let transporter = null;

function smtpConfig() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER || '';
  const pass = process.env.SMTP_PASS || '';
  const secure =
    String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' ||
    String(process.env.SMTP_SECURE) === '1';
  const from = process.env.DEFAULT_FROM_EMAIL || user;

  return { host, port, user, pass, secure, from };
}

function isEnabled() {
  const config = smtpConfig();
  return Boolean(config.host && config.port && config.from);
}

function getTransporter() {
  if (transporter) return transporter;
  // Lazy require keeps nodemailer out of processes that never send mail.
  const nodemailer = require('nodemailer');
  const config = smtpConfig();

  transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user ? { user: config.user, pass: config.pass } : undefined,
    connectionTimeout: Number(process.env.SMTP_CONNECTION_TIMEOUT_MS || 10000),
    greetingTimeout: Number(process.env.SMTP_GREETING_TIMEOUT_MS || 10000),
    socketTimeout: Number(process.env.SMTP_SOCKET_TIMEOUT_MS || 20000),
  });

  return transporter;
}

function messageIdFor(deliveryKey) {
  const safe = String(deliveryKey || 'notification').replace(/[^a-zA-Z0-9._-]/g, '-');
  return `<${safe}@trestay.local>`;
}

/**
 * Send a rendered transactional email.
 *
 * Throws when SMTP is not configured/unreachable so the delivery row stays
 * pending and is retried instead of being acknowledged and discarded.
 * Nodemailer does not guarantee provider-side deduplication; a stable
 * Message-ID is a best-effort hint only.
 */
async function sendEmail({ to, subject, html, text, deliveryKey }) {
  if (!isEnabled()) {
    throw new Error('SMTP is not configured');
  }
  if (!to || !subject) {
    throw new Error('Email delivery is missing a recipient or subject');
  }

  const config = smtpConfig();
  const result = await getTransporter().sendMail({
    from: config.from,
    to,
    subject,
    html,
    text,
    messageId: messageIdFor(deliveryKey),
  });

  logger.info({ subject, messageId: result.messageId }, 'Notification email accepted by SMTP');
  return result;
}

module.exports = { isEnabled, sendEmail, smtpConfig };
