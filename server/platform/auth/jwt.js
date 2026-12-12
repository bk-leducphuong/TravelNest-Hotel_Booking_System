const nodeCrypto = require('crypto');
const logger = require('../logging/index');
const ApiError = require('../../shared/ApiError');

const DEFAULT_CLOCK_SKEW_SECONDS = 60;

function throwJwtError(message, details = {}, options = {}) {
  const { statusCode = 401, code = 'INVALID_TOKEN', level = 'warn' } = options;

  logger[level]({ ...details, code, statusCode }, message);
  throw new ApiError(statusCode, code, message, details);
}

function base64UrlToBuffer(value) {
  const normalized = String(value).replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(`${normalized}${padding}`, 'base64');
}

function base64UrlToJson(value) {
  try {
    return JSON.parse(base64UrlToBuffer(value).toString('utf8'));
  } catch {
    // Do not leak the underlying JSON parse error to clients.
    throwJwtError('Malformed JWT');
  }
}

function normalizePublicKey(publicKey) {
  if (!publicKey) {
    throwJwtError(
      'KEYCLOAK_PUBLIC_KEY is required to verify bearer tokens',
      {},
      {
        statusCode: 500,
        code: 'JWT_CONFIG_ERROR',
        level: 'error',
      }
    );
  }

  const normalized = String(publicKey).trim().replace(/\\n/g, '\n');
  if (normalized.startsWith('-----BEGIN PUBLIC KEY-----')) {
    return normalized;
  }

  const lines = normalized.match(/.{1,64}/g) || [];
  return `-----BEGIN PUBLIC KEY-----\n${lines.join('\n')}\n-----END PUBLIC KEY-----`;
}

// ---------------------------------------------------------------------------
// JWKS (supports Keycloak key rotation without a redeploy). Falls back to the
// static PEM when no JWKS URI is configured or the fetch fails.
// ---------------------------------------------------------------------------

const JWKS_TTL_MS = 10 * 60 * 1000;
let jwksCache = { fetchedAt: 0, keys: [] };

/**
 * Resolve the JWKS endpoint. Prefers an explicit URI, then an in-cluster base
 * URL (`KEYCLOAK_INTERNAL_URL`), and only then the public issuer URL.
 *
 * The public issuer goes through Cloudflare, which challenges non-browser
 * requests (the API pod gets HTTP 403 on the certs endpoint), so production
 * must use an internal URL that bypasses the edge.
 */
function getJwksUri() {
  if (process.env.KEYCLOAK_JWKS_URI) {
    return process.env.KEYCLOAK_JWKS_URI;
  }

  const base = process.env.KEYCLOAK_INTERNAL_URL || process.env.KEYCLOAK_ISSUER;
  if (base) {
    return `${base.replace(/\/$/, '')}/protocol/openid-connect/certs`;
  }

  return null;
}

async function fetchJwks(uri, { forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && jwksCache.keys.length > 0 && now - jwksCache.fetchedAt < JWKS_TTL_MS) {
    return jwksCache.keys;
  }

  const response = await fetch(uri, { signal: AbortSignal.timeout(3000) });
  if (!response.ok) {
    throw new Error(`JWKS request failed: HTTP ${response.status}`);
  }

  const body = await response.json();
  jwksCache = { fetchedAt: now, keys: Array.isArray(body.keys) ? body.keys : [] };
  return jwksCache.keys;
}

/** A static key must look like a real key, never a short placeholder. */
function isUsableStaticPublicKey(value) {
  if (!value) {
    return false;
  }

  const normalized = String(value).trim().replace(/\\n/g, '\n');

  if (normalized.startsWith('-----BEGIN PUBLIC KEY-----')) {
    return true;
  }

  return normalized.length > 100 && /^[A-Za-z0-9+/=\s]+$/.test(normalized);
}

/**
 * Resolve the RSA public key for a token: the JWKS key matching the token's
 * `kid` when available, otherwise a valid configured static PEM.
 */
async function resolvePublicKey(header) {
  const jwksUri = getJwksUri();

  if (jwksUri) {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        // A miss on the first (cached) lookup can mean Keycloak rotated keys,
        // so retry once against a freshly fetched JWKS before giving up.
        const keys = await fetchJwks(jwksUri, { forceRefresh: attempt > 0 });
        const jwk =
          keys.find((key) => key.kid === header.kid) || (keys.length === 1 ? keys[0] : null);

        if (jwk) {
          return nodeCrypto.createPublicKey({ key: jwk, format: 'jwk' });
        }

        logger.warn({ kid: header.kid }, 'JWKS did not include the token key; refreshing');
      } catch (error) {
        logger.error({ error: error.message, jwksUri }, 'JWKS fetch failed');
        break;
      }
    }
  }

  const staticKey = process.env.KEYCLOAK_PUBLIC_KEY_PEM || process.env.KEYCLOAK_PUBLIC_KEY;
  if (isUsableStaticPublicKey(staticKey)) {
    return normalizePublicKey(staticKey);
  }

  // Fail with an actionable configuration error instead of the confusing
  // OpenSSL `error:1E08010C:DECODER routines::unsupported` from verify().
  throwJwtError(
    'Unable to resolve a Keycloak signing key: JWKS is unreachable and no valid KEYCLOAK_PUBLIC_KEY_PEM is configured',
    { jwksUri: jwksUri || null },
    { statusCode: 500, code: 'JWT_CONFIG_ERROR', level: 'error' }
  );
}

function getRequiredAudience() {
  if (!process.env.KEYCLOAK_AUDIENCE) {
    return null;
  }

  return process.env.KEYCLOAK_AUDIENCE.split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function getTokenRoles(payload) {
  const clientId = process.env.KEYCLOAK_CLIENT_ID;
  const roles = new Set(payload.realm_access?.roles || []);

  if (clientId && payload.resource_access?.[clientId]?.roles) {
    payload.resource_access[clientId].roles.forEach((role) => roles.add(role));
  }

  return Array.from(roles);
}

function validateTimeClaim(claimValue, comparator) {
  if (claimValue === undefined || claimValue === null) {
    return true;
  }

  return comparator(Number(claimValue));
}

async function verifyJwt(token) {
  if (!token || typeof token !== 'string') {
    throwJwtError('Bearer token is required');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throwJwtError('Malformed JWT', { tokenParts: parts.length });
  }

  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = base64UrlToJson(encodedHeader);
  const payload = base64UrlToJson(encodedPayload);

  if (header.alg !== 'RS256') {
    throwJwtError(`Unsupported JWT algorithm: ${header.alg}`, { algorithm: header.alg });
  }

  const publicKey = await resolvePublicKey(header);

  const verifier = nodeCrypto.createVerify('RSA-SHA256');
  verifier.update(`${encodedHeader}.${encodedPayload}`);
  verifier.end();

  const signatureIsValid = verifier.verify(publicKey, base64UrlToBuffer(encodedSignature));
  if (!signatureIsValid) {
    throwJwtError('Invalid JWT signature');
  }

  const issuer = process.env.KEYCLOAK_ISSUER;
  if (issuer && payload.iss !== issuer) {
    throwJwtError('Invalid JWT issuer', {
      expectedIssuer: issuer,
      actualIssuer: payload.iss,
    });
  }

  const audience = getRequiredAudience();
  if (audience && audience.length > 0) {
    const tokenAudiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud, payload.azp];
    const hasExpectedAudience = audience.some((expectedAudience) =>
      tokenAudiences.includes(expectedAudience)
    );

    if (!hasExpectedAudience) {
      throwJwtError('Invalid JWT audience', {
        expectedAudience: audience,
        actualAudience: tokenAudiences,
      });
    }
  }

  const now = Math.floor(Date.now() / 1000);
  const clockSkew = Number(process.env.KEYCLOAK_CLOCK_SKEW_SECONDS || DEFAULT_CLOCK_SKEW_SECONDS);

  if (!validateTimeClaim(payload.exp, (exp) => exp + clockSkew >= now)) {
    throwJwtError('JWT expired', { exp: payload.exp, now, clockSkew });
  }

  if (!validateTimeClaim(payload.nbf, (nbf) => nbf - clockSkew <= now)) {
    throwJwtError('JWT not active yet', { nbf: payload.nbf, now, clockSkew });
  }

  if (!validateTimeClaim(payload.iat, (iat) => iat - clockSkew <= now)) {
    throwJwtError('JWT issued in the future', { iat: payload.iat, now, clockSkew });
  }

  return {
    header,
    payload,
    subject: payload.sub,
    email: payload.email ? String(payload.email).toLowerCase() : null,
    roles: getTokenRoles(payload),
  };
}

module.exports = {
  verifyJwt,
  getTokenRoles,
};
