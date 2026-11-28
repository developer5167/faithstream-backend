const advertiserRepo = require('../repositories/advertiser.repo');
const bcrypt = require('../utils/password.util');
const jwt = require('../utils/jwt.util');
const otpService = require('./otp.service');
const { AppError } = require('../utils/errors');
const advertiserSessions = require('./advertiserSession.service');

const norm = (email) => String(email).trim().toLowerCase();

exports.initiateSignup = async (email) => {
  const existing = await advertiserRepo.findByEmail(email);
  if (existing) throw new AppError('Email already registered');

  await otpService.generateAndSendGenericOTP(
    email,
    'advertiser_signup',
    'Verify Your FaithStream Advertiser Account',
    'Use this code to verify your email address for FaithStream Ads.'
  );
  return { message: 'OTP sent successfully' };
};

exports.verifyEmail = async (email, otp) => {
  await otpService.verifyGenericOTP(email, otp, 'advertiser_signup');
  // Proof of verification for the signup request (15 min), like the user flow.
  const verified_email_token = jwt.signPurposeToken({ email: norm(email) }, 'advertiser_signup', '15m');
  return { message: 'Email verified successfully', verified_email_token };
};

exports.register = async ({ companyName, email, password, phone, verified_email_token }) => {
  const existing = await advertiserRepo.findByEmail(email);
  if (existing) throw new AppError('Email already registered');

  // The email must have been verified in this signup (token from /verify-otp)
  const proof = jwt.verifyPurposeToken(verified_email_token, 'advertiser_signup');
  if (proof.email !== norm(email)) {
    throw new AppError('Email has not been verified via OTP. Please complete OTP verification first.');
  }
  
  const hash = await bcrypt.hash(password);
  const advertiser = await advertiserRepo.createAdvertiser(companyName, email, hash, phone);
  
  const token = jwt.signAdvertiser(advertiser.id);

  return {
    token,
    advertiser: {
      id: advertiser.id,
      company_name: advertiser.company_name,
      email: advertiser.email,
      phone: advertiser.phone,
      status: advertiser.status,
      created_at: advertiser.created_at,
    },
  };
};

exports.login = async ({ email, password }) => {
  const advertiser = await advertiserRepo.findByEmail(email);
  if (!advertiser) throw new AppError('Invalid credentials');

  const ok = await bcrypt.compare(password, advertiser.password_hash);
  if (!ok) throw new AppError('Invalid credentials');

  if (advertiser.status !== 'ACTIVE') throw new AppError('Account is suspended');

  const token = jwt.signAdvertiser(advertiser.id);

  return {
    token,
    advertiser: {
      id: advertiser.id,
      company_name: advertiser.company_name,
      email: advertiser.email,
      phone: advertiser.phone,
      status: advertiser.status,
      created_at: advertiser.created_at,
    },
  };
};

exports.me = async (advertiserId) => {
  const advertiser = await advertiserRepo.findById(advertiserId);
  if (!advertiser) throw new AppError('Advertiser not found');

  return {
    id: advertiser.id,
    company_name: advertiser.company_name,
    email: advertiser.email,
    phone: advertiser.phone,
    status: advertiser.status,
    created_at: advertiser.created_at,
    role: 'advertiser'
  };
};

exports.logout = async (advertiserId, token) => {
  await advertiserSessions.revokeToken(token);
};

// ==========================================
// Forgot Password Flow
// ==========================================

exports.sendPasswordResetOtp = async (email) => {
  const existing = await advertiserRepo.findByEmail(email);
  if (!existing) {
    throw new AppError('No advertiser account found with this email.');
  }

  // Use the generic Redis-backed OTP system
  await otpService.generateAndSendGenericOTP(
    email,
    'advertiser_reset_password',
    'Reset Your Advertiser Password',
    'You requested a password reset for your FaithStream Advertiser account.'
  );

  return { message: 'OTP sent successfully' };
};

exports.verifyPasswordResetOtp = async (email, otp) => {
  await otpService.verifyGenericOTP(email, otp, 'advertiser_reset_password');
  
  // Issue a 15-minute specialized token for the reset operation
  const resetToken = jwt.signPurposeToken(
    { email, type: 'advertiser' },
    'advertiser_reset'
  );

  return { reset_token: resetToken };
};

exports.resetPassword = async (resetToken, newPassword) => {
  // 1. Verify the specific purpose token
  const payload = jwt.verifyPurposeToken(resetToken, 'advertiser_reset');
  if (!payload || !payload.email || payload.type !== 'advertiser') {
    throw new AppError('Invalid or expired reset token. Please request a new OTP.');
  }
  await advertiserSessions.consumeResetToken(payload);

  // 2. Locate the user
  const advertiser = await advertiserRepo.findByEmail(payload.email);
  if (!advertiser) {
    throw new AppError('Advertiser not found.');
  }

  // 3. Hash the new password and update the DB
  const hash = await bcrypt.hash(newPassword);
  await advertiserRepo.updatePassword(advertiser.id, hash);

  // Clean up any remaining OTP keys for this email (defensive cleanup)
  const redisClient = require('../config/redis');
  await redisClient.del(`otp:advertiser_reset_password:${payload.email}`);
  await redisClient.del(`otp_attempts:advertiser_reset_password:${payload.email}`);

  // 4. Every token issued before now stops working (all devices logged out)
  await advertiserSessions.revokeAllBefore(advertiser.id);

  return { message: 'Password updated successfully. All previous sessions have been logged out.' };
};
