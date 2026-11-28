const userRepo = require('../repositories/user.repo');
const subscriptionRepo = require('../repositories/subscription.repo');
const bcrypt = require('../utils/password.util');
const jwt = require('../utils/jwt.util');
const redisClient = require('../config/redis');
const otpService = require('./otp.service');
const sessionService = require('./session.service');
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
  let decoded;
  try {
    decoded = jwt.verifyPurposeToken(verified_email_token, 'registration_verification');
  } catch {
    throw new AppError('Email verification expired or invalid. Please verify again.');
  }
  if (decoded.email !== email) {
    throw new AppError('Email verification expired or invalid. Please verify again.');
  }

  const hash = await bcrypt.hash(password);
  const user = await userRepo.createUser(name, email, hash);
  
  const { token, refreshToken } = await sessionService.createSession(user);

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

  const { token, refreshToken } = await sessionService.createSession(user);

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
    decoded = jwt.verifyPurposeToken(resetToken, 'password_reset');
  } catch {
    throw new AppError('Reset token is invalid or expired. Please request a new one.');
  }
  if (!decoded.email) throw new AppError('Reset token is invalid or expired. Please request a new one.');

  // One use only: a reset token can't be replayed within its 15 minutes.
  const firstUse = await redisClient.set(`used_reset:${decoded.iat}:${decoded.email}`, '1', { NX: true, EX: 900 });
  if (!firstUse) throw new AppError('This reset link has already been used. Please request a new one.');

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
  await sessionService.revokeAllSessions(user.id);

  return true;
};

exports.refresh = (refreshToken) => sessionService.refresh(refreshToken, (id) => userRepo.findById(id));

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
  let decoded;
  try {
    // An expired access token can still end its session.
    decoded = jwt.verifyAccess(token, { ignoreExpiration: true });
  } catch {
    return; // not one of our tokens; nothing to revoke
  }
  if (decoded.id !== userId) return;
  await redisClient.set(`bl_token:${token}`, '1', { EX: 3600 });
  await sessionService.revokeSession(userId, decoded.sessionId);
};
