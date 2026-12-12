const {
  Users,
  Roles,
  UserRoles,
  HotelUsers,
  AuthAccounts,
  Permissions,
  RolePermissions,
  Hotels,
  sequelize,
} = require('@platform/database');
const { Op } = require('sequelize');

/**
 * Hard safety cap for the authenticated user context.
 *
 * The context eagerly loads every hotel membership with its role, permissions
 * and hotel. One user with ~12,600 hotels OOM-killed the API, so never load an
 * unbounded portfolio on every request. A handful of hotels per user is the
 * product norm; larger portfolios need an active-hotel-only context.
 */
const MAX_HOTEL_CONTEXT_ROLES = 200;

const USER_CONTEXT_INCLUDE = [
  {
    model: UserRoles,
    as: 'roles',
    include: [
      {
        model: Roles,
        as: 'role',
        attributes: ['id', 'name', 'description'],
        include: [
          {
            model: Permissions,
            as: 'permissions',
            through: {
              model: RolePermissions,
              attributes: [],
            },
            attributes: ['id', 'name', 'description'],
          },
        ],
      },
    ],
  },
  {
    model: HotelUsers,
    as: 'hotel_roles',
    attributes: ['hotel_id', 'role_id', 'is_primary_owner'],
    separate: true,
    limit: MAX_HOTEL_CONTEXT_ROLES,
    order: [
      ['is_primary_owner', 'DESC'],
      ['updated_at', 'DESC'],
    ],
    include: [
      {
        model: Roles,
        as: 'role',
        attributes: ['id', 'name', 'description'],
        include: [
          {
            model: Permissions,
            as: 'permissions',
            through: {
              model: RolePermissions,
              attributes: [],
            },
            attributes: ['id', 'name', 'description'],
          },
        ],
      },
      {
        model: Hotels,
        as: 'hotel',
        attributes: ['id', 'name'],
        required: false,
      },
    ],
  },
];

/**
 * Auth Repository - Contains all database operations for authentication
 * Only repositories may import Sequelize models
 */

class AuthRepository {
  /**
   * Find user by email with role check
   * @param {string} email - User email
   * @param {string} roleName - Role name (e.g., 'guest', 'hotel_manager')
   * @returns {Promise<Object|null>} User with role information
   */
  async findByEmailAndRole(email, roleName) {
    const role = await Roles.findOne({ where: { name: roleName } });
    if (!role) {
      return null;
    }

    return await Users.findOne({
      where: { email },
      include: [
        {
          model: UserRoles,
          as: 'roles',
          where: { role_id: role.id },
          required: true,
          include: [
            {
              model: Roles,
              as: 'role',
              attributes: ['id', 'name', 'description'],
            },
          ],
        },
      ],
    });
  }

  /**
   * Find user by email
   * @param {string} email - User email
   * @returns {Promise<Object|null>} User object
   */
  async findByEmail(email) {
    return await Users.findOne({
      where: { email },
      include: USER_CONTEXT_INCLUDE,
    });
  }

  async findByKeycloakUserId(keycloakUserId) {
    return await Users.findOne({
      where: { keycloak_user_id: keycloakUserId },
      include: USER_CONTEXT_INCLUDE,
    });
  }

  /**
   * Find a user by email and/or Keycloak subject INCLUDING soft-deleted rows.
   *
   * `users` is paranoid, so the queries above hide soft-deleted accounts — but
   * the unique index on `users.email` still covers them. Without this lookup a
   * deleted account looks "new", the service tries to insert, and the duplicate
   * key error bubbles up as an opaque 401 that the SPA retries forever.
   *
   * @param {{ email?: string|null, keycloakUserId?: string|null }} identifiers
   * @returns {Promise<Object|null>}
   */
  async findIncludingDeleted({ email = null, keycloakUserId = null } = {}) {
    const conditions = [];
    if (email) {
      conditions.push({ email });
    }
    if (keycloakUserId) {
      conditions.push({ keycloak_user_id: keycloakUserId });
    }
    if (conditions.length === 0) {
      return null;
    }

    return await Users.findOne({
      where: { [Op.or]: conditions },
      attributes: ['id', 'email', 'keycloak_user_id', 'status', 'deleted_at'],
      paranoid: false,
    });
  }

  /**
   * Find user by email or phone number with role check
   * @param {string} email - User email
   * @param {string} phoneNumber - User phone number
   * @param {string} roleName - Role name
   * @returns {Promise<Object|null>} User with role information
   */
  async findByEmailOrPhoneAndRole(email, phoneNumber, roleName) {
    const role = await Roles.findOne({ where: { name: roleName } });
    if (!role) {
      return null;
    }

    return await Users.findOne({
      where: {
        [Op.or]: [{ email }, { phone_number: phoneNumber }],
      },
      include: [
        {
          model: UserRoles,
          as: 'roles',
          where: { role_id: role.id },
          required: true,
          include: [
            {
              model: Roles,
              as: 'role',
              attributes: ['id', 'name', 'description'],
            },
          ],
        },
      ],
    });
  }

  /**
   * Create new user
   * @param {Object} userData - User data to create
   * @returns {Promise<Object>} Created user
   */
  async createUser(userData) {
    return await Users.create(userData);
  }

  async bindKeycloakUserId(userId, keycloakUserId) {
    await Users.update({ keycloak_user_id: keycloakUserId }, { where: { id: userId } });
  }

  /**
   * Create local auth account for a user
   * @param {string} userId
   * @param {string} email
   * @param {string} passwordHash
   * @returns {Promise<Object>}
   */
  async createLocalAuthAccount(userId, email, passwordHash) {
    return await AuthAccounts.create({
      user_id: userId,
      provider: 'local',
      provider_user_id: email,
      password_hash: passwordHash,
    });
  }

  /**
   * Assign role to user
   * @param {string} userId - User ID
   * @param {string} roleId - Role ID
   * @returns {Promise<Object>} Created user role assignment
   */
  async assignRoleToUser(userId, roleId) {
    return await UserRoles.create({
      user_id: userId,
      role_id: roleId,
    });
  }

  /**
   * Find role by name
   * @param {string} roleName - Role name
   * @returns {Promise<Object|null>} Role object
   */
  async findRoleByName(roleName) {
    return await Roles.findOne({ where: { name: roleName } });
  }

  async findRolesByNames(roleNames) {
    if (!Array.isArray(roleNames) || roleNames.length === 0) {
      return [];
    }

    return await Roles.findAll({
      where: {
        name: {
          [Op.in]: roleNames,
        },
      },
    });
  }

  async replaceManagedUserRoles(userId, nextRoleIds, managedRoleIds) {
    if (!Array.isArray(managedRoleIds) || managedRoleIds.length === 0) {
      return;
    }

    await sequelize.transaction(async (transaction) => {
      const currentAssignments = await UserRoles.findAll({
        where: {
          user_id: userId,
          role_id: {
            [Op.in]: managedRoleIds,
          },
        },
        attributes: ['role_id'],
        transaction,
      });

      const currentRoleIds = new Set(currentAssignments.map((assignment) => assignment.role_id));
      const desiredRoleIds = new Set(Array.isArray(nextRoleIds) ? nextRoleIds : []);

      const roleIdsToDelete = managedRoleIds.filter(
        (roleId) => currentRoleIds.has(roleId) && !desiredRoleIds.has(roleId)
      );

      const roleIdsToCreate = [...desiredRoleIds].filter((roleId) => !currentRoleIds.has(roleId));

      if (roleIdsToDelete.length > 0) {
        await UserRoles.destroy({
          where: {
            user_id: userId,
            role_id: {
              [Op.in]: roleIdsToDelete,
            },
          },
          transaction,
        });
      }

      if (roleIdsToCreate.length > 0) {
        await UserRoles.bulkCreate(
          roleIdsToCreate.map((roleId) => ({
            user_id: userId,
            role_id: roleId,
          })),
          {
            ignoreDuplicates: true,
            transaction,
          }
        );
      }
    });
  }

  /**
   * Update user password by email
   * @param {string} email - User email
   * @param {string} passwordHash - Hashed password
   * @returns {Promise<number>} Number of updated rows
   */
  async updatePasswordByEmail(email, passwordHash) {
    const [updatedRows] = await AuthAccounts.update(
      { password_hash: passwordHash },
      {
        where: {
          provider: 'local',
          provider_user_id: email,
        },
      }
    );
    return updatedRows;
  }

  /**
   * Find user by email and role with password hash (for login)
   * @param {string} email - User email
   * @param {string} roleName - Role name
   * @returns {Promise<Object|null>} User with password hash and role
   */
  async findByEmailAndRoleWithPassword(email, roleName) {
    const role = await Roles.findOne({ where: { name: roleName } });
    if (!role) {
      return null;
    }

    const user = await Users.findOne({
      where: { email },
      attributes: ['id', 'email', 'status'],
      include: [
        {
          model: AuthAccounts,
          as: 'auth_accounts',
          required: true,
          where: {
            provider: 'local',
            provider_user_id: email,
          },
          attributes: ['password_hash'],
        },
        {
          model: UserRoles,
          as: 'roles',
          where: { role_id: role.id },
          required: true,
          include: [
            {
              model: Roles,
              as: 'role',
              attributes: ['id', 'name'],
            },
          ],
        },
      ],
    });

    if (user && user.roles && user.roles.length > 0) {
      return {
        id: user.id,
        email: user.email,
        password_hash: user.auth_accounts[0]?.password_hash || null,
        status: user.status,
        role: user.roles[0].role.name,
      };
    }

    return null;
  }

  /**
   * Update user last login timestamp
   * @param {string} userId - User ID
   * @returns {Promise<void>}
   */
  async updateLastLogin(userId) {
    await Users.update({ last_login_at: new Date() }, { where: { id: userId } });
  }

  async updateStatus(userId, status) {
    await Users.update({ status }, { where: { id: userId } });
  }

  /**
   * Get user with roles and hotel context
   * @param {string} userId - User ID
   * @returns {Promise<Object|null>} User with roles and hotel_users
   */
  async getUserWithContext(userId) {
    return await Users.findByPk(userId, {
      include: USER_CONTEXT_INCLUDE,
    });
  }
}

module.exports = new AuthRepository();
