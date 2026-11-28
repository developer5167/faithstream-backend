const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { db, truncate, close } = require('./helpers/db');

process.env.AWS_BUCKET = 'fs-test-bucket';
process.env.AWS_REGION = 'ap-south-1';
process.env.NODE_ENV = 'test';
const s3Util = require('../src/utils/s3.util');
const { requireOwnedMedia } = require('../src/middlewares/ownedMedia.middleware');

const ALICE = '00000000-0000-0000-0000-0000000000a1';
const BOB = '00000000-0000-0000-0000-0000000000b0';
const url = (key) => `https://fs-test-bucket.s3.ap-south-1.amazonaws.com/${key}`;
const aliceAudio = 'live/songs/1700000000000/audio_1.mp3';
const bobAudio = 'live/songs/1700000000001/audio_2.mp3';

let server, base, current = {};
before(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = JSON.parse(req.get('x-test-user')); next(); });
  app.post('/song', requireOwnedMedia(['audio_original_url', 'cover_image_url'], { loadCurrent: async () => current }),
    (req, res) => res.json({ ok: true }));
  app.post('/ad', requireOwnedMedia(['media_url'], { keyField: 's3_key' }), (req, res) => res.json(req.body));
  server = app.listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(async () => {
  current = {};
  await truncate('media_uploads');
  await db.query(`INSERT INTO media_uploads (s3_key, uploader_id, uploader_type, upload_type, content_type) VALUES
    ($1, $2, 'user', 'song_audio', 'audio/mpeg'), ($3, $4, 'user', 'song_audio', 'audio/mpeg')`,
    [aliceAudio, ALICE, bobAudio, BOB]);
});
after(async () => { server.close(); await close(); });

const post = (path, user, body) => fetch(base + path, {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-test-user': JSON.stringify(user) }, body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('own upload is accepted', async () => {
  const r = await post('/song', { id: ALICE }, { audio_original_url: url(aliceAudio) });
  assert.equal(r.status, 200);
});

test("another account's file is rejected (the cleanup-deletion attack)", async () => {
  const r = await post('/song', { id: ALICE }, { cover_image_url: url(bobAudio) });
  assert.equal(r.status, 403);
  assert.match(r.body.error, /belongs to another account/);
});

test('files never issued by the API are rejected', async () => {
  const r = await post('/song', { id: ALICE }, { audio_original_url: url('live/songs/999/audio_x.mp3') });
  assert.equal(r.status, 400);
});

test('outside URLs and non-media keys (backups) are rejected', async () => {
  for (const u of ['https://evil.example/x.mp3', url('db-backups/faithstream_2026.backup'), url('live/songs/../db-backups/x')]) {
    const r = await post('/song', { id: ALICE }, { audio_original_url: u });
    assert.equal(r.status, 400, u);
  }
});

test('admins may use any issued file', async () => {
  const r = await post('/song', { id: ALICE, is_admin: true }, { audio_original_url: url(bobAudio) });
  assert.equal(r.status, 200);
});

test('an unchanged URL from before the ledger existed is allowed', async () => {
  current = { cover_image_url: url('live/songs/old/cover.jpg') };
  const r = await post('/song', { id: ALICE }, { cover_image_url: url('live/songs/old/cover.jpg') });
  assert.equal(r.status, 200);
});

test('ads: s3_key is derived from the verified media_url, never taken from the client', async () => {
  await db.query(`INSERT INTO media_uploads (s3_key, uploader_id, uploader_type, upload_type, content_type)
    VALUES ('live/ads/images/a1/banner_1.png', $1, 'advertiser', 'ad_image', 'image/png')`, [ALICE]);
  const r = await post('/ad', { id: ALICE, type: 'advertiser' },
    { media_url: url('live/ads/images/a1/banner_1.png'), s3_key: bobAudio });
  assert.equal(r.status, 200);
  assert.equal(r.body.s3_key, 'live/ads/images/a1/banner_1.png');
});

test('deletion helper refuses anything outside media folders', async () => {
  assert.equal(await s3Util.deleteMediaKey('db-backups/faithstream_2026.backup'), false);
  assert.equal(await s3Util.deleteMediaKey('development/songs/x/audio.mp3'), false); // other environment
  assert.equal(s3Util.isMediaKey('live/songs/x/audio.mp3'), true);
});
