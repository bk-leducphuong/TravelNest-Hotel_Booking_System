'use strict';

// Hotel owners can now generate and process payouts for their own hotel.
// The permission already exists for admin, so only the role mapping is new;
// insert the permission defensively for databases that were seeded without it.
const PERMISSION = ['payment.process', 'Process payments'];

const ROLE_PERMISSIONS = {
  owner: ['payment.process'],
};

module.exports = {
  async up(queryInterface) {
    const now = new Date();

    for (const [name, description] of PERMISSION) {
      await queryInterface.sequelize.query(
        `INSERT IGNORE INTO permissions (id, name, description, created_at, updated_at)
         VALUES (UUID(), :name, :description, :now, :now)`,
        { replacements: { name, description, now } }
      );
    }

    for (const [roleName, permissionNames] of Object.entries(ROLE_PERMISSIONS)) {
      for (const permissionName of permissionNames) {
        await queryInterface.sequelize.query(
          `INSERT IGNORE INTO role_permissions (id, role_id, permission_id, created_at, updated_at)
           SELECT UUID(), r.id, p.id, :now, :now
             FROM roles r
             JOIN permissions p ON p.name = :permissionName
            WHERE r.name = :roleName`,
          { replacements: { roleName, permissionName, now } }
        );
      }
    }
  },

  async down(queryInterface) {
    for (const [roleName, permissionNames] of Object.entries(ROLE_PERMISSIONS)) {
      for (const permissionName of permissionNames) {
        await queryInterface.sequelize.query(
          `DELETE rp FROM role_permissions rp
             JOIN roles r ON r.id = rp.role_id
             JOIN permissions p ON p.id = rp.permission_id
            WHERE r.name = :roleName AND p.name = :permissionName`,
          { replacements: { roleName, permissionName } }
        );
      }
    }
  },
};
