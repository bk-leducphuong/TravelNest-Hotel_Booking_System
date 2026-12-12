const ApiError = require('@shared/ApiError');
const { auditService } = require('@platform/audit');
const { ROLES } = require('@platform/auth/roles');
const hotelMembershipRepository = require('../repositories/hotel-membership.repository');
const authRepository = require('../repositories/auth.repository');
const userRepository = require('../repositories/user.repository');

/**
 * Members (owner/manager/staff) of a hotel, for the back-office team page.
 */
async function listHotelStaff(hotelId) {
  const memberships = await hotelMembershipRepository.listByHotel(hotelId);

  const staff = memberships.map((membership) => ({
    id: membership.id,
    userId: membership.user_id,
    hotelId: membership.hotel_id,
    role: membership.role?.name ?? null,
    isPrimaryOwner: Boolean(membership.is_primary_owner),
    email: membership.user?.email ?? null,
    firstName: membership.user?.first_name ?? null,
    lastName: membership.user?.last_name ?? null,
    createdAt: membership.created_at,
  }));

  return { staff };
}

/**
 * Add an *existing* user (by email) to a hotel with a hotel-scoped role.
 * Phase 2a: the user must already have an account.
 */
async function addHotelStaff(hotelId, { email, role }, { actorUserId, requestId } = {}) {
  const roleRecord = await authRepository.findRoleByName(role);
  if (!roleRecord) {
    throw new ApiError(500, 'ROLE_NOT_PROVISIONED', `Role '${role}' is not provisioned`);
  }

  const user = await userRepository.findByEmail(email);
  if (!user) {
    throw new ApiError(
      404,
      'USER_NOT_FOUND',
      'No account exists for that email. The user must sign up before being added.'
    );
  }

  const membership = await hotelMembershipRepository.upsertHotelRole({
    userId: user.id,
    hotelId,
    roleId: roleRecord.id,
    isPrimaryOwner: false,
  });

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'hotel.staff_added',
    entityType: 'hotel_user',
    entityId: membership.id,
    hotelId,
    after: { userId: user.id, role },
    requestId,
  });

  return {
    staff: {
      id: membership.id,
      userId: user.id,
      hotelId,
      role,
      isPrimaryOwner: false,
      email: user.email,
    },
  };
}

/** Change a member's hotel role. Never demote the last remaining owner. */
async function updateHotelStaff(hotelId, userId, { role }, { actorUserId, requestId } = {}) {
  const membership = await hotelMembershipRepository.findByHotelAndUserWithRole(userId, hotelId);

  if (!membership) {
    throw new ApiError(404, 'HOTEL_STAFF_NOT_FOUND', 'Staff member not found for this hotel');
  }

  const roleRecord = await authRepository.findRoleByName(role);
  if (!roleRecord) {
    throw new ApiError(500, 'ROLE_NOT_PROVISIONED', `Role '${role}' is not provisioned`);
  }

  const currentRole = membership.role?.name ?? null;

  if (currentRole === ROLES.OWNER && role !== ROLES.OWNER) {
    const owners = await hotelMembershipRepository.countByHotelRoleNames(hotelId, [ROLES.OWNER]);
    if (owners <= 1) {
      throw new ApiError(409, 'LAST_OWNER', 'Cannot change the role of the last owner.');
    }
  }

  await hotelMembershipRepository.upsertHotelRole({
    userId,
    hotelId,
    roleId: roleRecord.id,
    isPrimaryOwner: Boolean(membership.is_primary_owner),
  });

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'hotel.staff_updated',
    entityType: 'hotel_user',
    entityId: membership.id,
    hotelId,
    before: { role: currentRole },
    after: { role },
    requestId,
  });

  return {
    staff: {
      id: membership.id,
      userId,
      hotelId,
      role,
      isPrimaryOwner: Boolean(membership.is_primary_owner),
    },
  };
}

/** Remove a member from a hotel. Never remove the last remaining owner. */
async function removeHotelStaff(hotelId, userId, { actorUserId, requestId } = {}) {
  const membership = await hotelMembershipRepository.findByHotelAndUserWithRole(userId, hotelId);

  if (!membership) {
    throw new ApiError(404, 'HOTEL_STAFF_NOT_FOUND', 'Staff member not found for this hotel');
  }

  if (membership.role?.name === ROLES.OWNER) {
    const owners = await hotelMembershipRepository.countByHotelRoleNames(hotelId, [ROLES.OWNER]);
    if (owners <= 1) {
      throw new ApiError(409, 'LAST_OWNER', 'Cannot remove the last owner of the hotel.');
    }
  }

  await hotelMembershipRepository.removeHotelRole(userId, hotelId);

  await auditService.record({
    actorUserId,
    actorType: actorUserId ? 'user' : 'system',
    action: 'hotel.staff_removed',
    entityType: 'hotel_user',
    entityId: membership.id,
    hotelId,
    before: { userId, role: membership.role?.name ?? null },
    requestId,
  });

  return { id: membership.id, userId, deleted: true };
}

module.exports = { listHotelStaff, addHotelStaff, updateHotelStaff, removeHotelStaff };
