const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/auth.controller');
const authMiddleware = require('../middlewares/auth.middleware');

router.post('/register', validate(schemas.auth.register), controller.register);
router.post('/login', validate(schemas.auth.login), controller.login);
router.post('/refresh', validate(schemas.auth.refresh), controller.refresh);
router.get('/me', authMiddleware, controller.me);
router.post('/logout', authMiddleware, controller.logout);

// ─── Registration OTP Flow ───
router.post('/register/send-otp', validate(schemas.auth.email), controller.sendRegistrationOtp);
router.post('/register/verify-otp', validate(schemas.auth.emailOtp), controller.verifyRegistrationOtp);

// ─── Forgot Password OTP Flow ───
router.post('/forgot-password/send-otp', validate(schemas.auth.email), controller.sendPasswordResetOtp);
router.post('/forgot-password/verify-otp', validate(schemas.auth.emailOtp), controller.verifyPasswordResetOtp);
router.post('/forgot-password/reset', validate(schemas.auth.reset), controller.resetPassword);

module.exports = router;
