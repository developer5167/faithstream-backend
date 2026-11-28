const router = require('express').Router();
// Strict limit only where credentials are checked or codes are sent; /me,
// /refresh and /logout get the normal limit (set where the router is mounted).
const { strictLimiter } = require('../middlewares/rateLimiter');
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/advertiser_auth.controller');
const advertiserAuthMiddleware = require('../middlewares/advertiser_auth.middleware');

router.post('/initiate-signup', strictLimiter, validate(schemas.advertiserAuth.email), controller.initiateSignup);
router.post('/verify-otp', strictLimiter, validate(schemas.advertiserAuth.emailOtp), controller.verifyOTP);
router.post('/signup', strictLimiter, validate(schemas.advertiserAuth.signup), controller.register);
router.post('/login', strictLimiter, validate(schemas.advertiserAuth.login), controller.login);

// Forgot Password Flow
router.post('/forgot-password/send-otp', strictLimiter, validate(schemas.advertiserAuth.email), controller.sendPasswordResetOtp);
router.post('/forgot-password/verify-otp', strictLimiter, validate(schemas.advertiserAuth.emailOtp), controller.verifyPasswordResetOtp);
router.post('/forgot-password/reset', strictLimiter, validate(schemas.advertiserAuth.reset), controller.resetPassword);

router.get('/me', advertiserAuthMiddleware, controller.me);
router.post('/logout', advertiserAuthMiddleware, controller.logout);

module.exports = router;
