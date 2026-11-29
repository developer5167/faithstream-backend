const subService = require('../services/subscription.service');
const notificationService = require('../services/notification.service');
const logger = require('../config/logger');

/** Expire overdue subscriptions and tell each user. Safe to re-run. */
module.exports = async function runSubscriptionExpiry() {
  const expired = await subService.expireSubscriptions();
  logger.info(`[SubscriptionExpiry] ${expired.length} subscription(s) expired`);

  // A failed notification must not fail (and re-run) the sweep.
  await Promise.allSettled(expired.map((sub) =>
    notificationService.sendToUser(
      sub.user_id,
      '⚠️ Subscription Expired',
      'Your FaithStream Premium subscription has expired. Renew now to keep enjoying ad-free listening.',
      { type: 'subscription_expired' }
    ).catch((err) => logger.warn('[SubscriptionExpiry] Notification failed', { userId: sub.user_id, error: err.message }))
  ));
  return { expired: expired.length };
};
