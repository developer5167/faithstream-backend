const express = require('express');
const router = express.Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const followController = require('../controllers/follow.controller');
const authMiddleware = require('../middlewares/auth.middleware');

// All follow routes require authentication
router.use(authMiddleware);

router.post('/:artistId', validate(schemas.follow.artistId), followController.followArtist);
router.delete('/:artistId', validate(schemas.follow.artistId), followController.unfollowArtist);
router.get('/:artistId/check', validate(schemas.follow.artistId), followController.checkFollowing);
router.get('/top', validate(schemas.follow.top), followController.getTopArtists);

module.exports = router;
