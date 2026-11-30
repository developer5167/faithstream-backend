/**
 * songs.play_count: kept by the play recorder, moved by merges, and what
 * every listing shows (artist totals are not multiplied by their albums).
 */
const { test, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, truncate, createUser, close } = require('./helpers/db');
const streamRepo = require('../src/repositories/stream.repo');
const songRepo = require('../src/repositories/song.repo');
const artistRepo = require('../src/repositories/artist.repo');

let artist, listener, song1, song2;
const playCount = async (id) => Number((await db.query('SELECT play_count FROM songs WHERE id = $1', [id])).rows[0].play_count);
const play = (id, songId) => ({ id, songId, userId: listener, duration: 31, at: Date.now() });

beforeEach(async () => {
  await truncate('streams', 'songs', 'albums', 'artist_profiles', 'users');
  artist = await createUser('Artist');
  listener = await createUser('Listener');
  await db.query(`UPDATE users SET role = 'ARTIST', artist_status = 'APPROVED' WHERE id = $1`, [artist]);
  await db.query(`INSERT INTO artist_profiles (user_id, artist_name, verification_status, govt_id_url, selfie_video_url)
                  VALUES ($1, 'A', 'APPROVED', 'x', 'x')`, [artist]);
  for (let i = 0; i < 3; i++) await db.query(`INSERT INTO albums (title, artist_user_id, status) VALUES ('Album', $1, 'APPROVED')`, [artist]);
  const ins = `INSERT INTO songs (title, lyrics, audio_original_url, artist_user_id, status) VALUES ($1, '-', 'x', $2, 'APPROVED') RETURNING id`;
  ({ rows: [{ id: song1 }] } = await db.query(ins, ['One', artist]));
  ({ rows: [{ id: song2 }] } = await db.query(ins, ['Two', artist]));
});
after(close);

test('recorded plays add to the song total once, even when re-delivered', async () => {
  assert.equal(await streamRepo.insertPlays([play('1-0', song1), play('1-1', song1), play('1-2', song2)]), 3);
  assert.equal(await streamRepo.insertPlays([play('1-0', song1), play('1-3', song1)]), 1, 'only the new one');
  assert.equal(await playCount(song1), 3);
  assert.equal(await playCount(song2), 1);
});

test('artist totals are the sum of their songs, not multiplied by album count', async () => {
  await streamRepo.insertPlays([play('2-0', song1), play('2-1', song1), play('2-2', song2)]);
  const [top] = await artistRepo.getTopArtistsByStreams(5);
  assert.equal(Number(top.total_streams), 3);
  const dash = await artistRepo.getDashboardStats(artist);
  assert.deepEqual([dash.total_streams, dash.total_songs, dash.total_albums], [3, 2, 3]);
});

test('merging songs moves the total with the plays', async () => {
  await streamRepo.insertPlays([play('3-0', song1), play('3-1', song2), play('3-2', song2)]);
  await songRepo.mergeSongs(song1, song2);
  assert.equal(await playCount(song1), 3);
  assert.equal(await playCount(song2), 0);
  const { rows: [{ n }] } = await db.query('SELECT count(*)::int AS n FROM streams WHERE song_id = $1', [song1]);
  assert.equal(n, 3, 'total matches the moved rows');
});
