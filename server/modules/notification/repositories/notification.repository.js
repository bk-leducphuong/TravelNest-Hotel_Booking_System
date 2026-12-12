const { Op } = require('sequelize');

const { Notifications, users } = require('@platform/database');

/**
 * Notification Repository - all inbox database operations.
 *
 * Every query scopes to `receiver_id`. Visibility is one shared definition:
 * not soft-deleted (paranoid) and not expired. List, unread count, category
 * counts and statistics all use it so the badge can never disagree with the
 * list.
 */

const SENDER_ATTRIBUTES = ['id', 'first_name', 'last_name', 'email'];

function visibleExpiryClause(now = new Date()) {
  return {
    [Op.or]: [{ expires_at: null }, { expires_at: { [Op.gt]: now } }],
  };
}

function publicFields(notification) {
  if (!notification) return null;
  const json = notification.toJSON ? notification.toJSON() : { ...notification };

  for (const field of [
    'deleted_at',
    'is_sent',
    'sent_at',
    'email_sent',
    'push_sent',
    'template_key',
    'template_version',
    'locale',
    'deduplication_key',
  ]) {
    delete json[field];
  }

  return json;
}

class NotificationRepository {
  async create(notificationData, options = {}) {
    return Notifications.create(notificationData, options);
  }

  async findByDeduplicationKey(deduplicationKey, options = {}) {
    if (!deduplicationKey) return null;
    return Notifications.findOne({
      where: { deduplication_key: deduplicationKey },
      ...options,
    });
  }

  /**
   * Create the inbox row unless its business deduplication key already exists.
   * Concurrent creators are protected by the unique index; the loser reads the
   * existing row.
   */
  async createIfAbsent(notificationData, options = {}) {
    const { transactional = false } = options;
    if (!notificationData.deduplication_key) {
      return { notification: await this.create(notificationData, options), created: true };
    }

    try {
      const notification = await Notifications.create(notificationData, options);
      return { notification, created: true };
    } catch (error) {
      if (error.name !== 'SequelizeUniqueConstraintError') throw error;
      if (!transactional) {
        const existing = await this.findByDeduplicationKey(notificationData.deduplication_key);
        return { notification: existing, created: false };
      }
      // Inside a transaction MySQL aborts the statement, not the transaction, so
      // reading the existing row is safe.
      const existing = await this.findByDeduplicationKey(notificationData.deduplication_key, {
        transaction: options.transaction,
      });
      return { notification: existing, created: false };
    }
  }

  async findByUserId(userId, options = {}) {
    const {
      limit = 20,
      offset = 0,
      unreadOnly = false,
      category = null,
      type = null,
      priority = null,
      includeExpired = false,
    } = options;

    const where = {
      receiver_id: userId,
      ...(includeExpired ? {} : visibleExpiryClause()),
    };

    if (unreadOnly) where.is_read = false;
    if (category) where.category = category;
    if (type) where.notification_type = type;
    if (priority) where.priority = priority;

    return Notifications.findAndCountAll({
      where,
      include: [
        {
          model: users,
          as: 'sender',
          attributes: SENDER_ATTRIBUTES,
          required: false,
        },
      ],
      order: [
        ['priority', 'DESC'],
        ['created_at', 'DESC'],
      ],
      limit,
      offset,
      distinct: true,
    });
  }

  async findById(notificationId, options = {}) {
    const { includeAssociations = true, transaction } = options;
    return Notifications.findOne({
      where: { id: notificationId },
      include: includeAssociations
        ? [
            { model: users, as: 'sender', attributes: SENDER_ATTRIBUTES, required: false },
            { model: users, as: 'receiver', attributes: SENDER_ATTRIBUTES, required: false },
          ]
        : undefined,
      transaction,
    });
  }

  /** Ownership check: returns null unless the row belongs to the user. */
  async findOwnedById(notificationId, userId, options = {}) {
    return Notifications.findOne({
      where: { id: notificationId, receiver_id: userId },
      transaction: options.transaction,
      lock: options.lock,
    });
  }

  async findByRelatedEntity(entityType, entityId, options = {}) {
    const { limit = 50, offset = 0 } = options;

    return Notifications.findAndCountAll({
      where: {
        related_entity_type: entityType,
        related_entity_id: entityId,
      },
      order: [['created_at', 'DESC']],
      limit,
      offset,
    });
  }

  async updateById(notificationId, updateData) {
    return Notifications.update(updateData, { where: { id: notificationId } });
  }

  /** Idempotent mark-read for an owned notification. */
  async markAsReadById(notificationId, options = {}) {
    return Notifications.update(
      { is_read: true, read_at: new Date() },
      {
        where: { id: notificationId, is_read: false },
        transaction: options.transaction,
      }
    );
  }

  /**
   * Mark every visible unread notification as read. Expired/hidden rows are
   * intentionally left untouched; they are excluded from counts too.
   */
  async markAllAsReadByUserId(userId, options = {}) {
    return Notifications.update(
      { is_read: true, read_at: new Date() },
      {
        where: {
          receiver_id: userId,
          is_read: false,
          ...visibleExpiryClause(),
        },
        transaction: options.transaction,
      }
    );
  }

  async markAsSentById(notificationId) {
    return Notifications.update(
      { is_sent: true, sent_at: new Date() },
      { where: { id: notificationId } }
    );
  }

  async countUnreadByUserId(userId, options = {}) {
    const { category = null } = options;

    return Notifications.count({
      where: {
        receiver_id: userId,
        is_read: false,
        ...(category ? { category } : {}),
        ...visibleExpiryClause(),
      },
    });
  }

  async countByCategory(userId) {
    const rows = await Notifications.findAll({
      where: {
        receiver_id: userId,
        is_read: false,
        ...visibleExpiryClause(),
      },
      attributes: [
        'category',
        [Notifications.sequelize.fn('COUNT', Notifications.sequelize.col('id')), 'count'],
      ],
      group: ['category'],
    });

    return rows.reduce((acc, item) => {
      acc[item.category] = parseInt(item.get('count'), 10);
      return acc;
    }, {});
  }

  async getStatistics(userId) {
    const [total, unread, byCategory] = await Promise.all([
      Notifications.count({ where: { receiver_id: userId, ...visibleExpiryClause() } }),
      this.countUnreadByUserId(userId),
      this.countByCategory(userId),
    ]);

    return {
      total,
      unread,
      read: total - unread,
      byCategory,
    };
  }

  async deleteById(notificationId) {
    return Notifications.destroy({ where: { id: notificationId } });
  }

  async deleteExpired() {
    return Notifications.destroy({
      where: { expires_at: { [Op.lt]: new Date() } },
      force: true,
    });
  }

  async deleteOldReadNotifications(daysOld = 90) {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysOld);

    return Notifications.destroy({
      where: {
        is_read: true,
        read_at: { [Op.lt]: cutoffDate },
      },
      force: true,
    });
  }
}

module.exports = new NotificationRepository();
module.exports.publicFields = publicFields;
module.exports.visibleExpiryClause = visibleExpiryClause;
