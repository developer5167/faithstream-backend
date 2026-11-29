const { createClient } = require('redis');
require('./env');

const redisUrl = require('./redisUrl')();

// Initialize Redis client
const redisClient = createClient({
  url: redisUrl,
});

redisClient.on('error', (err) => {
  console.error('[Redis] Client Error:', err.message);
});

redisClient.on('connect', () => {
  // Mask password for safety
  const safeUrl = redisUrl ? redisUrl.replace(/:[^:@]+@/, ':****@') : 'undefined';
  console.log('[Redis] Connected successfully to:', safeUrl);
});

// Connect immediately
(async () => {
  try {
    await redisClient.connect();
  } catch (err) {
    console.error('[Redis] Initial connection error:', err.message);
  }
})();

module.exports = redisClient;
