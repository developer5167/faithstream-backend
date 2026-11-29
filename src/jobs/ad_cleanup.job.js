const adRepo = require('../repositories/ad.repo');
const s3Util = require('../utils/s3.util');
const logger = require('../config/logger');

/** Delete expired ads and their media. Safe to re-run. */
module.exports = async function runAdCleanup() {
  const expiredAds = await adRepo.getExpiredWithS3Keys();
  for (const ad of expiredAds) {
    if (ad.s3_key) {
      try {
        await s3Util.deleteMediaKey(ad.s3_key);
      } catch (err) {
        // Orphaned media is cheaper than keeping an expired ad live.
        logger.warn('[AdCleanup] Could not delete ad media', { adId: ad.id, key: ad.s3_key, error: err.message });
      }
    }
    await adRepo.deleteAd(ad.id);
  }
  if (expiredAds.length) logger.info(`[AdCleanup] Removed ${expiredAds.length} expired ad(s)`);
  return { removed: expiredAds.length };
};
