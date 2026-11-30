const { DEFAULT_NOTIFICATION_LOCALE, NOTIFICATION_LOCALES } = require('@constants/notifications');

const { formatDate, formatDateTime, formatMoney } = require('./format');
const { buildActionUrl } = require('./routes');
const { LOCALES, getTemplateDefinition, resolveSupportedLocale } = require('./template-registry');

class TemplateError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'TemplateError';
    this.code = code;
    this.details = details;
  }
}

function isMissing(value) {
  return (
    value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
  );
}

function assertVariableType(name, type, value) {
  if (type === 'number' || type === 'money') {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
      throw new TemplateError(
        'TEMPLATE_INVALID_VARIABLE',
        `Template variable "${name}" must be a finite number`
      );
    }
    return;
  }

  if (type === 'date' || type === 'datetime') {
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new TemplateError(
        'TEMPLATE_INVALID_VARIABLE',
        `Template variable "${name}" must be a valid date`
      );
    }
    return;
  }

  if (type === 'boolean') {
    if (typeof value !== 'boolean') {
      throw new TemplateError(
        'TEMPLATE_INVALID_VARIABLE',
        `Template variable "${name}" must be a boolean`
      );
    }
    return;
  }

  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new TemplateError(
      'TEMPLATE_INVALID_VARIABLE',
      `Template variable "${name}" must be a string`
    );
  }
}

/**
 * Validate required variables before rendering. A missing value can never
 * become the literal string "undefined" in user-facing content.
 */
function assertRequiredVariables(definition, variables) {
  for (const [name, type] of Object.entries(definition.requiredVariables || {})) {
    const value = variables[name];
    if (isMissing(value)) {
      throw new TemplateError(
        'TEMPLATE_MISSING_VARIABLE',
        `Template variable "${name}" is required`
      );
    }
    assertVariableType(name, type, value);
  }

  if (
    definition.format?.amount === 'money' &&
    !isMissing(variables.amount) &&
    isMissing(variables.currency)
  ) {
    throw new TemplateError(
      'TEMPLATE_MISSING_VARIABLE',
      'Template variable "currency" is required when formatting money'
    );
  }
}

function buildLocaleVariables(definition, variables, { locale, timeZone }) {
  const view = { ...variables };

  for (const [name, kind] of Object.entries(definition.format || {})) {
    if (isMissing(variables[name])) continue;

    if (kind === 'date') {
      view[name] = formatDate(variables[name], { locale, timeZone });
    } else if (kind === 'datetime') {
      view[name] = formatDateTime(variables[name], { locale, timeZone });
    } else if (kind === 'money') {
      view[name] = formatMoney(variables[name], variables.currency, locale);
    }
  }

  return view;
}

function resolveLocaleContent(locale) {
  return LOCALES[locale] || LOCALES[DEFAULT_NOTIFICATION_LOCALE];
}

function resolveAction(definition, variables) {
  if (!definition.action) return null;
  if (typeof definition.action === 'function') {
    return definition.action(variables);
  }
  return {
    audience: definition.audience,
    route: definition.action.route,
  };
}

/**
 * Render an in-app notification.
 *
 * @returns {{
 *   templateKey: string,
 *   templateVersion: number,
 *   locale: string,
 *   notificationType: string,
 *   category: string,
 *   priority: string,
 *   audience: string,
 *   title: string,
 *   message: string,
 *   actionLabel: string|null,
 *   actionUrl: string|null,
 *   metadata: object
 * }}
 */
function renderInApp(templateKey, { locale, variables = {}, timeZone } = {}) {
  const definition = getTemplateDefinition(templateKey);
  if (!definition) {
    throw new TemplateError('TEMPLATE_NOT_FOUND', `Unknown notification template: ${templateKey}`);
  }
  if (!definition.channels.includes('in_app') || !definition.notificationType) {
    throw new TemplateError(
      'TEMPLATE_NOT_IN_APP',
      `Notification template ${templateKey} is not an in-app template`
    );
  }

  const resolvedLocale = resolveSupportedLocale(locale);
  assertRequiredVariables(definition, variables);

  const content = resolveLocaleContent(resolvedLocale)[templateKey];
  if (!content) {
    throw new TemplateError(
      'TEMPLATE_LOCALE_MISSING',
      `Missing ${resolvedLocale} content for ${templateKey}`
    );
  }

  const view = buildLocaleVariables(definition, variables, {
    locale: resolvedLocale,
    timeZone,
  });

  const title = content.title(view);
  const message = content.message(view);
  const actionLabel =
    typeof content.actionLabel === 'function' ? content.actionLabel(view) : content.actionLabel;
  const action = resolveAction(definition, variables);

  return {
    templateKey,
    templateVersion: definition.version,
    locale: resolvedLocale,
    notificationType: definition.notificationType,
    category: definition.category,
    priority: definition.priority,
    audience: definition.audience,
    title,
    message,
    actionLabel: actionLabel || null,
    actionUrl: action ? buildActionUrl({ ...action, variables }) : null,
    metadata: { ...variables },
  };
}

/** Render a transactional email body. Returns `{ subject, html, text }`. */
function renderEmail(templateKey, { locale, variables = {} } = {}) {
  const definition = getTemplateDefinition(templateKey);
  if (!definition) {
    throw new TemplateError('TEMPLATE_NOT_FOUND', `Unknown email template: ${templateKey}`);
  }
  if (!definition.channels.includes('email')) {
    throw new TemplateError(
      'TEMPLATE_NOT_EMAIL',
      `Notification template ${templateKey} is not an email template`
    );
  }

  const resolvedLocale = resolveSupportedLocale(locale);
  assertRequiredVariables(
    {
      ...definition,
      requiredVariables: { ...definition.requiredVariables, ...definition.emailRequiredVariables },
    },
    variables
  );

  const content = resolveLocaleContent(resolvedLocale).email?.[templateKey];
  if (!content) {
    throw new TemplateError(
      'TEMPLATE_LOCALE_MISSING',
      `Missing ${resolvedLocale} email content for ${templateKey}`
    );
  }

  const view = buildLocaleVariables(definition, variables, {
    locale: resolvedLocale,
    timeZone: 'UTC',
  });

  const clientHost = String(process.env.CLIENT_HOST || 'http://localhost:5173').replace(/\/+$/, '');
  const adminHost = String(process.env.ADMIN_CLIENT_HOST || 'http://localhost:8000').replace(
    /\/+$/,
    ''
  );
  const baseHost = definition.audience === 'property' ? adminHost : clientHost;
  const action = resolveAction(definition, variables);
  const relativeActionUrl = action ? buildActionUrl({ ...action, variables }) : null;
  const actionUrl = relativeActionUrl ? `${baseHost}${relativeActionUrl}` : null;

  const rendered = content(view, {
    clientHost,
    adminHost,
    actionUrl,
    guestUrl: (path) => `${clientHost}${path}`,
    propertyUrl: (path) => `${adminHost}${path}`,
  });

  return {
    templateKey,
    templateVersion: definition.version,
    locale: resolvedLocale,
    subject: rendered.subject,
    html: rendered.html,
    text: rendered.text,
  };
}

module.exports = {
  NOTIFICATION_LOCALES,
  TemplateError,
  assertRequiredVariables,
  renderEmail,
  renderInApp,
};
