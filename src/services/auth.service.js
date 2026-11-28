const userRepo = require('../repositories/user.repo');
const subscriptionRepo = require('../repositories/subscription.repo');
const bcrypt = require('../utils/password.util');
const jwt = require('../utils/jwt.util');
const redisClient = require('../config/redis');
const otpService = require('./otp.service');
const { AppError } = require('../utils/errors');

// ==========================================
// REGISTRATION FLOW
// ==========================================

exports.sendRegistrationOtp = async (email) => {
  const existingUser = await userRepo.findByEmail(email);
  if (existingUser) throw new AppError('An account with this email already exists.');

  await otpService.generateAndSendGenericOTP(
    email,
    'register',
    'Verify Your FaithStream Account',
    'Thank you for signing up for FaithStream. Please use the following code to verify your email address.'
  );
};

exports.verifyRegistrationOtp = async (email, otpCode) => {
  await otpService.verifyGenericOTP(email, otpCode, 'register');
  // Return a short-lived token to prove they verified the email
  return jwt.signPurposeToken({ email }, 'registration_verification', '15m');
};

exports.register = async ({ name, email, password, verified_email_token }) => {
  // 1. Verify the token to ensure the email was actually verified
  try {
    const decoded = jwt.verify(verified_email_token);
    if (decoded.purpose !== 'registration_verification' || decoded.email !== email) {
      throw new AppError('Invalid or mismatched email verification token');
    }
  } catch (err) {
    throw new AppError('Email verification expired or invalid. Please verify again.');
  }

  const hash = await bcrypt.hash(password);
  const user = await userRepo.createUser(name, email, hash);
  
  const sessionId = jwt.generateSessionId();
  const token = jwt.sign(user, sessionId);
  const refreshToken = jwt.signRefresh(user, sessionId);
  
  await manageActiveSessions(user.id, sessionId);

  return {
    token,
    refreshToken,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      artist_status: user.artist_status || null,
      is_admin: user.is_admin || false,
      copyright_strikes: user.copyright_strikes || 0,
      created_at: user.created_at || null,
    },
  };
};

exports.login = async ({ email, password }) => {
  const user = await userRepo.findByEmail(email);
  if (!user) throw new AppError('Invalid credentials');
  if (user.is_blocked) throw new AppError('Account blocked due to severe policy violations.');

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) throw new AppError('Invalid credentials');

  const sessionId = jwt.generateSessionId();
  const token = jwt.sign(user, sessionId);
  const refreshToken = jwt.signRefresh(user, sessionId);
  
  await manageActiveSessions(user.id, sessionId);

  return {
    token,
    refreshToken,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      artist_status: user.artist_status,
      is_admin: user.is_admin,
      copyright_strikes: user.copyright_strikes || 0,
      created_at: user.created_at,
    },
  };
};

// ==========================================
// PASSWORD RESET FLOW
// ==========================================

exports.sendPasswordResetOtp = async (email) => {
  const existingUser = await userRepo.findByEmail(email);
  if (!existingUser) {
    // Silently succeed to prevent email enumeration, or throw error if preferred.
    // For a consumer app, UX often prefers an explicit error "No account found", 
    // but security prefers silence. We will throw for better UX.
    throw new AppError('No account found with that email address.');
  }

  await otpService.generateAndSendGenericOTP(
    email,
    'reset_password',
    'FaithStream Password Reset',
    'We received a request to reset the password for your FaithStream account.'
  );
};

exports.verifyPasswordResetOtp = async (email, otpCode) => {
  await otpService.verifyGenericOTP(email, otpCode, 'reset_password');
  // Return a short-lived reset token
  return jwt.signPurposeToken({ email }, 'password_reset', '15m');
};

exports.resetPassword = async (resetToken, newPassword) => {
  let decoded;
  try {
    decoded = jwt.verify(resetToken);
    if (decoded.purpose !== 'password_reset' || !decoded.email) {
      throw new AppError();
    }
  } catch (err) {
    throw new AppError('Reset token is invalid or expired. Please request a new one.');
  }

  const user = await userRepo.findByEmail(decoded.email);
  if (!user) throw new AppError('User not found.');

  const hash = await bcrypt.hash(newPassword);
  // We need an update password method in userRepo (will verify or add next)
  await userRepo.updatePassword(user.id, hash);

  // Clean up any remaining OTP keys for this email (defensive, belt-and-suspenders)
  await redisClient.del(`otp:reset_password:${decoded.email}`);
  await redisClient.del(`otp_attempts:reset_password:${decoded.email}`);

  // SECURE: Invalidate ALL active sessions for this user because password changed!
  // This physically logs out any stolen devices
  const sessionKey = `user_sessions:${user.id}`;
  const allSessions = await redisClient.zRange(sessionKey, 0, -1);
  for (const sessId of allSessions) {
    await redisClient.set(`bl_session:${sessId}`, '1', { EX: 2592000 });
  }
  await redisClient.del(sessionKey);

  return true;
};

/**
 * Ensures a user never exceeds 3 concurrent active sessions
 */
async function manageActiveSessions(userId, newSessionId) {
  const sessionKey = `user_sessions:${userId}`;
  
  // Add new session to sorted set with timestamp as score
  await redisClient.zAdd(sessionKey, {
    score: Date.now(),
    value: newSessionId
  });

  const sessionCount = await redisClient.zCard(sessionKey);
  
  // If user has more than 3 active sessions, revoke the oldest one
  if (sessionCount > 3) {
    // Get the oldest session (index 0)
    const oldSessions = await redisClient.zRange(sessionKey, 0, 0);
    if (oldSessions.length > 0) {
      const oldestSession = oldSessions[0];
      await redisClient.zRem(sessionKey, oldestSession);
      // Revoke it globally across all Auth Middlewares (TTL 30 days)
      await redisClient.set(`bl_session:${oldestSession}`, '1', { EX: 2592000 });
    }
  }
}

exports.refresh = async (refreshToken) => {
  try {
    const decoded = jwt.verify(refreshToken);
    if (decoded.tokenType !== 'refresh') {
      throw new AppError('Invalid token type');
    }

    // Check if entire session was revoked (e.g. exceeded device limits or logged out)
    const isRevoked = await redisClient.get(`bl_session:${decoded.sessionId}`);
    if (isRevoked) {
      throw new AppError('Session has been revoked');
    }

    // Fetch user details for the new access token
    const user = await userRepo.findById(decoded.id);
    if (!user || user.is_blocked) {
      throw new AppError('User inactive or blocked');
    }

    // Issue brand new short-lived access token, but KEEP the same sessionId!
    const newToken = jwt.sign(user, decoded.sessionId);
    
    // We optionally issue a new refresh token to implement Sliding Security Windows
    const newRefreshToken = jwt.signRefresh(user, decoded.sessionId);
    
    // Update score in Redis to keep this session alive
    const sessionKey = `user_sessions:${user.id}`;
    await redisClient.zAdd(sessionKey, {
      score: Date.now(),
      value: decoded.sessionId
    });

    return { token: newToken, refreshToken: newRefreshToken };
  } catch (err) {
    throw new AppError('Invalid or expired refresh token');
  }
};

exports.me = async (userId) => {
  const user = await userRepo.findById(userId);
  if (!user) throw new AppError('User not found');

  const subscriptionActive = await subscriptionRepo.hasActiveSubscription(userId);

  // Determine role based on user attributes
  let role = 'user';
  if (user.is_admin) {
    role = 'admin';
  } else if (user.artist_status === 'APPROVED') {
    role = 'artist';
  }

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      artist_status: user.artist_status,
      is_admin: user.is_admin,
      copyright_strikes: user.copyright_strikes || 0,
      created_at: user.created_at,
    },
    role,
    subscription_active: subscriptionActive,
  };
};

exports.logout = async (userId, token) => {
  try {
    const decoded = jwt.verify(token);
    
    // Add specific access token to blocklist (1 hour TTL)
    await redisClient.set(`bl_token:${token}`, '1', { EX: 3600 });
    
    if (decoded.sessionId) {
      // Add the entire session to blocklist to immediately kill the refresh token (30 day TTL)
      await redisClient.set(`bl_session:${decoded.sessionId}`, '1', { EX: 2592000 });
      // Remove it from their active sessions count
      await redisClient.zRem(`user_sessions:${userId}`, decoded.sessionId);
    }
  } catch (err) {
    // If token is already expired, we still try parsing to kill the session if possible
    const payload = jwt.decode(token);
    if (payload && payload.sessionId) {
       await redisClient.set(`bl_session:${payload.sessionId}`, '1', { EX: 2592000 });
       await redisClient.zRem(`user_sessions:${userId}`, payload.sessionId);
    }
  }
};
