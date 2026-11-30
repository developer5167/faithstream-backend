const Razorpay = require('razorpay');
const crypto = require('crypto');
const walletRepo = require('../repositories/wallet.repo');
const { withTransaction } = require('../repositories/tx');
const { AppError } = require('../utils/errors');
const { counters } = require('../config/metrics');

class PaymentService {
  constructor() {
    this.razorpay = new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID || 'dummy_key',
      key_secret: process.env.RAZORPAY_KEY_SECRET || 'dummy_secret',
    });
  }

  async createDepositOrder(advertiserId, amountInr) {
    const amountPaise = Math.round(amountInr * 100);
    const options = {
      amount: amountPaise,
      currency: 'INR',
      receipt: `rcpt_${advertiserId.substring(0, 8)}_${Date.now()}`,
      // Checked again when the payment is verified
      notes: { advertiser_id: advertiserId, purpose: 'ad_wallet_deposit' },
    };

    const order = await this.razorpay.orders.create(options);
    return order;
  }

  /**
   * Credits an advertiser's wallet for a Razorpay payment.
   *
   * Everything that decides the credited amount comes from Razorpay, never
   * from the client: the payment must be captured, belong to this order, and
   * the order must have been created for this advertiser. Each payment id can
   * be credited once (unique index on wallet_transactions.reference_id for
   * deposits); a repeated call returns the current balance without crediting.
   */
  async verifyAndRecordDeposit(advertiserId, paymentId, orderId, signature) {
    const secret = process.env.RAZORPAY_KEY_SECRET;
    if (!secret) throw new AppError('Razorpay is not configured');

    // 1. Signature proves the (order, payment) pair came from Razorpay checkout
    const expected = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex');
    const valid = typeof signature === 'string' && signature.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
    if (!valid) throw new AppError('Invalid payment signature');

    // 2. Ask Razorpay what was actually paid, and for whom
    const [order, payment] = await Promise.all([
      this.razorpay.orders.fetch(orderId),
      this.razorpay.payments.fetch(paymentId),
    ]);
    if (order?.notes?.advertiser_id !== advertiserId) throw new AppError('Order does not belong to this advertiser');
    if (payment?.order_id !== orderId) throw new AppError('Payment does not belong to this order');
    if (payment.status !== 'captured') throw new AppError(`Payment is not captured (status: ${payment.status})`);
    if (payment.currency !== 'INR') throw new AppError('Unexpected payment currency');

    const amountInr = Number(payment.amount) / 100;

    // 3. Record once and credit, atomically
    return withTransaction(async (client) => {
      const credited = await walletRepo.insertDeposit(client, { advertiserId, amountInr, paymentId });
      counters.payments.inc({ kind: 'ad_wallet', result: credited ? 'credited' : 'repeat' });
      const balance = credited
        ? await walletRepo.credit(client, advertiserId, amountInr)
        : await walletRepo.getBalance(advertiserId, client); // already credited (retry, double click, replay)
      return { ...balance, credited, amountInr };
    });
  }

  async getWallet(advertiserId) {
    const [balance, transactions] = await Promise.all([
      walletRepo.getBalance(advertiserId),
      walletRepo.getRecentTransactions(advertiserId),
    ]);
    if (!balance) throw new AppError('Advertiser not found', 404);
    return { balance: balance.wallet_balance, transactions };
  }
}

module.exports = new PaymentService();
