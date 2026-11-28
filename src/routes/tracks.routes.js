const express = require('express');
const router = express.Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const albumTracks = require('../controllers/album.controller');
const authMiddleware = require('../middlewares/auth.middleware');
router.use(authMiddleware);

router.get('/:albumId', validate(schemas.tracks.albumId), albumTracks.getAlbumTracksForUser);


module.exports = router;
