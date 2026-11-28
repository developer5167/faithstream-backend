require('../config/env');
const nodemailer = require('nodemailer');
const redisClient = require('../config/redis');
const crypto = require('crypto');
const { randomInt } = crypto;

// Codes are stored as an HMAC, never in plain text, and compared in constant time.
const otpKey = () => crypto.createHmac('sha256', process.env.JWT_SECRET || '').update('faithstream-otp').digest();
const hashOtp = (purpose, email, otp) =>
  crypto.createHmac('sha256', otpKey()).update(`${purpose}:${email}:${otp}`).digest('hex');
const sameHash = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length &&
  crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

const OTP_TTL_SECONDS = 600;
const RESEND_COOLDOWN_SECONDS = 60;
const MAX_SENDS_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;
const norm = (email) => String(email).trim().toLowerCase();

/** Stops email bombing and code cycling: one code a minute, five an hour, per email and purpose. */
async function checkSendLimits(purpose, email) {
  const fresh = await redisClient.set(`otp_cooldown:${purpose}:${email}`, '1', { NX: true, EX: RESEND_COOLDOWN_SECONDS });
  if (!fresh) throw new AppError('Please wait a minute before requesting another code.', 429);
  const hourKey = `otp_sends:${purpose}:${email}`;
  const sends = await redisClient.incr(hourKey);
  if (sends === 1) await redisClient.expire(hourKey, 3600);
  if (sends > MAX_SENDS_PER_HOUR) throw new AppError('Too many codes requested. Please try again in an hour.', 429);
}
const { AppError } = require('../utils/errors');


const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: parseInt(process.env.SMTP_PORT),
  secure: true, // true for 465
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
  requireTLS: true,
});

/**
 * Send login credentials to a newly created artist account
 */
exports.sendArtistCredentials = async ({ name, email, password }) => {
  const portalUrl = process.env.ADMIN_HUB_URL;

  const mailOptions = {
    from: `"FaithStream" <${process.env.SMTP_USER}>`,
    to: email,
    subject: 'Welcome to FaithStream — Your Artist Account Is Ready!',
    text: `Hi ${name},\n\nYour FaithStream artist account has been created.\n\nLogin URL: ${portalUrl}\nEmail: ${email}\nTemporary Password: ${password}\n\n⚠️ IMPORTANT: Please log in and change your password immediately to secure your account.\n\nWelcome aboard!\n— FaithStream Team`,
    html: `
      <div style="font-family: sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; color: #333;">
        <div style="text-align: center; margin-bottom: 24px;">
          <h1 style="color: #e8960c; margin: 0;">FaithStream</h1>
          <p style="color: #666; margin: 4px 0 0;">Artist Upload Portal</p>
        </div>

        <p>Hi <strong>${name}</strong>,</p>
        <p>Your FaithStream artist account is ready. You can now log in to upload your albums and songs.</p>

        <div style="background: #f5f5f5; border-radius: 10px; padding: 20px; margin: 24px 0;">
          <p style="margin: 0 0 12px; font-weight: bold; color: #333;">Your Temp Login Details:</p>
          <table style="width: 100%; border-collapse: collapse;">
            <tr>
              <td style="padding: 6px 0; color: #666; width: 100px;">Portal URL</td>
              <td style="padding: 6px 0;"><a href="${portalUrl}" style="color: #e8960c;">${portalUrl}</a></td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #666;">Email</td>
              <td style="padding: 6px 0; font-weight: bold;">${email}</td>
            </tr>
            <tr>
              <td style="padding: 6px 0; color: #666;">Temp Password</td>
              <td style="padding: 6px 0; font-weight: bold; font-family: monospace; font-size: 16px;">${password}</td>
            </tr>
          </table>
        </div>

        <div style="background: #ffebe8; border-left: 4px solid #d9534f; padding: 12px 16px; border-radius: 4px; margin-bottom: 24px;">
          <p style="margin: 0; font-size: 14px; color: #d9534f;">
            <strong>⚠️ IMPORTANT:</strong> This is a temporary, auto-generated password. Please log in and change your password immediately to secure your account.
          </p>
        </div>

        <p style="font-size: 14px; color: #666;">
          Welcome aboard! If you have any trouble logging in, please contact your admin.
        </p>

        <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0;" />
        <p style="font-size: 12px; color: #aaa; text-align: center;">
          FaithStream — Christian Music Platform
        </p>
      </div>
    `,
  };

  await transporter.sendMail(mailOptions);
};

// =========================================================================
// Generic OTP Services (Redis-backed for general app users / artists / reset)
// =========================================================================

/**
 * Generates an OTP, stores it in Redis with a 10-minute expiry, and emails the user.
 * @param {string} email - The target email address
 * @param {string} purpose - A namespace string (e.g., 'register', 'reset_password')
 * @param {string} title - The email subject title
 * @param {string} description - The descriptive text explaining the purpose
 */
exports.generateAndSendGenericOTP = async (rawEmail, purpose, title, description) => {
  const email = norm(rawEmail);
  await checkSendLimits(purpose, email);

  const otp = randomInt(100000, 1000000).toString();
  await redisClient.setEx(`otp:${purpose}:${email}`, OTP_TTL_SECONDS, hashOtp(purpose, email, otp));
  await redisClient.setEx(`otp_attempts:${purpose}:${email}`, OTP_TTL_SECONDS, '0');

  const mailOptions = {
    from: `"FaithStream Support" <${process.env.SMTP_USER}>`,
    to: email,
    subject: title,
    text: `${description} Your OTP is: ${otp}. It expires in 10 minutes.`,
    html: `
      <div style="font-family: sans-serif; padding: 20px; color: #333; max-width: 500px; margin: 0 auto; border: 1px solid #eaeaea; border-radius: 8px;">
        <div style="text-align: center; margin-bottom: 24px;">
           <h1 style="color: #e8960c; margin: 0;">FaithStream</h1>
        </div>
        <h2 style="font-size: 20px;">${title}</h2>
        <p style="font-size: 16px;">${description}</p>
        <div style="background: #f4f4f4; padding: 20px; text-align: center; border-radius: 8px; margin: 24px 0;">
          <h1 style="color: #388bfd; margin: 0; font-size: 40px; letter-spacing: 5px;">${otp}</h1>
        </div>
        <p style="font-size: 14px;">This code expires in 10 minutes.</p>
        <hr style="border: none; border-top: 1px solid #eee; margin: 24px 0;" />
        <p style="font-size: 12px; color: #999;">If you didn't request this code, you can safely ignore this email.</p>
      </div>
    `,
  };

  await transporter.sendMail(mailOptions);
  return true;
};

/**
 * Verifies a Redis-backed generic OTP. Automatically deletes it upon successful verification.
 * @param {string} email - The target email address
 * @param {string} otp - The 6-digit OTP code provided by the user
 * @param {string} purpose - A namespace string (e.g., 'register', 'reset_password')
 * @returns {boolean} - True if valid, throws error otherwise
 */
exports.verifyGenericOTP = async (rawEmail, otp, purpose) => {
  const email = norm(rawEmail);
  const redisKey = `otp:${purpose}:${email}`;
  const attemptsKey = `otp_attempts:${purpose}:${email}`;

  const storedHash = await redisClient.get(redisKey);
  if (!storedHash) {
    throw new AppError('OTP has expired or does not exist. Please request a new one.');
  }

  // 5 guesses per code; a new code needs a new send (rate limited above).
  const attempts = await redisClient.incr(attemptsKey);
  if (attempts > MAX_ATTEMPTS) {
    await redisClient.del(redisKey);
    throw new AppError('Too many failed attempts. OTP invalidated. Please request a new one.');
  }

  if (!sameHash(storedHash, hashOtp(purpose, email, String(otp).trim()))) {
    throw new AppError('Invalid OTP code.');
  }

  // Single use
  await redisClient.del([redisKey, attemptsKey]);
  return true;
};

