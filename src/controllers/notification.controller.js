const notificationService = require('../services/notification.service');
const { statusOf } = require('../utils/errors');
const logger = require('../config/logger');

exports.registerToken = async (req, res) => {
  try {
    const { fcm_token } = req.body;
    const userId = req.user.id;

    if (!fcm_token) {
      return res.status(400).json({ success: false, message: 'fcm_token is required' });
    }

    await notificationService.registerDeviceToken(userId, fcm_token);
    res.json({ success: true, message: 'FCM token registered successfully' });
  } catch (error) {
    logger.error('[Notification Controller] Error registering token', { err: error });
    res.status(statusOf(error, 500)).json({ success: false, message: 'Server error registering token' });
  }
};

exports.sendTestNotification = async (req, res) => {
  try {
    const userId = req.user.id;
    
    await notificationService.sendToUser(
      userId,
      '🧪 Test Notification',
      'This is a test push notification from FaithStream!',
      { type: 'test_notification' }
    );
    
    res.json({ success: true, message: 'Test notification sent successfully' });
  } catch (error) {
    logger.error('[Notification Controller] Error sending test notification', { err: error });
    res.status(statusOf(error, 500)).json({ success: false, message: 'Server error sending test notification' });
  }
};

exports.getNotifications = async (req, res) => {
  try {
    const userId = req.user.id;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 20;

    const result = await notificationService.listForUser(userId, { page, limit });
    res.json({ success: true, ...result });
  } catch (error) {
    logger.error('[Notification Controller] Error fetching notifications', { err: error });
    res.status(statusOf(error, 500)).json({ success: false, message: 'Server error fetching notifications' });
  }
};

exports.markAsRead = async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const notification = await notificationService.markAsRead(id, userId);
    if (!notification) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }

    res.json({ success: true, notification });
  } catch (error) {
    logger.error('[Notification Controller] Error marking notification as read', { err: error });
    res.status(statusOf(error, 500)).json({ success: false, message: 'Server error marking notification as read' });
  }
};

exports.markAllAsRead = async (req, res) => {
  try {
    const userId = req.user.id;
    await notificationService.markAllAsRead(userId);
    res.json({ success: true, message: 'All notifications marked as read' });
  } catch (error) {
    logger.error('[Notification Controller] Error marking all notifications as read', { err: error });
    res.status(statusOf(error, 500)).json({ success: false, message: 'Server error marking all notifications as read' });
  }
};
