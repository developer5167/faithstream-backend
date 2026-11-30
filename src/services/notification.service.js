const admin = require('firebase-admin');
const path = require('path');
const fcmTokenRepo = require('../repositories/fcm-token.repo');
const notificationRepo = require('../repositories/notification.repo');
const logger = require('../config/logger');

let isInitialized = false;

// Initialize Firebase Admin (lazy load when needed, but safely configured)
function _ensureInitialized() {
  if (isInitialized) return true;
  
  if (admin.apps.length > 0) {
    isInitialized = true;
    return true;
  }

  const serviceAccountPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  if (!serviceAccountPath) {
    logger.warn('[Notification] FIREBASE_SERVICE_ACCOUNT_PATH not set in .env. Push notifications disabled.');
    return false;
  }

  try {
    // The .env path is already absolute: /Users/kcs/Documents/MPP/faithstream-backend/service-account.json
    let absolutePath = serviceAccountPath.trim();
    if (!absolutePath.startsWith('/')) {
      absolutePath = path.resolve(__dirname, '../../', absolutePath);
    }
    
    logger.info(`[Notification] Loading Firebase service account from: ${absolutePath}`);
    
    const serviceAccount = require(absolutePath);
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
      projectId: serviceAccount.project_id
    });
    logger.info('[Notification] Firebase Admin SDK initialized', { project: serviceAccount.project_id });
    isInitialized = true;
    return true;
  } catch (error) {
    logger.error('[Notification] Failed to initialize Firebase Admin SDK', { err: error });
    return false;
  }
}

/**
 * Send a push notification to a specific user.
 */
exports.sendToUser = async (userId, title, body, data = {}) => {
  if (!_ensureInitialized()) return;

  try {
    const token = await fcmTokenRepo.getToken(userId);
    if (!token) {
      logger.info(`[Notification] No FCM token found for user: ${userId}`);
      return;
    }

    const message = {
      token,
      notification: {
        title,
        body,
      },
      data: {
        ...data,
        click_action: 'FLUTTER_NOTIFICATION_CLICK', 
      }
    };

    const response = await admin.messaging().send(message);
    logger.info(`[Notification] Sent to user ${userId}`, { messageId: response });

    // Persist to database for history
    await notificationRepo.create({
      user_id: userId,
      title,
      body,
      notification_data: data
    });

    return response;
  } catch (error) {
    logger.error(`[Notification] Error sending to user ${userId}`, { err: error });
    
    // If token is invalid/unregistered, delete it from our DB
    if (error.code === 'messaging/invalid-registration-token' || 
        error.code === 'messaging/registration-token-not-registered') {
      logger.info(`[Notification] Token invalid for user ${userId}, deleting from DB.`);
      await fcmTokenRepo.deleteToken(userId);
    }
  }
};

/**
 * Send push notifications to multiple users.
 */
exports.sendToUsers = async (userIds, title, body, data = {}) => {
  if (!_ensureInitialized()) return;
  if (!userIds || userIds.length === 0) return;

  try {
    const tokens = await fcmTokenRepo.getTokens(userIds);
    if (tokens.length === 0) {
      logger.info(`[Notification] No FCM tokens found for the specified users.`);
      return;
    }

    const message = {
      tokens,
      notification: {
        title,
        body,
      },
      data: {
        ...data,
        click_action: 'FLUTTER_NOTIFICATION_CLICK',
      }
    };

    const response = await admin.messaging().sendEachForMulticast(message);
    logger.info(`[Notification] Multicast sent. Success: ${response.successCount}, Failure: ${response.failureCount}`);
    
    // Persist to database for history (only for successful ones or all? Usually all intended recipients)
    // We persist for all intended recipients so they see it in their inbox even if FCM failed temporarily
    const persistencePromises = userIds.map(uid => 
      notificationRepo.create({
        user_id: uid,
        title,
        body,
        notification_data: data
      })
    );
    await Promise.all(persistencePromises);

    // Cleanup invalid tokens if any
    if (response.failureCount > 0) {
      response.responses.forEach((resp, idx) => {
        if (!resp.success) {
          const error = resp.error;
          if (error.code === 'messaging/invalid-registration-token' || 
              error.code === 'messaging/registration-token-not-registered') {
            const invalidToken = tokens[idx];
            logger.info('[Notification] A device token is no longer valid');
            // Note: In a real app we'd map back token -> user_id for cleanup
          }
        }
      });
    }

    return response;
  } catch (error) {
    logger.error(`[Notification] Error in multicast send`, { err: error });
  }
};

/**
 * Send a push notification to a topic (useful for broadcasts)
 */
exports.sendToTopic = async (topic, title, body, data = {}) => {
  if (!_ensureInitialized()) return;

  try {
    const message = {
      topic,
      notification: {
        title,
        body,
      },
      data: {
        ...data,
        click_action: 'FLUTTER_NOTIFICATION_CLICK', 
      }
    };

    const response = await admin.messaging().send(message);
    logger.info(`[Notification] Sent to topic ${topic}`, { messageId: response });
    return response;
  } catch (error) {
    logger.error(`[Notification] Error sending to topic ${topic}`, { err: error });
  }
};

// ── In-app notification inbox + device tokens ───────────────────────────────
exports.registerDeviceToken = (userId, token) => require('../repositories/fcm-token.repo').upsertToken(userId, token);
exports.listForUser = (userId, opts) => require('../repositories/notification.repo').findByUser(userId, opts);
exports.markAsRead = (id, userId) => require('../repositories/notification.repo').markAsRead(id, userId);
exports.markAllAsRead = (userId) => require('../repositories/notification.repo').markAllAsRead(userId);
