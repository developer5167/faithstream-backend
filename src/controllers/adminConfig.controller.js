const appConfigService = require('../services/appConfig.service');
const { statusOf } = require('../utils/errors');
const logger = require('../config/logger');

/**
 * Get all app configurations for admin review
 */
exports.getAllAppConfigs = async (req, res) => {
    try {
        const configs = await appConfigService.getAll();
        res.json({ success: true, configs });
    } catch (error) {
        logger.error('[AdminConfigController] Error fetching configs', { err: error });
        res.status(statusOf(error, 500)).json({ success: false, message: 'Server error fetching app configurations' });
    }
};

/**
 * Update app configuration and optionally notify users
 */
exports.updateAppConfig = async (req, res) => {
    try {
        const { key, value } = req.body;

        if (!key || !value) {
            return res.status(400).json({ success: false, message: 'key and value are required' });
        }

        const updated = await appConfigService.update(key, value);

        res.json({ 
            success: true, 
            message: 'App configuration updated successfully',
            config: updated
        });

    } catch (error) {
        logger.error('[AdminConfigController] Error updating config', { err: error });
        res.status(statusOf(error, 500)).json({ success: false, message: 'Server error updating app configuration' });
    }
};
