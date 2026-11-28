const cron = require('node-cron');
const adRepo = require('../repositories/ad.repo');
const s3Util = require('../utils/s3.util');
const { runOncePerSlot } = require('../utils/cronLock');


// Run every hour
const startAdCleanupJob = () => {
  cron.schedule('0 * * * *', runOncePerSlot('ad-cleanup', async () => {
    console.log('[Ad Cleanup Job] Checking for expired ads...');
    try {
      const expiredAds = await adRepo.getExpiredWithS3Keys();
      
      for (const ad of expiredAds) {
        if (ad.s3_key) {
          console.log(`[Ad Cleanup Job] Deleting ${ad.s3_key} from S3...`);
          try {
              await s3Util.deleteMediaKey(ad.s3_key);
          } catch(e) {
              console.error(`[Ad Cleanup Job] Failed to delete S3 object ${ad.s3_key}`, e);
          }
        }
        
        console.log(`[Ad Cleanup Job] Deleting advertisement ${ad.id} from DB...`);
        await adRepo.deleteAd(ad.id);
      }
    } catch (error) {
      console.error('[Ad Cleanup Job] Error running ad cleanup job:', error);
    }
  }));
};

module.exports = { startAdCleanupJob };
