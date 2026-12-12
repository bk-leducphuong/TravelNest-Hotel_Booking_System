/**
 * HTML email layout and escaping helpers.
 *
 * Every interpolated value must pass through `escapeHtml`; email bodies are
 * always built from code-controlled templates, never from event-supplied HTML.
 */

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value) {
  return String(value === null || value === undefined ? '' : value).replace(
    /[&<>"']/g,
    (character) => HTML_ESCAPES[character]
  );
}

function renderLayout({ locale, brandColor, heading, bodyHtml, footer }) {
  const lang = locale === 'vi' ? 'vi' : 'en';
  return `<!doctype html>
<html lang="${lang}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(heading)}</title>
  </head>
  <body style="font-family: Arial, sans-serif; line-height: 1.6; color: #333; background-color: #f5f5f5; margin: 0; padding: 24px 0;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff;">
      <div style="background-color: ${brandColor}; padding: 20px; text-align: center; color: white; font-size: 24px; font-weight: bold;">Trestay</div>
      <div style="padding: 40px 30px;">
        ${bodyHtml}
        ${footer ? `<p style="font-size: 12px; color: #666;">${footer}</p>` : ''}
        <p>${lang === 'vi' ? 'Trân trọng,' : 'Best regards,'}<br />The Trestay Team</p>
      </div>
    </div>
  </body>
</html>`;
}

module.exports = { escapeHtml, renderLayout };
