const redisClient = require('../config/redis');
const adRepo = require('../repositories/ad.repo');
const { AppError } = require('../utils/errors');

exports.createAd = async (userId, data) => {
  const newAd = await adRepo.create({
    ...data,
    advertiser_id: userId,
    status: 'PENDING',
    daily_budget_limit: data.daily_budget_limit || 500
  });
  return newAd;
};

exports.getMyAds = async (userId) => {
  return await adRepo.findForUser(userId);
};

exports.getAdDetails = async (adId, userId) => {
  // Returns ad metadata along with analytics
  const details = await adRepo.findByIdAndUser(adId, userId);
  if (!details) throw new AppError('Ad not found');
  
  const analytics = await adRepo.getAdAnalyticsByDate(adId);
  return { ...details, analytics };
};

exports.updateAdState = async (adId, userId, newState) => {
  if (!['PAUSED', 'APPROVED'].includes(newState)) {
    throw new AppError('Invalid state transition');
  }
  const ad = await adRepo.findByIdAndUser(adId, userId);
  if (!ad) throw new AppError('Ad not found');
  
  if (newState === 'APPROVED' && ad.status === 'REJECTED') {
      throw new AppError('Cannot resume a rejected ad');
  }

  return await adRepo.updateStatus(adId, newState);
};

exports.deleteAdByUser = async (adId, userId) => {
  const ad = await adRepo.findByIdAndUser(adId, userId);
  if (!ad) throw new AppError('Ad not found');
  return await adRepo.updateStatus(adId, 'DELETED');
};

exports.getDashboardStats = async (userId) => {
  return await adRepo.getAdvertiserDashboard(userId);
}

exports.getNextAd = async (adType) => { 
  return await adRepo.getNextAd(adType);
};

// One billable event per user per ad per window: replays of /ads/track
// can't drain an advertiser's wallet.
const REPEAT_WINDOW_SECONDS = { VIEW: 30 * 60, CLICK: 24 * 3600 };

exports.trackAdEvent = async (adId, userId, eventType) => {
  const first = await redisClient.set(`ad_event:${eventType}:${adId}:${userId}`, '1', {
    NX: true, EX: REPEAT_WINDOW_SECONDS[eventType],
  });
  if (!first) return { counted: false, charged: 0 };
  return adRepo.trackEvent(adId, userId, eventType);
};

exports.reviewAd = async (adId, status) => {
  if (!['APPROVED', 'REJECTED'].includes(status)) {
    throw new AppError('Invalid status');
  }
  return await adRepo.updateStatus(adId, status);
};

exports.getPendingAds = async () => {
  return await adRepo.getPending();
};
