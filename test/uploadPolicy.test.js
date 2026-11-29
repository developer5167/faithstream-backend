const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.AWS_BUCKET = 'fs-test-bucket';
process.env.AWS_REGION = 'ap-south-1';
process.env.AWS_ACCESS_KEY = 'AKIAEXAMPLEEXAMPLE';
process.env.AWS_SECRET_KEY = 'test-secret';
const upload = require('../src/services/upload.service');

const policyOf = (r) => JSON.parse(Buffer.from(r.upload.fields.Policy, 'base64').toString());
const issue = (uploadType, contentType, fileName) =>
  upload.generatePresignedUrl({ fileName, contentType, uploadType, userId: 'u1', resourceId: '123', userRole: 'USER' });

test('S3 enforces a size range and the exact content type', async () => {
  const r = await issue('song_audio', 'audio/mpeg', 'track.mp3');
  const c = policyOf(r).conditions;
  assert.deepEqual(c.find((x) => x[0] === 'content-length-range'), ['content-length-range', 1, 200 * 1024 * 1024]);
  assert.deepEqual(c.find((x) => x[1] === '$Content-Type'), ['eq', '$Content-Type', 'audio/mpeg']);
  assert.ok(c.some((x) => x.key === r.s3Key), 'policy is bound to one key');
  assert.equal(r.upload.fields['Content-Type'], 'audio/mpeg');
  assert.equal(r.uploadUrl, undefined, 'no unbounded PUT URL is issued');
  assert.equal(r.upload.url, 'https://fs-test-bucket.s3.ap-south-1.amazonaws.com/');
});

test('selfie video keys carry the real timestamp', async () => {
  const r = await issue('artist_selfie_video', 'video/mp4', 'hi.mp4');
  assert.match(r.s3Key, /selfie_video_\d+\.mp4$/);
});

test('limits per type', async () => {
  const max = async (t, ct, n) => policyOf(await issue(t, ct, n)).conditions.find((x) => x[0] === 'content-length-range')[2];
  assert.equal(await max('user_profile', 'image/png', 'me.png'), 10 * 1024 * 1024);
  assert.equal(await max('artist_selfie_video', 'video/mp4', 'hi.mp4'), 15 * 1024 * 1024);
  assert.equal(await max('ad_video', 'video/mp4', 'ad.mp4'), 50 * 1024 * 1024);
});

test('declared type must match the upload kind', async () => {
  await assert.rejects(() => issue('user_profile', 'text/html', 'x.html'), /Only JPEG, PNG, and WebP/);
  await assert.rejects(() => issue('song_audio', 'image/png', 'x.png'), /Only MP3, WAV, and FLAC/);
});
