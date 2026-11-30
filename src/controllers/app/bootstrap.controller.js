const bootstrapService = require('../../services/bootstrap.service');
const { statusOf, publicMessage } = require('../../utils/errors');
const logger = require('../../config/logger');

exports.bootstrap = async (req, res) => {
  try {
    const data = await bootstrapService.getBootstrap(req.user?.id); // user is optional
    res.json({ success: true, data });
  } catch (error) {
    logger.error('Bootstrap Error', { err: error });
    res.status(statusOf(error, 500)).json({
      success: false,
      message: publicMessage(error, 'Failed to bootstrap application state'),
    });
  }
};
