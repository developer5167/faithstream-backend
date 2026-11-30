const paymentService = require('../services/payment.service');
const { statusOf } = require('../utils/errors');
const logger = require('../config/logger');

exports.createOrder = async (req, res) => {
  try {
    const { amountInr } = req.body;
    if (!amountInr || amountInr <= 0) {
      return res.status(400).json({ error: 'Valid amount is required' });
    }

    const order = await paymentService.createDepositOrder(req.user.id, amountInr);
    res.json({ order });
  } catch (error) {
    logger.error('Error creating deposit order', { err: error });
    res.status(statusOf(error, 500)).json({ error: 'Failed to create deposit order' });
  }
};

exports.verifyDeposit = async (req, res) => {
  try {
    // The amount is read from Razorpay; any amountInr sent by the client is ignored.
    const { razorpayPaymentId, razorpayOrderId, razorpaySignature } = req.body;

    if (!razorpayPaymentId || !razorpayOrderId || !razorpaySignature) {
      return res.status(400).json({ error: 'Missing payment details' });
    }

    const result = await paymentService.verifyAndRecordDeposit(
      req.user.id,
      razorpayPaymentId,
      razorpayOrderId,
      razorpaySignature
    );

    res.json({ success: true, newBalance: result.wallet_balance });
  } catch (error) {
    logger.error('Payment verification failed', { err: error });
    res.status(statusOf(error, 400)).json({ error: 'Payment verification failed' });
  }
};

exports.getWalletDetails = async (req, res) => {
  try {
    res.json(await paymentService.getWallet(req.user.id));
  } catch (error) {
    logger.error('Error fetching wallet', { err: error });
    res.status(statusOf(error, 500)).json({ error: 'Failed to fetch wallet details' });
  }
};
