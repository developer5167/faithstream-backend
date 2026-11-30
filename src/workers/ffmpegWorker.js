/**
 * HLS transcoding worker (separate process: needs the ffmpeg binary).
 *   node src/workers/ffmpegWorker.js      (Dockerfile.ffmpeg)
 *
 * Takes jobs from the BullMQ "transcode" queue (src/queues enqueueTranscode).
 * A job only carries the song id; the audio key is read from the database,
 * so a job always transcodes the song's current upload. If the audio changes
 * while a job runs, its result is discarded (the newer upload has its own job).
 */
require('../config/env');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { Worker } = require('bullmq');
const pool = require('../config/db');
const songRepo = require('../repositories/song.repo');
const logger = require('../config/logger');
const s3Util = require('../utils/s3.util');
const { QUEUES, createConnection } = require('../queues');
const { mediaPrefix } = require('../config/appEnv');
const sentry = require('../config/sentry');
const { finalAttempt } = require('../queues');

const tmpRoot = () => process.env.HLS_TMP_DIR || path.join(__dirname, '../../tmp_hls');
const SEGMENT_SECONDS = 5;
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.aac']);

/** ffmpeg arguments (an argv array: nothing goes through a shell). */
function ffmpegArgs(inputPath, outDir) {
  return [
    '-y', '-nostdin', '-hide_banner', '-loglevel', 'error',
    '-i', inputPath,
    '-vn', '-codec:a', 'aac', '-b:a', '128k',
    '-f', 'hls', '-hls_time', String(SEGMENT_SECONDS), '-hls_playlist_type', 'vod',
    '-hls_segment_filename', path.join(outDir, 'segment_%03d.ts'),
    path.join(outDir, 'index.m3u8'),
  ];
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited ${code}: ${stderr.trim()}`))));
  });
}

async function transcode(job) {
  const { songId } = job.data;
  const song = await songRepo.getAudioSource(songId);
  if (!song || !song.audio_original_url) {
    logger.info(`[Transcode] Song ${songId} is gone or has no audio; nothing to do`);
    return { skipped: true };
  }

  const sourceKey = s3Util.toKey(song.audio_original_url);
  if (!sourceKey || !s3Util.isMediaKey(sourceKey)) {
    throw new Error(`Song ${songId} audio is not a media key in our bucket`);
  }

  const ext = path.extname(sourceKey).toLowerCase();
  fs.mkdirSync(tmpRoot(), { recursive: true });
  const workDir = fs.mkdtempSync(path.join(tmpRoot(), `${songId}-`));
  try {
    const input = path.join(workDir, `input${AUDIO_EXTS.has(ext) ? ext : '.audio'}`);
    await s3Util.downloadToFile(sourceKey, input);
    await job.updateProgress(20);

    const outDir = path.join(workDir, 'hls');
    fs.mkdirSync(outDir);
    await runFfmpeg(ffmpegArgs(input, outDir));
    await job.updateProgress(70);

    const folder = `${mediaPrefix()}/songs/${songId}/hls_${Date.now()}`;
    const files = fs.readdirSync(outDir).filter((f) => f.endsWith('.ts') || f.endsWith('.m3u8'));
    // Segments first, playlist last: a playlist is never visible before its segments.
    const ordered = [...files.filter((f) => f.endsWith('.ts')), 'index.m3u8'];
    for (const file of ordered) {
      const type = file.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/MP2T';
      await s3Util.uploadFile(path.join(outDir, file), `${folder}/${file}`, type);
    }

    const playlistKey = `${folder}/index.m3u8`;
    if (!(await songRepo.setProcessedAudio(songId, playlistKey, song.audio_original_url))) {
      logger.info(`[Transcode] Song ${songId} audio changed during the job; result discarded`);
      return { discarded: true };
    }
    logger.info(`[Transcode] Song ${songId} now streams from ${playlistKey} (${files.length} files)`);
    return { playlistKey, segments: files.length - 1 };
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

/** Start the transcode worker. Returns an async stop(). */
async function start() {
  const worker = new Worker(QUEUES.TRANSCODE, transcode, {
    connection: createConnection(),
    concurrency: Number(process.env.TRANSCODE_CONCURRENCY) || Math.max(1, Math.floor(os.cpus().length / 2)),
    lockDuration: 2 * 60_000,
    maxStalledCount: 2, // a deploy mid-job requeues it rather than failing it
  });
  worker.on('failed', (job, err) => {
    logger.error('[Transcode] Job failed', { songId: job?.data?.songId, attempt: job?.attemptsMade, err });
    if (finalAttempt(job)) sentry.capture(err, { job: 'transcode', songId: job?.data?.songId });
  });
  worker.on('error', (err) => logger.error('[Transcode] Worker error', { err }));
  logger.info('[Transcode] Worker started');
  return () => worker.close();
}

module.exports = { start, transcode, ffmpegArgs };

if (require.main === module) {
  logger.setService('transcoder');
  sentry.init('transcoder');
  const shutdown = require('../utils/shutdown');
  shutdown.installSignalHandlers();
  shutdown.onShutdown('database', () => pool.end());
  shutdown.onShutdown('redis', () => require('../config/redis').close());
  start()
    .then((stop) => shutdown.onShutdown('transcode worker', stop))
    .catch((err) => {
      logger.error('[Transcode] Failed to start', { error: err.message });
      process.exit(1);
    });
}
