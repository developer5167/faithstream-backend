const appConfigRepo = require('../repositories/appConfig.repo');
const notificationService = require('./notification.service');
const { topic } = require('../config/appEnv');

exports.getAll = () => appConfigRepo.getAllConfigs();
exports.getMany = (keys) => appConfigRepo.getConfigs(keys);

/**
 * Update a config value. Raising latest_version's version_code pushes an
 * "update available" notification to that platform's topic.
 */
exports.update = async (key, value) => {
  const current = await appConfigRepo.getConfig(key);
  const updated = await appConfigRepo.updateConfig(key, value);

  if (key.includes('latest_version') && (value.version_code || 0) > (current?.version_code || 0)) {
    const platform = key.startsWith('android') ? 'android' : 'ios';
    await notificationService.sendToTopic(
      topic(`${platform}_app_update`),
      '🚀 App Update Available!',
      value.update_message ||
        `New version ${value.version_name} is now available on the ${platform === 'android' ? 'Play Store' : 'App Store'}. Update now for the best experience!`,
      { type: 'app_update', version_name: value.version_name, is_mandatory: String(value.is_mandatory) }
    );
  }
  return updated;
};
