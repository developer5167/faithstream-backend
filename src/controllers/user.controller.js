const userService = require('../services/user.service');
const { publicMessage, statusOf } = require('../utils/errors');
const logger = require('../config/logger');

class UserController {
  async getProfile(req, res) {
    try {
      const userId = req.user.id;
      const user = await userService.getUserProfile(userId);
      
      res.json({
        success: true,
        user,
        message: 'Profile retrieved successfully'
      });
    } catch (error) {
      logger.error('Error getting profile', { err: error });
      res.status(statusOf(error, 500)).json({
        success: false,
        message: 'Failed to get profile',
        error: publicMessage(error)
      });
    }
  }

  async updateProfile(req, res) {
    try {
      const userId = req.user.id;
      const { name, phone, bio, profile_pic_url } = req.body;

      const user = await userService.updateUserProfile(userId, {
        name,
        phone,
        bio,
        profile_pic_url
      });

      res.json({
        success: true,
        user,
        message: 'Profile updated successfully'
      });
    } catch (error) {
      logger.error('Error updating profile', { err: error });
      res.status(statusOf(error, 500)).json({
        success: false,
        message: 'Failed to update profile',
        error: publicMessage(error)
      });
    }
  }

  async deleteAccount(req, res) {
    try {
      const userId = req.user.id;
      await userService.deleteUserAccount(userId);
      res.json({
        success: true,
        message: 'Account deleted successfully. We are sorry to see you go.',
      });
    } catch (error) {
      logger.error('Error deleting account', { err: error });
      res.status(statusOf(error, 500)).json({
        success: false,
        message: 'Failed to delete account',
        error: publicMessage(error),
      });
    }
  }
}

module.exports = new UserController();
