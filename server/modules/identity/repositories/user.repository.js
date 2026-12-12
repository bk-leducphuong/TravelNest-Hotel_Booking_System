const { Op } = require('sequelize');

const {
  Users,
  SavedHotels,
  Hotels,
  HotelRatingSummaries,
  Images,
  AuthAccounts,
  UserRoles,
  Roles,
} = require('@platform/database');

/**
 * User Repository - Contains all database operations for users
 * Only repositories may import Sequelize models
 */

class UserRepository {
  /** Users that still need a Keycloak account (excludes soft-deleted users). */
  async countWithoutKeycloakId() {
    return await Users.count({ where: { keycloak_user_id: null } });
  }

  /**
   * Find user by ID
   */
  async findById(userId) {
    return await Users.findOne({
      where: { id: userId },
      attributes: [
        'id',
        'email',
        'first_name',
        'last_name',
        'profile_picture_url',
        'phone_number',
        'address',
        'nationality',
        'country',
        'date_of_birth',
        'gender',
        'preferred_locale',
      ],
      include: [
        {
          model: UserRoles,
          as: 'roles',
          attributes: ['role_id'],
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
   * Find user by ID with password hash (for password verification)
   */
  async findByIdWithPassword(userId) {
    return await Users.findOne({
      where: { id: userId },
      attributes: ['id', 'email'],
      include: [
        {
          model: AuthAccounts,
          as: 'auth_accounts',
          required: true,
          where: {
            provider: 'local',
          },
          attributes: ['password_hash'],
        },
      ],
    });
  }

  /**
   * Find user by email
   */
  async findByEmail(email) {
    return await Users.findOne({
      where: { email },
      attributes: ['id', 'email'],
    });
  }

  /**
   * Update user field by ID
   */
  async updateById(userId, updateData) {
    return await Users.update(updateData, {
      where: { id: userId },
    });
  }

  /**
   * Read the Stripe customer id mapped to a user.
   */
  async findStripeCustomerIdById(userId) {
    const user = await Users.findOne({
      where: { id: userId },
      attributes: ['stripe_customer_id'],
      raw: true,
    });

    return user?.stripe_customer_id || null;
  }

  /**
   * Persist the Stripe customer id mapped to a user.
   */
  async setStripeCustomerId(userId, customerId) {
    return await Users.update({ stripe_customer_id: customerId }, { where: { id: userId } });
  }

  /**
   * Resolve the local user that owns a Stripe customer.
   */
  async findUserIdByStripeCustomerId(customerId) {
    if (!customerId) {
      return null;
    }

    const user = await Users.findOne({
      where: { stripe_customer_id: customerId },
      attributes: ['id'],
      raw: true,
    });

    return user?.id || null;
  }

  /**
   * Minimal contact details used when provisioning a Stripe customer.
   */
  async findContactById(userId) {
    const user = await Users.findOne({
      where: { id: userId },
      attributes: ['id', 'email', 'first_name', 'last_name'],
      raw: true,
    });

    if (!user) {
      return null;
    }

    return {
      id: user.id,
      email: user.email,
      name: [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || undefined,
    };
  }

  /**
   * Find all favorite hotels for a user
   */
  async findFavoriteHotelsByUserId(userId) {
    return await SavedHotels.findAll({
      where: { user_id: userId },
      attributes: ['hotel_id'],
    });
  }

  /**
   * Find saved hotel IDs for a user within a known hotel ID list
   */
  async findFavoriteHotelIds(userId, hotelIds) {
    if (!userId || !Array.isArray(hotelIds) || hotelIds.length === 0) {
      return [];
    }

    const savedHotels = await SavedHotels.findAll({
      where: {
        user_id: userId,
        hotel_id: {
          [Op.in]: hotelIds,
        },
      },
      attributes: ['hotel_id'],
      raw: true,
    });

    return savedHotels.map((hotel) => hotel.hotel_id);
  }

  /**
   * Find favorite hotels for a user with pagination
   */
  async findFavoriteHotelsByUserIdPaginated(userId, limit, offset) {
    return await SavedHotels.findAndCountAll({
      where: { user_id: userId },
      attributes: ['hotel_id'],
      limit,
      offset,
    });
  }

  /**
   * Find hotel by ID
   */
  async findHotelById(hotelId) {
    const [hotel, ratingSummary, images] = await Promise.all([
      Hotels.findOne({
        where: { id: hotelId },
        attributes: [
          'id',
          'name',
          'address',
          'hotel_class',
          'check_in_time',
          'check_out_time',
          'min_price',
        ],
        raw: true,
      }),
      HotelRatingSummaries.findOne({
        where: { hotel_id: hotelId },
        attributes: ['overall_rating'],
        raw: true,
      }),
      Images.findAll({
        where: { entity_type: 'hotel', entity_id: hotelId, status: 'active' },
        attributes: ['object_key', 'is_primary', 'display_order'],
        order: [
          ['is_primary', 'DESC'],
          ['display_order', 'ASC'],
        ],
        raw: true,
      }),
    ]);

    if (!hotel) {
      return null;
    }

    return {
      ...hotel,
      overall_rating: ratingSummary?.overall_rating ?? 0,
      image_urls: images.map((image) => image.object_key),
    };
  }

  /**
   * Check if hotel is saved by user
   */
  async findSavedHotel(userId, hotelId) {
    return await SavedHotels.findOne({
      where: {
        hotel_id: hotelId,
        user_id: userId,
      },
    });
  }

  /**
   * Create saved hotel
   */
  async createSavedHotel(userId, hotelId) {
    return await SavedHotels.create({
      hotel_id: hotelId,
      user_id: userId,
    });
  }

  /**
   * Delete saved hotel
   */
  async deleteSavedHotel(userId, hotelId) {
    return await SavedHotels.destroy({
      where: {
        hotel_id: hotelId,
        user_id: userId,
      },
    });
  }
}

module.exports = new UserRepository();
