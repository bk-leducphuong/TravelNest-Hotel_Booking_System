const ApiError = require('@shared/ApiError');
const { ROLES } = require('@platform/auth/roles');
const authRepository = require('../repositories/auth.repository');
const hotelMembershipRepository = require('../repositories/hotel-membership.repository');

const MANAGED_GLOBAL_ROLES = [ROLES.USER, ROLES.ADMIN, ROLES.SUPPORT_AGENT];

function deriveNames(claims) {
  const givenName = claims.payload.given_name?.trim();
  const familyName = claims.payload.family_name?.trim();

  if (givenName && familyName) {
    return {
      firstName: givenName,
      lastName: familyName,
    };
  }

  const fullName = claims.payload.name?.trim();
  if (fullName) {
    const [firstName, ...rest] = fullName.split(/\s+/);
    return {
      firstName: firstName || 'TravelNest',
      lastName: rest.join(' ') || firstName || 'User',
    };
  }

  const localPart = claims.email?.split('@')[0] || 'travelnest-user';
  return {
    firstName: localPart,
    lastName: 'User',
  };
}

function getManagedRoleNamesFromClaims(roleNames) {
  const normalizedRoleNames = new Set(Array.isArray(roleNames) ? roleNames : []);
  const managedRoleNames = MANAGED_GLOBAL_ROLES.filter((roleName) =>
    normalizedRoleNames.has(roleName)
  );

  if (managedRoleNames.length === 0) {
    managedRoleNames.push(ROLES.USER);
  }

  return managedRoleNames;
}

class IdentityService {
  async resolveAuthenticatedUser(claims) {
    if (!claims?.subject) {
      throw new ApiError(401, 'INVALID_TOKEN', 'Bearer token is missing the subject claim');
    }

    const email = claims.email ? String(claims.email).trim().toLowerCase() : '';
    if (!email) {
      throw new ApiError(401, 'INVALID_TOKEN', 'Bearer token is missing the email claim');
    }

    if (claims?.payload?.email_verified !== true) {
      throw new ApiError(
        403,
        'EMAIL_VERIFICATION_REQUIRED',
        'Verify your email address in Keycloak before accessing TravelNest.'
      );
    }

    let user = await authRepository.findByKeycloakUserId(claims.subject);

    if (!user) {
      user = await authRepository.findByEmail(email);

      if (user) {
        if (user.keycloak_user_id && user.keycloak_user_id !== claims.subject) {
          throw new ApiError(
            409,
            'KEYCLOAK_SUBJECT_MISMATCH',
            'The local account is already linked to a different Keycloak user'
          );
        }

        await authRepository.bindKeycloakUserId(user.id, claims.subject);
      } else {
        // A soft-deleted account still occupies the unique `users.email` index,
        // so inserting a "new" user for the same email fails with a duplicate
        // key error. Detect that and return a terminal, actionable error instead
        // of a 500 that the client is left to retry.
        const existing = await authRepository.findIncludingDeleted({
          email,
          keycloakUserId: claims.subject,
        });

        if (existing?.deleted_at) {
          throw new ApiError(
            403,
            'ACCOUNT_DELETED',
            'This account has been deleted. Please contact support.'
          );
        }

        const { firstName, lastName } = deriveNames(claims);

        try {
          user = await authRepository.createUser({
            keycloak_user_id: claims.subject,
            email,
            first_name: firstName,
            last_name: lastName,
            status: 'active',
            email_verified_at: new Date(),
          });
        } catch (error) {
          // Concurrent first logins for the same identity can race between the
          // lookup above and the insert. Re-resolve rather than failing.
          if (error?.name !== 'SequelizeUniqueConstraintError') {
            throw error;
          }

          user =
            (await authRepository.findByKeycloakUserId(claims.subject)) ||
            (await authRepository.findByEmail(email));

          if (!user) {
            throw new ApiError(
              409,
              'ACCOUNT_CONFLICT',
              'An account with this email address already exists.'
            );
          }
        }
      }
    }

    await this.syncManagedRoles(user.id, claims.roles);
    await authRepository.updateLastLogin(user.id);

    const userWithContext = await authRepository.getUserWithContext(user.id);
    if (!userWithContext) {
      throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
    }

    if (userWithContext.status !== 'active') {
      throw new ApiError(
        403,
        'ACCOUNT_INACTIVE',
        `Account is ${userWithContext.status}. Please contact support.`
      );
    }

    return userWithContext;
  }

  async syncManagedRoles(userId, tokenRoleNames) {
    const desiredRoleNames = getManagedRoleNamesFromClaims(tokenRoleNames);
    const managedRoles = await authRepository.findRolesByNames(MANAGED_GLOBAL_ROLES);
    const desiredRoles = managedRoles.filter((role) => desiredRoleNames.includes(role.name));

    await authRepository.replaceManagedUserRoles(
      userId,
      desiredRoles.map((role) => role.id),
      managedRoles.map((role) => role.id)
    );
  }

  /**
   * Link a user to a hotel as its (primary) owner. Used when a partner submits
   * the join onboarding form, so the new property is manageable afterwards.
   */
  async assignHotelOwner(userId, hotelId, { isPrimaryOwner = true, transaction } = {}) {
    if (!userId || !hotelId) {
      throw new ApiError(400, 'MISSING_HOTEL_OWNER', 'userId and hotelId are required');
    }

    const role = await authRepository.findRoleByName(ROLES.OWNER);
    if (!role) {
      throw new ApiError(500, 'OWNER_ROLE_MISSING', 'Owner role is not provisioned');
    }

    return await hotelMembershipRepository.upsertHotelRole(
      {
        userId,
        hotelId,
        roleId: role.id,
        isPrimaryOwner,
      },
      { transaction }
    );
  }

  /**
   * The hotel a user primarily owns (onboarding makes the submitter the primary
   * owner), or null when they have not onboarded yet. Used to make the join form
   * idempotent instead of creating a duplicate property on every submit.
   */
  async getPrimaryHotelIdForUser(userId) {
    if (!userId) {
      return null;
    }

    const membership = await hotelMembershipRepository.findPrimaryByUser(userId);
    return membership ? membership.hotel_id : null;
  }

  /** Whether the user has any membership (owner/manager/staff) on the hotel. */
  async userHasHotelAccess(userId, hotelId) {
    if (!userId || !hotelId) {
      return false;
    }

    const membership = await hotelMembershipRepository.findByHotelAndUser(userId, hotelId);
    return Boolean(membership);
  }
}

module.exports = new IdentityService();
