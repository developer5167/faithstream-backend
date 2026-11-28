const Razorpay = require('razorpay');
const crypto = require('crypto');
const db = require('../config/db');
const { AppError } = require('../utils/errors');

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
    const client = await db.connect();
    try {
      await client.query('BEGIN');

      const inserted = await client.query(
        `INSERT INTO wallet_transactions (advertiser_id, amount, type, reference_id)
         VALUES ($1, $2, 'DEPOSIT', $3)
         ON CONFLICT (reference_id) WHERE type = 'DEPOSIT' DO NOTHING
         RETURNING id`,
        [advertiserId, amountInr, paymentId]
      );

      let res;
      if (inserted.rowCount === 0) {
        // Already credited (retry, double click, or replay)
        res = await client.query(`SELECT wallet_balance FROM advertisers WHERE id = $1`, [advertiserId]);
      } else {
        res = await client.query(
          `UPDATE advertisers
           SET wallet_balance = wallet_balance + $2
           WHERE id = $1
           RETURNING wallet_balance`,
          [advertiserId, amountInr]
        );
      }

      await client.query('COMMIT');
      return { ...res.rows[0], credited: inserted.rowCount === 1, amountInr };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
}

module.exports = new PaymentService();
