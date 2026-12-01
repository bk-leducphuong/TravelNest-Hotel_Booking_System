const { escapeHtml, renderLayout } = require('./email-layout');

/**
 * Build a consistent transactional email from localized copy.
 *
 * All interpolated values are escaped. Callers pass plain text only; event data
 * never supplies HTML.
 */
function buildEmail({
  locale,
  subject,
  heading,
  paragraphs = [],
  details = [],
  actionUrl,
  actionLabel,
  note,
  footer,
  brandColor = '#003580',
}) {
  const safeParagraphs = paragraphs.filter(Boolean).map((line) => `<p>${escapeHtml(line)}</p>`);

  const detailsHtml = details.length
    ? `<div style="background-color: #f8f9fa; border-radius: 8px; padding: 20px; margin: 20px 0;">${details
        .map(
          ({ label, value }) =>
            `<p style="margin: 4px 0;"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`
        )
        .join('')}</div>`
    : '';

  const actionHtml =
    actionUrl && actionLabel
      ? `<p><a href="${escapeHtml(actionUrl)}" style="display: inline-block; padding: 12px 30px; background-color: ${brandColor}; color: white; text-decoration: none; border-radius: 4px;">${escapeHtml(actionLabel)}</a></p>`
      : '';

  const noteHtml = note
    ? `<p style="background-color: #fff3cd; border: 1px solid #ffeeba; border-radius: 4px; padding: 12px; color: #856404;">${escapeHtml(note)}</p>`
    : '';

  const html = renderLayout({
    locale,
    brandColor,
    heading,
    footer,
    bodyHtml: `
      <h1 style="color: ${brandColor};">${escapeHtml(heading)}</h1>
      ${safeParagraphs.join('\n')}
      ${detailsHtml}
      ${noteHtml}
      ${actionHtml}`,
  });

  const textLines = [
    heading,
    '',
    ...paragraphs.filter(Boolean),
    ...(details.length ? ['', ...details.map(({ label, value }) => `${label}: ${value}`)] : []),
    ...(note ? ['', note] : []),
    ...(actionUrl ? ['', actionLabel ? `${actionLabel}: ${actionUrl}` : actionUrl] : []),
    '',
    locale === 'vi' ? 'Trân trọng,' : 'Best regards,',
    'The Trestay Team',
  ];

  return { subject, html, text: textLines.join('\n') };
}

module.exports = { buildEmail };
