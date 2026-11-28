const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/wallet.controller');
const advertiserAuthMiddleware = require('../middlewares/advertiser_auth.middleware');

router.use(advertiserAuthMiddleware);

router.get('/config', (req, res) => {
  res.json({ razorpayKeyId: process.env.RAZORPAY_KEY_ID });
});

router.get('/', controller.getWalletDetails);
router.post('/deposit/order', validate(schemas.wallet.depositOrder), controller.createOrder);
router.post('/deposit/verify', validate(schemas.wallet.depositVerify), controller.verifyDeposit);

module.exports = router;
