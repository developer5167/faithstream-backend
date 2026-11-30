const userRepo = require('../repositories/user.repo');
const subscriptionRepo = require('../repositories/subscription.repo');
const { withTransaction } = require('../repositories/tx');
const { AppError } = require('../utils/errors');
const logger = require('../config/logger');

class UserService {
  async getUserProfile(userId) {
    const user = await userRepo.findById(userId);
    if (!user) {
      throw new AppError('User not found');
    }

    // Remove sensitive data
    delete user.password_hash;
    
    return user;
  }

  async updateUserProfile(userId, updates) {
    const { name, phone, bio, profile_pic_url } = updates;

    const user = await userRepo.updateProfile(userId, {
      name,
      phone,
      bio,
      profile_pic_url
    });

    if (!user) {
      throw new AppError('Failed to update profile');
    }

    // Remove sensitive data
    delete user.password_hash;

    return user;
  }

  async deleteUserAccount(userId) {
    // Anonymize the user's personal data (GDPR + App Store compliant soft delete).
    // We do NOT hard-delete to preserve uploads, streams, and relational integrity.
    const crypto = require('crypto');

    // SAFEGUARD: Prevent Artists from Deleting Automatically
    const user = await userRepo.findById(userId);
    if (!user) throw new AppError('User not found');
    if (user.artist_status === 'APPROVED') {
      throw new AppError('Artists cannot delete accounts automatically. Please contact support to settle your pending royalties and manage your catalog.', 403);
    }

    const anonymizedSuffix = crypto.randomBytes(4).toString('hex');
    await withTransaction(async (client) => {
      await userRepo.anonymize(client, userId, {
        name: `Deleted User ${anonymizedSuffix}`,
        email: `deleted_${anonymizedSuffix}@faithstream.deleted`,
      });
      await subscriptionRepo.cancelActive(client, userId);
    });

    try {
      await require('./session.service').revokeAllSessions(userId);
    } catch (redisError) {
      logger.error('Failed to invalidate sessions in Redis during account deletion', { err: redisError });
    }
  }
}

module.exports = new UserService();
