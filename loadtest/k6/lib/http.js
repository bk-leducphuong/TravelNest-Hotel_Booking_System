/**
 * HTTP plumbing shared by every suite: one place that builds request params,
 * tags each request by endpoint name, and turns a 429 into a loud abort instead
 * of silently excellent latency numbers.
 */

import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';
import { rateLimited } from './metrics.js';

const THROTTLE_HINT =
  'HTTP 429 from the API rate limiter. The target must run with RATE_LIMIT_ENABLED=false ' +
  'or exempt this generator (RATE_LIMIT_BYPASS_TOKEN / RATE_LIMIT_ALLOWLIST). ' +
  'A throttled run measures the limiter, not the API.';

/**
 * @param {object} options
 * @param {string} options.baseUrl      resolved API base, no trailing slash
 * @param {string} [options.apiPath]    default `/api/v1`
 * @param {string} [options.bypassToken] sent as `X-Load-Test-Token`
 * @param {string} [options.authToken]   sent as `Authorization: Bearer ...`
 */
export function createClient({ baseUrl, apiPath = '/api/v1', bypassToken = '', authToken = '' }) {
  const api = `${baseUrl}${apiPath}`;
  let consecutive429 = 0;

  function params(name, extraHeaders) {
    const headers = { ...(extraHeaders || {}) };
    if (bypassToken) headers['X-Load-Test-Token'] = bypassToken;
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    return { headers, tags: { name } };
  }

  function noteStatus(response) {
    if (response.status !== 429) {
      consecutive429 = 0;
      return response;
    }
    rateLimited.add(1);
    consecutive429 += 1;
    if (consecutive429 >= 2) exec.test.abort(THROTTLE_HINT);
    return response;
  }

  function url(pathOrUrl) {
    return /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${api}${pathOrUrl}`;
  }

  function get(pathOrUrl, name, extraHeaders) {
    return noteStatus(http.get(url(pathOrUrl), params(name, extraHeaders)));
  }

  function post(pathOrUrl, name, body, extraHeaders) {
    const headers = { 'Content-Type': 'application/json', ...(extraHeaders || {}) };
    return noteStatus(
      http.post(url(pathOrUrl), body === undefined ? null : JSON.stringify(body), params(name, headers))
    );
  }

  function del(pathOrUrl, name, body, extraHeaders) {
    const headers = { 'Content-Type': 'application/json', ...(extraHeaders || {}) };
    return noteStatus(
      http.del(url(pathOrUrl), body === undefined ? null : JSON.stringify(body), params(name, headers))
    );
  }

  /**
   * POST an exact byte string. Used for signed webhooks: re-serializing the JSON
   * would change the bytes and invalidate the signature.
   */
  function postRaw(pathOrUrl, name, rawBody, extraHeaders) {
    return noteStatus(http.post(url(pathOrUrl), rawBody, params(name, extraHeaders || {})));
  }

  return { api, baseUrl, params, get, post, del, postRaw };
}

/** Non-throwing JSON parse; null when the body is not JSON. */
export function json(response) {
  try {
    return response.json();
  } catch (error) {
    return null;
  }
}

/** First defined value among the candidate dot-paths, or null. */
export function pick(body, paths) {
  for (const path of paths) {
    const value = path.split('.').reduce((acc, key) => (acc == null ? acc : acc[key]), body);
    if (value) return value;
  }
  return null;
}

/**
 * Check a read-path response: HTTP 200 plus the `{ success: true }` envelope.
 * Names match the per-endpoint thresholds (`search-hotels: 200`, ...).
 */
export function expectRead(response, name) {
  check(response, {
    [`${name}: 200`]: (r) => r.status === 200,
    [`${name}: success envelope`]: (r) => {
      if (r.status !== 200) return false;
      try {
        return r.json('success') === true;
      } catch (error) {
        return false;
      }
    },
  });
  return response;
}

/** Check a response against an explicit list of acceptable statuses. */
export function expectStatus(response, name, statuses) {
  const label = statuses.join('/');
  check(response, {
    [`${name}: ${label}`]: (r) => statuses.includes(r.status),
  });
  return response;
}
