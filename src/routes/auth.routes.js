const router = require('express').Router();
// Strict limit only where credentials are checked or codes are sent; /me,
// /refresh and /logout get the normal limit (set where the router is mounted).
const { strictLimiter } = require('../middlewares/rateLimiter');
const optionalAuth = require('../middlewares/optionalAuth.middleware');
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/auth.controller');
const authMiddleware = require('../middlewares/auth.middleware');

router.post('/register', strictLimiter, validate(schemas.auth.register), controller.register);
router.post('/login', strictLimiter, validate(schemas.auth.login), controller.login);
router.post('/refresh', validate(schemas.auth.refresh), controller.refresh);
router.get('/me', authMiddleware, controller.me);
router.post('/logout', authMiddleware, controller.logout);

// Web sessions (HttpOnly cookies) for the admin hub
router.post('/web/login', strictLimiter, validate(schemas.auth.login), controller.webLogin);
router.post('/web/refresh', controller.webRefresh);
router.post('/web/logout', optionalAuth, controller.webLogout);

// ─── Registration OTP Flow ───
router.post('/register/send-otp', strictLimiter, validate(schemas.auth.email), controller.sendRegistrationOtp);
router.post('/register/verify-otp', strictLimiter, validate(schemas.auth.emailOtp), controller.verifyRegistrationOtp);

// ─── Forgot Password OTP Flow ───
router.post('/forgot-password/send-otp', strictLimiter, validate(schemas.auth.email), controller.sendPasswordResetOtp);
router.post('/forgot-password/verify-otp', strictLimiter, validate(schemas.auth.emailOtp), controller.verifyPasswordResetOtp);
router.post('/forgot-password/reset', strictLimiter, validate(schemas.auth.reset), controller.resetPassword);

module.exports = router;
