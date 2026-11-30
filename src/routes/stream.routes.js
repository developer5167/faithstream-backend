const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/stream.controller');
const auth = require('../middlewares/auth.middleware');
const subscription = require('../middlewares/subscription.middleware');

// Everyone signed in; free users get FREE_PLAYS_PER_SONG_PER_DAY per song (service).
router.get('/:songId/url', auth, validate(schemas.stream.songId), controller.getStreamUrl);
// Offline downloads: subscribers only.
router.get('/:songId/download-url', auth, subscription, validate(schemas.stream.songId), controller.getDownloadUrl);
router.get('/:songId/hls.m3u8', validate(schemas.stream.hls), controller.getHlsPlaylist);
router.get('/:songId/check-limit', auth, validate(schemas.stream.songId), controller.checkPlayLimit);
router.post('/log', auth, validate(schemas.stream.log), controller.logStream);
router.post('/log-played', auth, validate(schemas.stream.logPlayed), controller.logRecentlyPlayed);

module.exports = router;
