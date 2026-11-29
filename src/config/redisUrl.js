require('./env');

/** REDIS_URL, with TLS forced for Upstash (it only accepts TLS). */
module.exports = function redisUrl() {
  const url = process.env.REDIS_URL;
  if (url && url.includes('upstash.io') && url.startsWith('redis://')) {
    return url.replace('redis://', 'rediss://');
  }
  return url;
};
