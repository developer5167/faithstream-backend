/**
 * Ad billing: advertisers pay once per real view/click, only for running
 * ads, within their daily budget and balance.
 */
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, redis, truncate, createUser, close } = require('./helpers/db');
const adService = require('../src/services/ad.service');

let advertiser, viewer;
async function makeAd({ type = 'COVER_OVERLAY', status = 'APPROVED', cpc = 5, cpm = 150, budget = 500, startsIn = -3600, endsIn = 3600 } = {}) {
  const { rows: [ad] } = await db.query(
    `INSERT INTO advertisements (advertiser_id, title, ad_type, media_url, landing_url, status, start_time, end_time,
                                 cpc_rate, cpm_rate, daily_budget_limit, payment_amount_inr)
     VALUES ($1, 'Ad', $2, 'https://x/m.png', 'https://x', $3, now() + make_interval(secs => $4), now() + make_interval(secs => $5), $6, $7, $8, 0)
     RETURNING id`, [advertiser, type, status, startsIn, endsIn, cpc, cpm, budget]);
  return ad.id;
}
const balance = async () => Number((await db.query('SELECT wallet_balance FROM advertisers WHERE id = $1', [advertiser])).rows[0].wallet_balance);
const setBalance = (n) => db.query('UPDATE advertisers SET wallet_balance = $2 WHERE id = $1', [advertiser, n]);

before(async () => { if (!redis.isReady) await new Promise((r) => redis.once('ready', r)); });
beforeEach(async () => {
  await redis.flushDb();
  await truncate('ad_analytics', 'wallet_transactions', 'advertisements', 'advertisers', 'users');
  ({ rows: [{ id: advertiser }] } = await db.query(
    `INSERT INTO advertisers (email, password_hash, company_name, wallet_balance) VALUES ('a@x.test', 'x', 'Co', 100) RETURNING id`));
  viewer = await createUser('Viewer');
});
after(close);

test('a click is charged once, however often it is replayed', async () => {
  const ad = await makeAd();
  const results = [];
  for (let i = 0; i < 20; i++) results.push(await adService.trackAdEvent(ad, viewer, 'CLICK'));
  assert.equal(results.filter((r) => r.charged > 0).length, 1);
  assert.equal(await balance(), 95);
});

test('different viewers are each charged', async () => {
  const ad = await makeAd();
  const other = await createUser('Other');
  await adService.trackAdEvent(ad, viewer, 'CLICK');
  await adService.trackAdEvent(ad, other, 'CLICK');
  assert.equal(await balance(), 90);
});

test('views of an impression ad cost the CPM rate / 1000', async () => {
  const ad = await makeAd({ type: 'POWER_VIDEO', cpm: 200 });
  assert.deepEqual(await adService.trackAdEvent(ad, viewer, 'VIEW'), { counted: true, charged: 0.2 });
  assert.equal(await balance(), 99.8);
});

test('paused, unapproved and finished ads are not charged', async () => {
  for (const opts of [{ status: 'PAUSED' }, { status: 'PENDING' }, { endsIn: -60 }, { startsIn: 3600, endsIn: 7200 }]) {
    const ad = await makeAd(opts);
    assert.deepEqual(await adService.trackAdEvent(ad, viewer, 'CLICK'), { counted: false, charged: 0 }, JSON.stringify(opts));
  }
  assert.equal(await balance(), 100);
});

test('the wallet never goes below zero', async () => {
  await setBalance(3);
  const ad = await makeAd({ cpc: 5 });
  assert.deepEqual(await adService.trackAdEvent(ad, viewer, 'CLICK'), { counted: true, charged: 0 });
  assert.equal(await balance(), 3);
});

test('the daily budget counts today only, and stops charging when used up', async () => {
  const ad = await makeAd({ cpc: 5, budget: 10 });
  // Spent the whole budget yesterday: doesn't count against today
  await db.query(`INSERT INTO wallet_transactions (advertiser_id, amount, type, ad_id, created_at)
                  VALUES ($1, -10, 'SPEND_CPC', $2, now() - interval '1 day')`, [advertiser, ad]);
  await db.query(`UPDATE advertisements SET total_spend = 10 WHERE id = $1`, [ad]);
  assert.ok(await adService.getNextAd('COVER_OVERLAY'), 'served again today');

  const viewers = [viewer, await createUser('B'), await createUser('C')];
  const charged = [];
  for (const v of viewers) charged.push((await adService.trackAdEvent(ad, v, 'CLICK')).charged);
  assert.deepEqual(charged, [5, 5, 0], 'third click would exceed today\'s 10');
  assert.equal(await adService.getNextAd('COVER_OVERLAY'), undefined, 'not served once today\'s budget is used');
});
