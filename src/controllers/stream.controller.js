const streamService = require('../services/stream.service');
const sessionService = require('../services/session.service');
const jwtUtil = require('../utils/jwt.util');
const { sendError, statusOf } = require('../utils/errors');
const logger = require('../config/logger');

exports.getStreamUrl = async (req, res) => {
  const url = await streamService.getStreamUrl(
    req.params.songId,
    req.user.id,
    req.user.sessionId
  );
  res.json({ url });
};

exports.getDownloadUrl = async (req, res) => {
  res.json({ url: await streamService.getDownloadUrl(req.params.songId) });
};

exports.getHlsPlaylist = async (req, res) => {
  try {
    const { songId } = req.params;
    const { token } = req.query;

    if (!token) return res.status(401).json({ error: 'Missing playback token' });

    // Playback token in the query string (the player can't send headers):
    // only valid for this song, and dies with the session that requested it.
    const decoded = jwtUtil.verifyHls(token, songId);
    if (await sessionService.isSessionRevoked(decoded.sessionId)) {
      return res.status(401).json({ error: 'Session has been revoked' });
    }

    const m3u8Content = await streamService.getHlsPlaylist(songId, decoded.id);
    
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.send(m3u8Content);
  } catch (err) {
    sendError(res, err);
  }
};

exports.logStream = async (req, res) => {
  try {
    // Flutter sends 'duration_listened' (in seconds)
    const duration = parseInt(req.body.duration_listened ?? req.body.duration ?? 0, 10);
    const songId = req.body.song_id;
    const userId = req.user.id;
    
    if (!songId || !userId) {
       return res.status(400).json({ error: 'Missing required fields' });
    }

    // No database write on the request: counted plays go to a Redis Stream
    // and the worker inserts them in batches (src/workers/playRecorder.js).
    // Only plays that pass the server-side checks reach the payout counts.
    const verdict = await streamService.logPlay(userId, songId, duration);
    res.json({ ok: true, counted: verdict === 'counted' });
  } catch (error) {
    logger.error('Play logging error', { err: error });
    res.status(statusOf(error, 500)).json({ error: 'Internal Server Error' });
  }
};

exports.logRecentlyPlayed = async (req, res) => {
  await streamService.logRecentlyPlayed(req.body.song_id, req.user.id);
  res.json({ ok: true });
};

exports.checkPlayLimit = async (req, res) => {
  res.json(await streamService.checkFreePlayLimit(req.user.id, req.params.songId));
};
