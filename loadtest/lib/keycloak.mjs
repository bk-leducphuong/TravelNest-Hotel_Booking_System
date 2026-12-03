/**
 * Keycloak admin/token helpers for the fixture CLIs. Node-only (uses fetch and,
 * for the local stack, `docker exec` to read the bootstrap admin credentials).
 */

import { execFileSync } from 'node:child_process';

export function decodeJwt(token) {
  const payload = token.split('.')[1];
  const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

export function audienceList(claims) {
  if (!claims?.aud) return [];
  return Array.isArray(claims.aud) ? claims.aud : [claims.aud];
}

/**
 * Admin token for the Keycloak master realm.
 *
 * Credentials come from the environment, or — for the local stack — from the
 * container's bootstrap admin variables. They are never written to a fixture.
 */
export async function adminToken(keycloak, { username, password, container } = {}) {
  let adminUser = username ?? process.env.KEYCLOAK_ADMIN_USERNAME;
  let adminPass = password ?? process.env.KEYCLOAK_ADMIN_PASSWORD;
  const dockerContainer =
    container ??
    process.env.KEYCLOAK_ADMIN_CONTAINER ??
    (keycloak.url.includes('localhost') || keycloak.url.includes('127.0.0.1')
      ? 'travelnest-keycloak-test'
      : null);

  if ((!adminUser || !adminPass) && dockerContainer) {
    adminUser = execFileSync('docker', ['exec', dockerContainer, 'printenv', 'KC_BOOTSTRAP_ADMIN_USERNAME'], {
      encoding: 'utf8',
    }).trim();
    adminPass = execFileSync('docker', ['exec', dockerContainer, 'printenv', 'KC_BOOTSTRAP_ADMIN_PASSWORD'], {
      encoding: 'utf8',
    }).trim();
  }

  if (!adminUser || !adminPass) {
    throw new Error(
      'Keycloak admin credentials missing: set KEYCLOAK_ADMIN_USERNAME/KEYCLOAK_ADMIN_PASSWORD ' +
        'or KEYCLOAK_ADMIN_CONTAINER (local docker container name)'
    );
  }

  const response = await fetch(`${keycloak.url}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: adminUser,
      password: adminPass,
    }),
  });
  if (!response.ok) throw new Error(`Keycloak admin login failed: HTTP ${response.status}`);
  return (await response.json()).access_token;
}

function realmBase(keycloak) {
  return `${keycloak.url}/admin/realms/${encodeURIComponent(keycloak.realm)}`;
}

/** Create the user, or reset the existing user's password. Never returns a token. */
export async function ensureIdentity(keycloak, token, { username, password, index }) {
  const headers = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const base = realmBase(keycloak);

  const search = await fetch(`${base}/users?email=${encodeURIComponent(username)}&exact=true&max=1`, {
    headers,
  });
  if (!search.ok) throw new Error(`Keycloak user lookup failed: HTTP ${search.status}`);
  const found = (await search.json())[0] ?? null;

  const payload = {
    username,
    email: username,
    emailVerified: true,
    enabled: true,
    firstName: 'Loadtest',
    lastName: `Contention ${index}`,
    credentials: [{ type: 'password', value: password, temporary: false }],
  };

  if (found) {
    const update = await fetch(`${base}/users/${found.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...payload, credentials: undefined }),
    });
    if (!update.ok) throw new Error(`Keycloak user update failed: HTTP ${update.status}`);

    const reset = await fetch(`${base}/users/${found.id}/reset-password`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ type: 'password', value: password, temporary: false }),
    });
    if (!reset.ok) throw new Error(`Keycloak password reset failed: HTTP ${reset.status}`);
    return { userId: found.id };
  }

  const created = await fetch(`${base}/users`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (created.status !== 201 && created.status !== 204) {
    throw new Error(`Keycloak user create failed: HTTP ${created.status}`);
  }
  const userId = created.headers.get('location')?.split('/').pop() ?? null;
  if (!userId) throw new Error('Keycloak created the user but returned no id');
  return { userId };
}

/** Password grant. Returns the access token or null. */
export async function mintToken(keycloak, username, password) {
  const response = await fetch(
    `${keycloak.url}/realms/${encodeURIComponent(keycloak.realm)}/protocol/openid-connect/token`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'password',
        client_id: keycloak.clientId,
        username,
        password,
      }),
    }
  );
  if (!response.ok) return null;
  return (await response.json()).access_token ?? null;
}

export async function deleteUsers(keycloak, token, usernames) {
  const headers = { Authorization: `Bearer ${token}` };
  const base = realmBase(keycloak);
  let removed = 0;

  for (const username of usernames) {
    const search = await fetch(`${base}/users?email=${encodeURIComponent(username)}&exact=true&max=1`, {
      headers,
    });
    if (!search.ok) continue;
    const found = (await search.json())[0];
    if (!found) continue;
    const del = await fetch(`${base}/users/${found.id}`, { method: 'DELETE', headers });
    if (del.ok) removed += 1;
  }

  return removed;
}
