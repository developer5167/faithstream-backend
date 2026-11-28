const express = require('express');
const router = express.Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const artistController = require('../controllers/artist.controller');
const authMiddleware = require('../middlewares/auth.middleware');
router.use(authMiddleware);

router.get('/:artistId', validate(schemas.verifiedArtist.artistId), artistController.getVerifiedArtistById);
router.get('/:artistId/songs', validate(schemas.verifiedArtist.artistId), artistController.getArtistSongs);
router.get('/:artistId/albums', validate(schemas.verifiedArtist.artistId), artistController.getArtistAlbums);


module.exports = router;
