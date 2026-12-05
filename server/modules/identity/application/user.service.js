const bcrypt = require('bcryptjs');

const mediaModule = require('@modules/media');
const { AuthAccounts } = require('@platform/database');
const ApiError = require('@utils/ApiError');
const userRepository = require('../infrastructure/user.repository');

/**
 * Trim, strip markup/control characters and cap length on profile text.
 * Output is also escaped client-side; this keeps stored values clean.
 */
function sanitizeProfileText(value, maxLength = 500) {
  if (typeof value !== 'string') return value;

  return (
    value
      .replace(/[<>]/g, '')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim()
      .slice(0, maxLength)
  );
}

/**
 * User Service - Contains main business logic
 * Follows RESTful API standards
 */

class UserService {
  /**
   * Get user information
   * @param {number} userId - User ID
   * @returns {Promise<Object>} User information
   */
  async getUserInformation(userId) {
    const user = await userRepository.findById(userId);
    if (!user) {
      throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
    }

    const userData = user.toJSON();
    const roles = userData.roles?.map((userRole) => userRole.role?.name).filter(Boolean) || [];

    return {
      ...userData,
      full_name: user.full_name,
      username: user.full_name,
      profile_picture_url: userData.profile_picture_url || null,
      user_role: roles[0] || null,
      roles,
    };
  }

  /**
   * Update user (partial update)
   * @param {number} userId - User ID
   * @param {Object} updateData - Fields to update
   * @returns {Promise<void>}
   */
  async updateUser(userId, updateData) {
    // Validate user exists
    const user = await userRepository.findById(userId);
    if (!user) {
      throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
    }

    // If email is being updated, check for uniqueness
    if (updateData.email) {
      const existingUser = await userRepository.findByEmail(updateData.email);
      if (existingUser && existingUser.id !== userId) {
        throw new ApiError(409, 'EMAIL_ALREADY_IN_USE', 'Email already in use');
      }
    }

    // Sanitize free-text fields before persisting.
    const sanitized = {};
    for (const [field, value] of Object.entries(updateData)) {
      sanitized[field] = typeof value === 'string' ? sanitizeProfileText(value) : value;
    }

    await userRepository.updateById(userId, sanitized);
  }

  /**
   * Update user avatar
   * @param {number} userId - User ID
   * @param {object} file - Uploaded file from multer
   * @returns {Promise<string>} Profile picture URL
   */
  async updateAvatar(userId, file) {
    try {
      const result = await mediaModule.uploadAvatar(userId, file);
      await mediaModule.waitForImageActive(result.imageId);
      await userRepository.updateById(userId, {
        profile_picture_url: result.profilePictureUrl,
      });
      return result.profilePictureUrl;
    } catch (error) {
      if (error instanceof ApiError) {
        throw error;
      }
      throw new ApiError(500, 'UPLOAD_FAILED', 'Failed to upload image to storage');
    }
  }

  /**
   * Get favorite hotels with pagination
   * @param {number} userId - User ID
   * @param {number} page - Page number (default: 1)
   * @param {number} limit - Items per page (default: 20, max: 100)
   * @returns {Promise<Object>} Hotels with pagination metadata
   */
  async getFavoriteHotels(userId, page = 1, limit = 20) {
    const offset = (page - 1) * limit;

    // Get favorite hotels with pagination
    const { count, rows: favoriteHotels } =
      await userRepository.findFavoriteHotelsByUserIdPaginated(userId, limit, offset);

    // Get hotel information for each favorite
    const hotelsWithInfo = await Promise.all(
      favoriteHotels.map(async (hotel) => {
        const hotelInformation = await userRepository.findHotelById(hotel.hotel_id);
        return {
          ...hotel.toJSON(),
          hotelInformation,
        };
      })
    );

    return {
      hotels: hotelsWithInfo,
      page,
      limit,
      total: count,
    };
  }

  /**
   * Add favorite hotel
   * @param {number} userId - User ID
   * @param {number} hotelId - Hotel ID
   * @returns {Promise<void>}
   */
  async addFavoriteHotel(userId, hotelId) {
    // Check if hotel is already saved
    const hotelIsSaved = await userRepository.findSavedHotel(userId, hotelId);
    if (hotelIsSaved) {
      throw new ApiError(409, 'HOTEL_ALREADY_FAVORITE', 'Hotel already in favorites');
    }

    try {
      await userRepository.createSavedHotel(userId, hotelId);
    } catch (err) {
      // `saved_hotels.hotel_id` has an FK to `hotels`. A missing hotel (or a
      // hotel deleted between the check and the insert) surfaces as a foreign
      // key error — map it to a clean 404 instead of a 500.
      if (err && err.name === 'SequelizeForeignKeyConstraintError') {
        throw new ApiError(404, 'HOTEL_NOT_FOUND', 'Hotel not found');
      }
      throw err;
    }
  }

  /**
   * Remove favorite hotel
   * @param {number} userId - User ID
   * @param {number} hotelId - Hotel ID
   * @returns {Promise<void>}
   */
  async removeFavoriteHotel(userId, hotelId) {
    await userRepository.deleteSavedHotel(userId, hotelId);
  }

  /**
   * Check if hotel is favorite
   * @param {number} userId - User ID
   * @param {number} hotelId - Hotel ID
   * @returns {Promise<boolean>}
   */
  async checkFavoriteHotel(userId, hotelId) {
    const savedHotel = await userRepository.findSavedHotel(userId, hotelId);
    return !!savedHotel;
  }

  /**
   * Read the Stripe customer id mapped to the user (null when unset).
   * @param {number|string} userId
   * @returns {Promise<string|null>}
   */
  async getStripeCustomerId(userId) {
    return await userRepository.findStripeCustomerIdById(userId);
  }

  /**
   * Persist the Stripe customer id for the user.
   * @param {number|string} userId
   * @param {string} customerId
   * @returns {Promise<void>}
   */
  async setStripeCustomerId(userId, customerId) {
    await userRepository.setStripeCustomerId(userId, customerId);
  }

  /**
   * Resolve the local user that owns a Stripe customer (used by webhooks).
   * @param {string} customerId
   * @returns {Promise<number|string|null>}
   */
  async findUserIdByStripeCustomerId(customerId) {
    return await userRepository.findUserIdByStripeCustomerId(customerId);
  }

  /**
   * Minimal contact details used to provision a Stripe customer.
   * @param {number|string} userId
   * @returns {Promise<{id: string, email: string, name?: string}|null>}
   */
  async getPaymentCustomerContact(userId) {
    return await userRepository.findContactById(userId);
  }

  /**
   * Reset user password
   * @param {number} userId - User ID
   * @param {string} oldPassword - Current password
   * @param {string} newPassword - New password
   * @returns {Promise<void>}
   */
  async resetPassword(userId, oldPassword, newPassword) {
    // Get user with password hash
    const user = await userRepository.findByIdWithPassword(userId);
    if (!user) {
      throw new ApiError(404, 'USER_NOT_FOUND', 'User not found');
    }

    // Verify old password
    const isMatch = await bcrypt.compare(oldPassword, user.auth_accounts[0]?.password_hash || '');
    if (!isMatch) {
      throw new ApiError(401, 'INVALID_PASSWORD', 'Old password is incorrect');
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(newPassword, 10);

    // Update password
    await AuthAccounts.update(
      { password_hash: hashedPassword },
      {
        where: {
          user_id: user.id,
          provider: 'local',
        },
      }
    );
  }
}

module.exports = new UserService();
