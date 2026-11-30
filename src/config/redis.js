const { createClient } = require('redis');
require('./env');

const redisUrl = require('./redisUrl')();
const logger = require('./logger');

// Initialize Redis client
const redisClient = createClient({
  url: redisUrl,
});

redisClient.on('error', (err) => {
  logger.error('[Redis] Client Error', { err: err });
});

redisClient.on('connect', () => {
  // Mask password for safety
  const safeUrl = redisUrl ? redisUrl.replace(/:[^:@]+@/, ':****@') : 'undefined';
  logger.info('[Redis] Connected', { url: safeUrl });
});

// Connect immediately
(async () => {
  try {
    await redisClient.connect();
  } catch (err) {
    logger.error('[Redis] Initial connection error', { err: err });
  }
})();

module.exports = redisClient;
