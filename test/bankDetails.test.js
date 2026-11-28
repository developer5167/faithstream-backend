const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, truncate, createUser, close } = require('./helpers/db');

process.env.BANK_DETAILS_KEY = Buffer.alloc(32, 9).toString('base64');
const fieldCrypto = require('../src/utils/fieldCrypto');
const payoutRepo = require('../src/repositories/payout.repo');

let artist;
beforeEach(async () => {
  await truncate('artist_payout_requests', 'artist_bank_details', 'artist_wallets', 'users');
  artist = await createUser('Artist');
  await payoutRepo.saveBankDetails(artist, {
    payment_type: 'BANK', account_number: '123456789012', ifsc_code: 'HDFC0001234', account_name: 'A Artist', pan_number: 'ABCDE1234F',
  });
});
after(close);

test('account number, UPI and PAN are encrypted at rest', async () => {
  const { rows: [raw] } = await db.query('SELECT account_number, pan_number, ifsc_code FROM artist_bank_details WHERE artist_user_id = $1', [artist]);
  assert.match(raw.account_number, /^v1:/);
  assert.doesNotMatch(raw.account_number, /123456789012/);
  assert.match(raw.pan_number, /^v1:/);
  assert.equal(raw.ifsc_code, 'HDFC0001234'); // public bank branch code, not secret
});

test('the artist sees their own details in full', async () => {
  const d = await payoutRepo.getBankDetails(artist);
  assert.equal(d.account_number, '123456789012');
  assert.equal(d.pan_number, 'ABCDE1234F');
});

test('admin lists only see masked values', async () => {
  await payoutRepo.upsertWallet(artist);
  await payoutRepo.createPayoutRequest(artist, 500);
  const [req] = await payoutRepo.getPayoutRequests({});
  assert.equal(req.account_number, '••••9012');
  const wallets = await payoutRepo.getAllWallets();
  assert.equal(wallets[0].account_number, '••••9012');
});

test('the payout itself gets the real account number', async () => {
  const created = await payoutRepo.createPayoutRequest(artist, 500);
  const full = await payoutRepo.getPayoutRequestById(created.id);
  assert.equal(full.account_number, '123456789012');
});

test('crypto: random IVs, tamper detection, legacy plain text, UPI masking', () => {
  const a = fieldCrypto.encrypt('123456789012');
  assert.notEqual(a, fieldCrypto.encrypt('123456789012'));
  const tampered = a.slice(0, -4) + (a.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA');
  assert.throws(() => fieldCrypto.decrypt(tampered));
  assert.equal(fieldCrypto.decrypt('987654321'), '987654321');
  assert.equal(fieldCrypto.mask(fieldCrypto.encrypt('artist@okhdfcbank')), 'ar••••@okhdfcbank');
  assert.equal(fieldCrypto.encrypt(null), null);
});
