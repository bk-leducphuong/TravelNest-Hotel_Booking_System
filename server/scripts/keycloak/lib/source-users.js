require('../../../register-aliases');

const { Op } = require('sequelize');

const db = require('../../../platform/database/index');

const {
  MANAGED_GLOBAL_ROLES,
  normalizeEmail,
} = require('../../../modules/identity/rules/keycloak-sync-rules');

const MANAGED_ROLE_NAMES = MANAGED_GLOBAL_ROLES;

async function fetchSourceUsers({ email = null, limit = null, offset = 0 } = {}) {
  const users = await db.users.findAll({
    where: email ? { email: normalizeEmail(email) } : {},
    // `id` is the tie-breaker. Timestamps are not unique (bulk inserts share
    // them), and an unstable sort makes LIMIT/OFFSET pagination skip rows.
    order: [
      ['created_at', 'ASC'],
      ['id', 'ASC'],
    ],
    limit: limit || undefined,
    offset: offset || undefined,
    include: [
      {
        model: db.auth_accounts,
        as: 'auth_accounts',
        attributes: ['id', 'provider', 'provider_user_id', 'password_hash'],
      },
      {
        model: db.user_roles,
        as: 'roles',
        attributes: ['id', 'role_id'],
        include: [
          {
            model: db.roles,
            as: 'role',
            attributes: ['id', 'name'],
          },
        ],
      },
    ],
  });

  return users.map((user) => {
    const plainUser = user.get({ plain: true });
    const normalizedEmail = normalizeEmail(plainUser.email);
    const managedRoles = (plainUser.roles || [])
      .map((entry) => entry.role?.name)
      .filter((roleName) => MANAGED_ROLE_NAMES.includes(roleName));
    const localAuthAccounts = (plainUser.auth_accounts || []).filter(
      (account) => account.provider === 'local'
    );

    return {
      ...plainUser,
      normalized_email: normalizedEmail,
      managed_role_names: Array.from(new Set(managedRoles)),
      local_auth_accounts: localAuthAccounts,
      auth_provider_names: Array.from(
        new Set((plainUser.auth_accounts || []).map((account) => account.provider).filter(Boolean))
      ),
    };
  });
}

async function findDuplicateEmails({ email = null } = {}) {
  const where = {
    deleted_at: {
      [Op.is]: null,
    },
  };

  if (email) {
    where.email = email.toLowerCase();
  }

  const rows = await db.users.findAll({
    where,
    attributes: ['email'],
    raw: true,
  });

  const counts = new Map();
  for (const row of rows) {
    const normalizedEmail = normalizeEmail(row.email);
    if (!normalizedEmail) {
      continue;
    }
    counts.set(normalizedEmail, (counts.get(normalizedEmail) || 0) + 1);
  }

  return Array.from(counts.entries())
    .filter(([, count]) => count > 1)
    .map(([duplicateEmail, count]) => ({ email: duplicateEmail, count }));
}

async function closeSource() {
  await db.sequelize.close();
}

module.exports = {
  MANAGED_ROLE_NAMES,
  closeSource,
  fetchSourceUsers,
  findDuplicateEmails,
};
