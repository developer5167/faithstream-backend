const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/advertiser_auth.controller');
const advertiserAuthMiddleware = require('../middlewares/advertiser_auth.middleware');

router.post('/initiate-signup', validate(schemas.advertiserAuth.email), controller.initiateSignup);
router.post('/verify-otp', validate(schemas.advertiserAuth.emailOtp), controller.verifyOTP);
router.post('/signup', validate(schemas.advertiserAuth.signup), controller.register);
router.post('/login', validate(schemas.advertiserAuth.login), controller.login);

// Forgot Password Flow
router.post('/forgot-password/send-otp', validate(schemas.advertiserAuth.email), controller.sendPasswordResetOtp);
router.post('/forgot-password/verify-otp', validate(schemas.advertiserAuth.emailOtp), controller.verifyPasswordResetOtp);
router.post('/forgot-password/reset', validate(schemas.advertiserAuth.reset), controller.resetPassword);

router.get('/me', advertiserAuthMiddleware, controller.me);
router.post('/logout', advertiserAuthMiddleware, controller.logout);

module.exports = router;
