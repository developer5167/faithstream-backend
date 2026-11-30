const requestContext = require('../config/requestContext');
const jwtUtil = require('../utils/jwt.util');
const redisClient = require('../config/redis');

/**
 * Optional authentication middleware.
 * Sets req.user for a valid, unrevoked access token; otherwise the request
 * continues anonymously (req.user = null).
 */
module.exports = async (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1] || req.cookies?.token;
  if (!token) return next();

  try {
    const decoded = jwtUtil.verifyAccess(token);
    const revoked =
      (await redisClient.get(`bl_token:${token}`)) ||
      (await redisClient.get(`bl_session:${decoded.sessionId}`));
    req.user = revoked ? null : decoded;
    if (req.user) requestContext.setUser(req.user.id);
  } catch {
    req.user = null;
  }
  next();
};
