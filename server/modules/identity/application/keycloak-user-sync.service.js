const { MANAGED_GLOBAL_ROLES, normalizeEmail } = require('../domain/keycloak-sync-rules');

/**
 * Reconcile local users with Keycloak.
 *
 * Safe automatic repairs:
 *  - bind an unbound local user to an existing Keycloak account with the same email
 *  - recreate a bound Keycloak user that has disappeared (configurable)
 *  - add missing managed realm roles (`user`, `admin`, `support_agent`)
 *  - optionally create a Keycloak account for an unbound local user
 *  - optionally deactivate local users whose Keycloak account is disabled
 *
 * Never automatic:
 *  - change an email, remove roles, delete users, or reactivate local users
 */

const MAX_ISSUES = 500;
const MISSING_USER_POLICIES = ['recreate', 'deactivate', 'report'];

function issue(summary, user, code, message, extra = {}) {
  summary.unresolved += 1;
  if (summary.issues.length < MAX_ISSUES) {
    summary.issues.push({
      code,
      userId: user?.id || null,
      email: user?.email || null,
      message,
      ...extra,
    });
  }
}

function repair(summary, context, action, user, extra = {}) {
  if (context.dryRun) {
    summary.wouldRepair += 1;
    summary.repairs.push({ action, would: true, userId: user?.id || null, ...extra });
    return;
  }

  summary.repaired += 1;
  summary.repairs.push({ action, userId: user?.id || null, ...extra });
}

function managedRoles(roleNames = []) {
  return roleNames.filter((name) => MANAGED_GLOBAL_ROLES.includes(name));
}

async function syncBoundUser(context, summary, user, email) {
  const keycloakUser = await context.adminClient.getUserById(user.keycloak_user_id);

  if (!keycloakUser) {
    if (context.missingUserPolicy === 'deactivate') {
      if (context.dryRun) {
        repair(summary, context, 'deactivate_local', user, { reason: 'keycloak_user_missing' });
      } else {
        await context.updateStatus(user.id, 'inactive');
        repair(summary, context, 'deactivate_local', user, { reason: 'keycloak_user_missing' });
      }
      return;
    }

    if (context.missingUserPolicy === 'recreate') {
      if (context.dryRun) {
        repair(summary, context, 'recreate_missing', user, {
          reason: 'keycloak_user_missing',
        });
        return;
      }

      const result = await context.migrateUser({
        sourceUser: { ...user, keycloak_user_id: null },
        adminClient: context.adminClient,
        bindKeycloakUserId: context.bindKeycloakUserId,
        dryRun: false,
        roleCache: context.roleCache,
        batchId: context.batchId,
      });

      if (['created', 'bound_existing', 'skipped'].includes(result?.status)) {
        repair(summary, context, 'recreate_missing', user, {
          keycloakUserId: result.keycloakUserId || null,
        });
      } else {
        issue(summary, user, 'KEYCLOAK_RECREATE_FAILED', 'Could not recreate Keycloak user', {
          result,
        });
      }
      return;
    }

    issue(
      summary,
      user,
      'BOUND_KEYCLOAK_USER_MISSING',
      'Local user is bound to a Keycloak user that no longer exists',
      { keycloakUserId: user.keycloak_user_id }
    );
    return;
  }

  const keycloakEmail = normalizeEmail(keycloakUser.email);
  if (keycloakEmail !== email) {
    issue(summary, user, 'KEYCLOAK_EMAIL_MISMATCH', 'Keycloak email does not match local email', {
      keycloakUserId: user.keycloak_user_id,
      keycloakEmail,
    });
    return;
  }

  if (keycloakUser.enabled === false) {
    if (user.status !== 'active') return;

    if (context.deactivateDisabled) {
      if (!context.dryRun) {
        await context.updateStatus(user.id, 'inactive');
      }
      repair(summary, context, 'deactivate_local', user, { reason: 'keycloak_disabled' });
      return;
    }

    issue(
      summary,
      user,
      'KEYCLOAK_USER_DISABLED',
      'Keycloak user is disabled but local user is active',
      {
        keycloakUserId: user.keycloak_user_id,
      }
    );
    return;
  }

  if (user.status !== 'active') {
    issue(
      summary,
      user,
      'LOCAL_USER_INACTIVE',
      'Local user is not active but Keycloak user is enabled',
      {
        keycloakUserId: user.keycloak_user_id,
        status: user.status,
      }
    );
    return;
  }

  const keycloakRoles = managedRoles(
    await context.adminClient.getUserRealmRoleNames(user.keycloak_user_id)
  );
  const localRoles = managedRoles(user.managed_role_names);
  const missingRoles = localRoles.filter((role) => !keycloakRoles.includes(role));
  const extraRoles = keycloakRoles.filter((role) => !localRoles.includes(role));

  if (missingRoles.length > 0) {
    if (context.dryRun) {
      repair(summary, context, 'add_managed_roles', user, { roles: missingRoles });
    } else {
      const result = await context.migrateUser({
        sourceUser: user,
        adminClient: context.adminClient,
        bindKeycloakUserId: context.bindKeycloakUserId,
        dryRun: false,
        roleCache: context.roleCache,
        batchId: context.batchId,
      });

      if (result?.status === 'failed') {
        issue(summary, user, 'MANAGED_ROLE_SYNC_FAILED', 'Could not add missing managed roles', {
          roles: missingRoles,
          result,
        });
      } else {
        repair(summary, context, 'add_managed_roles', user, { roles: missingRoles });
      }
    }
  }

  if (extraRoles.length > 0) {
    issue(
      summary,
      user,
      'EXTRA_MANAGED_ROLES',
      'Keycloak has managed roles not present locally; not removed automatically',
      { roles: extraRoles, keycloakUserId: user.keycloak_user_id }
    );
  }
}

async function syncUnboundUser(context, summary, user, email) {
  const matches = (await context.adminClient.findUsersByEmail(email)).filter(
    (candidate) => normalizeEmail(candidate.email) === email
  );

  if (matches.length > 1) {
    issue(summary, user, 'CONFLICTING_KEYCLOAK_EMAIL', 'Multiple Keycloak users share this email', {
      keycloakUserIds: matches.map((match) => match.id),
    });
    return;
  }

  if (matches.length === 0) {
    if (!context.createUnbound) {
      issue(
        summary,
        user,
        'UNBOUND_LOCAL_USER',
        'Local user has no Keycloak account; creation is disabled'
      );
      return;
    }

    if (context.dryRun) {
      repair(summary, context, 'create_unbound', user);
      return;
    }

    const result = await context.migrateUser({
      sourceUser: user,
      adminClient: context.adminClient,
      bindKeycloakUserId: context.bindKeycloakUserId,
      dryRun: false,
      roleCache: context.roleCache,
      batchId: context.batchId,
    });

    if (['created', 'bound_existing', 'skipped'].includes(result?.status)) {
      repair(summary, context, 'create_unbound', user, {
        keycloakUserId: result.keycloakUserId || null,
      });
    } else {
      issue(summary, user, 'KEYCLOAK_CREATE_FAILED', 'Could not create Keycloak account', {
        result,
      });
    }
    return;
  }

  if (context.dryRun) {
    repair(summary, context, 'bind_by_email', user, { keycloakUserId: matches[0].id });
    return;
  }

  const result = await context.migrateUser({
    sourceUser: user,
    adminClient: context.adminClient,
    bindKeycloakUserId: context.bindKeycloakUserId,
    dryRun: false,
    roleCache: context.roleCache,
    batchId: context.batchId,
  });

  if (['bound_existing', 'created', 'skipped'].includes(result?.status)) {
    repair(summary, context, 'bind_by_email', user, {
      keycloakUserId: result.keycloakUserId || matches[0].id,
    });
  } else {
    issue(summary, user, 'KEYCLOAK_BIND_FAILED', 'Could not bind local user to Keycloak', {
      result,
    });
  }
}

async function runKeycloakUserSync({
  adminClient,
  fetchUsers,
  migrateUser,
  bindKeycloakUserId,
  updateStatus,
  duplicateEmails = new Set(),
  batchSize = 500,
  maxBatches = 100,
  dryRun = false,
  createUnbound = false,
  missingUserPolicy = 'recreate',
  deactivateDisabled = false,
  batchId = new Date().toISOString(),
  onProgress = null,
} = {}) {
  if (!adminClient) throw new Error('Keycloak admin client is required');
  if (typeof fetchUsers !== 'function') throw new Error('fetchUsers dependency is required');
  if (typeof migrateUser !== 'function') throw new Error('migrateUser dependency is required');

  const policy = MISSING_USER_POLICIES.includes(missingUserPolicy) ? missingUserPolicy : 'recreate';

  const summary = {
    scanned: 0,
    repaired: 0,
    wouldRepair: 0,
    unresolved: 0,
    failed: 0,
    repairs: [],
    issues: [],
    startedAt: new Date().toISOString(),
  };
  const context = {
    adminClient,
    migrateUser,
    bindKeycloakUserId,
    updateStatus,
    dryRun,
    createUnbound: Boolean(createUnbound),
    missingUserPolicy: policy,
    deactivateDisabled,
    roleCache: new Map(),
    batchId,
  };

  const started = Date.now();
  let offset = 0;

  for (let batchIndex = 0; batchIndex < maxBatches; batchIndex += 1) {
    const users = await fetchUsers({ limit: batchSize, offset });
    if (!Array.isArray(users) || users.length === 0) break;

    for (const user of users) {
      summary.scanned += 1;

      const email = normalizeEmail(user.email);
      if (!email) {
        issue(summary, user, 'MISSING_EMAIL', 'User is missing an email');
        continue;
      }

      if (duplicateEmails.has(email)) {
        issue(summary, user, 'DUPLICATE_EMAIL', 'Another local user shares this email');
        continue;
      }

      if ((user.local_auth_accounts || []).length > 1) {
        issue(summary, user, 'MULTIPLE_LOCAL_AUTH_ROWS', 'User has multiple local auth rows');
        continue;
      }

      try {
        if (user.keycloak_user_id) {
          await syncBoundUser(context, summary, user, email);
        } else {
          await syncUnboundUser(context, summary, user, email);
        }
      } catch (error) {
        summary.failed += 1;
        issue(summary, user, 'SYNC_FAILED', error.message || 'Keycloak user sync failed');
      }
    }

    offset += users.length;

    if (typeof onProgress === 'function') {
      onProgress({
        scanned: summary.scanned,
        repaired: summary.repaired,
        wouldRepair: summary.wouldRepair,
        unresolved: summary.unresolved,
        failed: summary.failed,
        offset,
      });
    }

    if (users.length < batchSize) break;
  }

  summary.durationMs = Date.now() - started;
  summary.finishedAt = new Date().toISOString();
  summary.dryRun = dryRun;
  summary.createUnbound = Boolean(createUnbound);
  summary.missingUserPolicy = policy;
  summary.deactivateDisabled = Boolean(deactivateDisabled);

  return summary;
}

module.exports = {
  MAX_ISSUES,
  MISSING_USER_POLICIES,
  runKeycloakUserSync,
};
