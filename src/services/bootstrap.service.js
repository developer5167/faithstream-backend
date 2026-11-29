const homeService = require('./home.service');
const appConfigService = require('./appConfig.service');
const userRepo = require('../repositories/user.repo');
const subscriptionRepo = require('../repositories/subscription.repo');
const { AppError } = require('../utils/errors');

/**
 * Everything the app needs on start-up in one call: version configs, the
 * home feed, and (when signed in) the profile and current subscription.
 */
exports.getBootstrap = async (userId) => {
  const appConfig = await appConfigService.getMany(['android_latest_version', 'ios_latest_version']);

  if (!userId) {
    return { user: null, homeFeed: await homeService.getHomeFeed(null), ads: [], appConfig };
  }

  const [user, subscription, homeFeed] = await Promise.all([
    userRepo.findAppProfile(userId),
    subscriptionRepo.findCurrentPeriod(userId),
    homeService.getHomeFeed(userId),
  ]);
  if (!user) throw new AppError('User not found', 404);

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      bio: user.bio,
      profile_pic_url: user.profile_pic_url,
      artist_status: user.artist_status,
      role: user.role,
      is_admin: user.is_admin,
      copyright_strikes: user.copyright_strikes || 0,
      subscription,
      created_at: user.created_at,
    },
    homeFeed,
    ads: [], // not wired in the app yet
    appConfig,
  };
};
