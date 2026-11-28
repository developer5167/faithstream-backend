const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const { requireOwnedMedia } = require('../middlewares/ownedMedia.middleware');
const albumRepo = require('../repositories/album.repo');

const albumMedia = requireOwnedMedia(['cover_image_url']);
const albumMediaUpdate = requireOwnedMedia(['cover_image_url'], {
  loadCurrent: (req) => albumRepo.findById(req.params.id),
});
const controller = require('../controllers/album.controller');
const auth = require('../middlewares/auth.middleware');
const artist = require('../middlewares/artist.middleware');
const admin = require('../middlewares/admin.middleware');

// artist
router.post('/', auth, artist, validate(schemas.album.create), albumMedia, controller.createAlbum);
router.get('/my', auth, artist, controller.getMyAlbums);
router.get('/:id', auth, validate(schemas.album.byId), controller.getAlbumDetails);
router.patch('/:id', auth, artist, validate(schemas.album.update), albumMediaUpdate, controller.updateAlbum);
router.post('/submit', auth, artist, validate(schemas.album.submit), controller.submitAlbum);

// admin
router.get('/admin/pending', auth, admin, controller.getPendingAlbums);
router.get('/admin/:albumId/tracks', auth, admin, validate(schemas.album.tracks), controller.getAlbumTracks);
router.post('/admin/approve', auth, admin, validate(schemas.album.approve), controller.approveAlbum);
router.post('/admin/reject', auth, admin, validate(schemas.album.reject), controller.rejectAlbum);
router.post('/admin/create-for-artist', auth, admin, validate(schemas.album.createForArtist), albumMedia, controller.createAlbumOnBehalfOfArtist);
router.post('/admin/submit-for-artist', auth, admin, validate(schemas.album.submitForArtist), controller.submitAlbumOnBehalfOfArtist);
router.patch('/admin/:id', auth, admin, validate(schemas.album.update), albumMediaUpdate, controller.updateAlbumByAdmin);

module.exports = router;
