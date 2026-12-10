const { runKeycloakUserSync } = require('@modules/identity/application/keycloak-user-sync.service');

function user(overrides = {}) {
  return {
    id: 'u1',
    email: 'owner@example.com',
    status: 'active',
    keycloak_user_id: 'kc-1',
    managed_role_names: ['user'],
    local_auth_accounts: [{ provider: 'local', password_hash: 'hash' }],
    ...overrides,
  };
}

function adminClient(overrides = {}) {
  return {
    getUserById: jest.fn(),
    findUsersByEmail: jest.fn(),
    getUserRealmRoleNames: jest.fn(),
    ...overrides,
  };
}

async function run(users, options = {}) {
  const client = options.adminClient || adminClient();
  const fetchUsers = jest.fn().mockImplementation(({ offset }) => (offset === 0 ? users : []));
  const migrateUser = options.migrateUser || jest.fn().mockResolvedValue({ status: 'skipped' });
  const updateStatus = options.updateStatus || jest.fn().mockResolvedValue(undefined);
  const summary = await runKeycloakUserSync({
    adminClient: client,
    fetchUsers,
    migrateUser,
    bindKeycloakUserId: jest.fn(),
    updateStatus,
    batchSize: 500,
    ...options,
  });
  return { summary, client, fetchUsers, migrateUser, updateStatus };
}

describe('keycloak user sync service', () => {
  it('treats catalog owners as normal unbound users and creates them when enabled', async () => {
    const catalogOwner = user({
      email: 'catalog+hotel-1@travelnest.local',
      keycloak_user_id: null,
    });
    const client = adminClient({ findUsersByEmail: jest.fn().mockResolvedValue([]) });
    const migrateUser = jest
      .fn()
      .mockResolvedValue({ status: 'created', keycloakUserId: 'kc-catalog' });

    const { summary } = await run([catalogOwner], {
      adminClient: client,
      migrateUser,
      createUnbound: true,
    });

    expect(migrateUser).toHaveBeenCalledTimes(1);
    expect(summary.repaired).toBe(1);
    expect(summary.repairs[0]).toMatchObject({ action: 'create_unbound' });
    expect(summary.unresolved).toBe(0);
  });

  it('binds an unbound local user to an existing Keycloak email', async () => {
    const unbound = user({ keycloak_user_id: null });
    const client = adminClient({
      findUsersByEmail: jest.fn().mockResolvedValue([{ id: 'kc-new', email: unbound.email }]),
    });
    const migrateUser = jest
      .fn()
      .mockResolvedValue({ status: 'bound_existing', keycloakUserId: 'kc-new' });

    const { summary } = await run([unbound], { adminClient: client, migrateUser });

    expect(migrateUser).toHaveBeenCalledTimes(1);
    expect(summary.repaired).toBe(1);
    expect(summary.repairs[0]).toMatchObject({ action: 'bind_by_email' });
    expect(summary.unresolved).toBe(0);
  });

  it('reports an unbound local user when no Keycloak account exists', async () => {
    const unbound = user({ keycloak_user_id: null });
    const client = adminClient({ findUsersByEmail: jest.fn().mockResolvedValue([]) });

    const { summary, migrateUser } = await run([unbound], { adminClient: client });

    expect(migrateUser).not.toHaveBeenCalled();
    expect(summary.unresolved).toBe(1);
    expect(summary.issues[0]).toMatchObject({ code: 'UNBOUND_LOCAL_USER' });
  });

  it('adds missing managed roles and reports extra Keycloak roles', async () => {
    const bound = user({ managed_role_names: ['user'] });
    const client = adminClient({
      getUserById: jest.fn().mockResolvedValue({ id: 'kc-1', email: bound.email, enabled: true }),
      getUserRealmRoleNames: jest.fn().mockResolvedValue(['support_agent']),
    });
    const migrateUser = jest.fn().mockResolvedValue({ status: 'skipped' });

    const { summary } = await run([bound], { adminClient: client, migrateUser });

    expect(migrateUser).toHaveBeenCalledTimes(1);
    expect(summary.repaired).toBe(1);
    expect(summary.repairs[0]).toMatchObject({
      action: 'add_managed_roles',
      roles: ['user'],
    });
    expect(summary.unresolved).toBe(1);
    expect(summary.issues[0]).toMatchObject({
      code: 'EXTRA_MANAGED_ROLES',
      roles: ['support_agent'],
    });
  });

  it('recreates a missing bound Keycloak user under the recreate policy', async () => {
    const bound = user();
    const client = adminClient({ getUserById: jest.fn().mockResolvedValue(null) });
    const migrateUser = jest.fn().mockResolvedValue({ status: 'created', keycloakUserId: 'kc-2' });

    const { summary } = await run([bound], { adminClient: client, migrateUser });

    expect(migrateUser).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceUser: expect.objectContaining({ keycloak_user_id: null }),
      })
    );
    expect(summary.repaired).toBe(1);
    expect(summary.repairs[0]).toMatchObject({ action: 'recreate_missing' });
  });

  it('reports a missing bound Keycloak user under the report policy', async () => {
    const bound = user();
    const client = adminClient({ getUserById: jest.fn().mockResolvedValue(null) });

    const { summary, migrateUser } = await run([bound], {
      adminClient: client,
      missingUserPolicy: 'report',
    });

    expect(migrateUser).not.toHaveBeenCalled();
    expect(summary.unresolved).toBe(1);
    expect(summary.issues[0]).toMatchObject({ code: 'BOUND_KEYCLOAK_USER_MISSING' });
  });

  it('does not repair a Keycloak email mismatch', async () => {
    const bound = user();
    const client = adminClient({
      getUserById: jest
        .fn()
        .mockResolvedValue({ id: 'kc-1', email: 'different@example.com', enabled: true }),
    });

    const { summary, migrateUser } = await run([bound], { adminClient: client });

    expect(migrateUser).not.toHaveBeenCalled();
    expect(summary.unresolved).toBe(1);
    expect(summary.issues[0]).toMatchObject({ code: 'KEYCLOAK_EMAIL_MISMATCH' });
  });

  it('optionally deactivates a local user when Keycloak is disabled', async () => {
    const bound = user();
    const client = adminClient({
      getUserById: jest.fn().mockResolvedValue({ id: 'kc-1', email: bound.email, enabled: false }),
    });
    const updateStatus = jest.fn().mockResolvedValue(undefined);

    const { summary } = await run([bound], {
      adminClient: client,
      updateStatus,
      deactivateDisabled: true,
    });

    expect(updateStatus).toHaveBeenCalledWith('u1', 'inactive');
    expect(summary.repaired).toBe(1);
    expect(summary.repairs[0]).toMatchObject({ action: 'deactivate_local' });
  });

  it('reports disabled Keycloak users without deactivating by default', async () => {
    const bound = user();
    const client = adminClient({
      getUserById: jest.fn().mockResolvedValue({ id: 'kc-1', email: bound.email, enabled: false }),
    });
    const updateStatus = jest.fn().mockResolvedValue(undefined);

    const { summary } = await run([bound], { adminClient: client, updateStatus });

    expect(updateStatus).not.toHaveBeenCalled();
    expect(summary.unresolved).toBe(1);
    expect(summary.issues[0]).toMatchObject({ code: 'KEYCLOAK_USER_DISABLED' });
  });

  it('skips duplicate local emails before binding either account', async () => {
    const first = user({ id: 'u1', keycloak_user_id: null });
    const second = user({ id: 'u2', keycloak_user_id: null });
    const client = adminClient();

    const { summary, migrateUser } = await run([first, second], {
      adminClient: client,
      duplicateEmails: new Set([first.email]),
    });

    expect(migrateUser).not.toHaveBeenCalled();
    expect(summary.unresolved).toBe(2);
    expect(summary.issues.every((issue) => issue.code === 'DUPLICATE_EMAIL')).toBe(true);
  });

  it('does not write during a dry run', async () => {
    const unbound = user({ keycloak_user_id: null });
    const client = adminClient({
      findUsersByEmail: jest.fn().mockResolvedValue([{ id: 'kc-new', email: unbound.email }]),
    });

    const { summary, migrateUser } = await run([unbound], {
      adminClient: client,
      dryRun: true,
    });

    expect(migrateUser).not.toHaveBeenCalled();
    expect(summary.repaired).toBe(0);
    expect(summary.wouldRepair).toBe(1);
  });
});
