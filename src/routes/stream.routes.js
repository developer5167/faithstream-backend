const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/stream.controller');
const auth = require('../middlewares/auth.middleware');
const subscription = require('../middlewares/subscription.middleware');

router.get('/:songId/url', auth, subscription, validate(schemas.stream.songId), controller.getStreamUrl);
router.get('/:songId/hls.m3u8', validate(schemas.stream.hls), controller.getHlsPlaylist);
router.get('/:songId/check-limit', auth, validate(schemas.stream.songId), controller.checkPlayLimit);
router.post('/log', auth, validate(schemas.stream.log), controller.logStream);
router.post('/log-played', auth, validate(schemas.stream.logPlayed), controller.logRecentlyPlayed);

module.exports = router;
