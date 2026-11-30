const authService = require('../services/auth.service');
const { validateRegister, validateLogin } = require('../validators/auth.validator');
const { AppError, sendError } = require('../utils/errors');
const logger = require('../config/logger');

exports.register = async (req, res) => {
  try {
    validateRegister(req.body);
    const user = await authService.register(req.body);
    res.json(user);
  } catch (err) {
    if (err.code === '23505' || err.message.includes('users_email_key')) {
      return res.status(400).json({ error: 'An account with this email address already exists.' });
    }
    sendError(res, err);
  }
};

exports.sendRegistrationOtp = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) throw new AppError('Email is required');
    await authService.sendRegistrationOtp(email);
    res.json({ message: 'Registration OTP sent successfully' });
  } catch (err) {
    sendError(res, err);
  }
};

exports.verifyRegistrationOtp = async (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) throw new AppError('Email and OTP are required');
    const token = await authService.verifyRegistrationOtp(email, otp);
    res.json({ verified_email_token: token, message: 'Email verified successfully' });
  } catch (err) {
    sendError(res, err);
  }
};

exports.sendPasswordResetOtp = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) throw new AppError('Email is required');
    await authService.sendPasswordResetOtp(email);
    res.json({ message: 'Password reset OTP sent successfully' });
  } catch (err) {
    sendError(res, err);
  }
};

exports.verifyPasswordResetOtp = async (req, res) => {
  try {
    const { email, otp } = req.body;
    if (!email || !otp) throw new AppError('Email and OTP are required');
    const token = await authService.verifyPasswordResetOtp(email, otp);
    res.json({ reset_token: token, message: 'OTP verified successfully' });
  } catch (err) {
    sendError(res, err);
  }
};

exports.resetPassword = async (req, res) => {
  try {
    const { reset_token, new_password } = req.body;
    if (!reset_token || !new_password) throw new AppError('Reset token and new password are required');
    if (new_password.length < 8) throw new AppError('Password must be at least 8 characters long');
    
    await authService.resetPassword(reset_token, new_password);
    res.json({ message: 'Password reset successfully. You can now log in with your new password.' });
  } catch (err) {
    sendError(res, err);
  }
};

exports.login = async (req, res) => {
  try {
    validateLogin(req.body);
    const tokens = await authService.login(req.body);
    res.json(tokens);
  } catch (err) {
    sendError(res, err);
  }
};

exports.refresh = async (req, res) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) {
      return res.status(400).json({ error: 'Refresh token is required' });
    }
    const tokens = await authService.refresh(refreshToken);
    res.json(tokens);
  } catch (err) {
    sendError(res, err);
  }
};

exports.me = async (req, res) => {
  try {
    const userInfo = await authService.me(req.user.id);
    res.json(userInfo);
  } catch (err) {
    sendError(res, err);
  }
};

exports.logout = async (req, res) => {
  try {
    await authService.logout(req.user.id, req.headers.authorization.split(' ')[1]);
    res.json({ message: 'Logged out successfully' });
  } catch (err) {
    sendError(res, err);
  }
};

// ── Web (cookie) sessions, for the admin hub ─────────────────────────────────
// Same login and rotation rules as the app, but tokens live in HttpOnly
// cookies that page scripts can't read, instead of localStorage.
const { setWebSessionCookies, clearWebSessionCookies } = require('../utils/cookies');

exports.webLogin = async (req, res) => {
  try {
    const { token, refreshToken, user } = await authService.login(req.body);
    setWebSessionCookies(res, { token, refreshToken });
    res.json({ user });
  } catch (err) {
    sendError(res, err);
  }
};

exports.webRefresh = async (req, res) => {
  try {
    const refreshToken = req.cookies?.refresh_token;
    if (!refreshToken) return res.status(401).json({ error: 'Not signed in' });
    const tokens = await authService.refresh(refreshToken);
    setWebSessionCookies(res, tokens);
    res.json({ ok: true });
  } catch (err) {
    clearWebSessionCookies(res);
    sendError(res, err);
  }
};

exports.webLogout = async (req, res) => {
  try {
    const token = req.cookies?.token;
    if (token && req.user) await authService.logout(req.user.id, token);
  } catch (err) {
    logger.error('Web logout error', { err: err });
  }
  clearWebSessionCookies(res);
  res.json({ message: 'Logged out successfully' });
};
