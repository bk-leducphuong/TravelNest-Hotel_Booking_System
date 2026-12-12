const { LedgerAccounts, LedgerEntries, HotelUsers } = require('@platform/database');
const logger = require('@platform/logging');

class LedgerRepository {
  async lockHotelBalance(hotelId, currency, options) {
    const account = await this.findOrCreateAccount(
      {
        accountType: 'hotel_owner_payable',
        ownerType: 'hotel',
        ownerId: hotelId,
        currency,
        name: `Hotel payable ${currency}`,
      },
      options
    );
    return LedgerAccounts.findByPk(account.id, {
      ...options,
      lock: options.transaction.LOCK.UPDATE,
    });
  }

  async findWithAccounts(entryGroupKey, options = {}) {
    return LedgerEntries.findAll({
      where: { entry_group_key: entryGroupKey },
      include: [{ model: LedgerAccounts, as: 'ledger_account' }],
      ...options,
    });
  }

  async getRefundPostingTotals(transactionId, options = {}) {
    const sequelize = require('@platform/database/connection');
    const rows = await sequelize.query(
      `SELECT
      COALESCE(SUM(CASE WHEN a.account_type = 'platform_revenue' AND e.direction = 'debit' THEN e.amount ELSE 0 END), 0) AS fee,
      COALESCE(SUM(CASE WHEN a.account_type = 'platform_cash' AND e.direction = 'credit' THEN e.amount ELSE 0 END), 0) AS gross
      FROM ledger_entries e JOIN ledger_accounts a ON a.id = e.ledger_account_id JOIN refunds r ON r.id = e.refund_id
      WHERE e.transaction_id = :transactionId AND e.event_type = 'refund_succeeded' AND r.status = 'succeeded'`,
      { replacements: { transactionId }, type: sequelize.QueryTypes.SELECT, ...options }
    );
    return rows[0];
  }

  async availableHotelBalance(hotelId, currency, options = {}) {
    const sequelize = require('@platform/database/connection');
    const [row] = await sequelize.query(
      `SELECT
      (SELECT COALESCE(SUM(CASE WHEN e.direction = 'credit' THEN e.amount ELSE -e.amount END),0)
       FROM ledger_entries e JOIN ledger_accounts a ON a.id=e.ledger_account_id
       WHERE a.owner_id=:hotelId AND a.account_type='hotel_owner_payable' AND a.currency=:currency)
      - (SELECT COALESCE(SUM(CASE WHEN r.workflow_state='manual_review' THEN t.amount ELSE r.amount END),0) FROM refunds r JOIN transactions t ON t.id=r.transaction_id WHERE r.hotel_id=:hotelId AND r.currency=:currency AND r.status IN ('pending','processing'))
      - (SELECT COALESCE(SUM(GREATEST(0,
          COALESCE(CAST(JSON_UNQUOTE(JSON_EXTRACT(b.cancellation_decision, '$.approvedRefundAmount')) AS DECIMAL(10,2)),0)
          + COALESCE(CAST(JSON_UNQUOTE(JSON_EXTRACT(b.cancellation_decision, '$.quote.amountAlreadyCommitted')) AS DECIMAL(10,2)),0)
          - (SELECT COALESCE(SUM(cr.amount),0) FROM refunds cr WHERE cr.booking_id=b.id AND cr.status IN ('pending','processing','succeeded')))),0)
         FROM bookings b WHERE b.hotel_id=:hotelId AND b.currency=:currency
         AND JSON_UNQUOTE(JSON_EXTRACT(b.cancellation_decision, '$.outcome'))='refund_required') AS available`,
      { replacements: { hotelId, currency }, type: sequelize.QueryTypes.SELECT, ...options }
    );
    return Number(row.available);
  }

  buildAccountKey({ accountType, ownerType, ownerId, currency }) {
    return [accountType, ownerType, ownerId || 'platform', currency.toUpperCase()].join(':');
  }

  async findOrCreateAccount(accountData, options = {}) {
    try {
      const currency = (accountData.currency || 'USD').toUpperCase();
      const accountKey =
        accountData.accountKey ||
        accountData.account_key ||
        this.buildAccountKey({
          accountType: accountData.accountType || accountData.account_type,
          ownerType: accountData.ownerType || accountData.owner_type,
          ownerId: accountData.ownerId || accountData.owner_id,
          currency,
        });

      const [account] = await LedgerAccounts.findOrCreate({
        where: { account_key: accountKey },
        defaults: {
          account_key: accountKey,
          account_type: accountData.accountType || accountData.account_type,
          owner_type: accountData.ownerType || accountData.owner_type,
          owner_id: accountData.ownerId || accountData.owner_id || null,
          currency,
          name: accountData.name,
          metadata: accountData.metadata || null,
        },
        ...options,
      });

      return account;
    } catch (error) {
      logger.error('Error finding or creating ledger account:', error);
      throw error;
    }
  }

  async createEntries(entries, options = {}) {
    try {
      return await LedgerEntries.bulkCreate(entries, options);
    } catch (error) {
      logger.error('Error creating ledger entries:', error);
      throw error;
    }
  }

  async findByEntryGroupKey(entryGroupKey, options = {}) {
    try {
      return await LedgerEntries.findAll({
        where: { entry_group_key: entryGroupKey },
        include: options.include || [],
        order: [['created_at', 'ASC']],
        ...options,
      });
    } catch (error) {
      logger.error('Error finding ledger entries by group key:', error);
      throw error;
    }
  }

  async findPrimaryOwnerByHotelId(hotelId, options = {}) {
    try {
      const primaryOwner = await HotelUsers.findOne({
        where: {
          hotel_id: hotelId,
          is_primary_owner: true,
        },
        attributes: ['user_id'],
        ...options,
      });

      if (primaryOwner) {
        return primaryOwner.user_id;
      }

      const fallbackUser = await HotelUsers.findOne({
        where: { hotel_id: hotelId },
        attributes: ['user_id'],
        order: [['created_at', 'ASC']],
        ...options,
      });

      return fallbackUser?.user_id || null;
    } catch (error) {
      logger.error('Error finding primary hotel owner for ledger:', error);
      throw error;
    }
  }

  async findEntries(filters = {}, options = {}) {
    try {
      const where = {};
      if (filters.bookingId) where.booking_id = filters.bookingId;
      if (filters.transactionId) where.transaction_id = filters.transactionId;
      if (filters.paymentId) where.payment_id = filters.paymentId;
      if (filters.refundId) where.refund_id = filters.refundId;
      if (filters.payoutId) where.payout_id = filters.payoutId;
      if (filters.hotelId) where.hotel_id = filters.hotelId;
      if (filters.buyerId) where.buyer_id = filters.buyerId;
      if (filters.ownerId) where.owner_id = filters.ownerId;
      if (filters.eventType) where.event_type = filters.eventType;

      return await LedgerEntries.findAndCountAll({
        where,
        include: options.include || [{ model: LedgerAccounts, as: 'ledger_account' }],
        limit: options.limit || undefined,
        offset: options.offset || undefined,
        order: options.order || [['posted_at', 'DESC']],
        ...options,
      });
    } catch (error) {
      logger.error('Error finding ledger entries:', error);
      throw error;
    }
  }
}

module.exports = new LedgerRepository();
