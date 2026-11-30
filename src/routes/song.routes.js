const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const { requireOwnedMedia, current } = require('../middlewares/ownedMedia.middleware');

const songMedia = requireOwnedMedia(['audio_original_url', 'cover_image_url']);
const songMediaUpdate = requireOwnedMedia(['audio_original_url', 'cover_image_url'], {
  loadCurrent: current.song,
});
const controller = require('../controllers/song.controller');
const auth = require('../middlewares/auth.middleware');
const artist = require('../middlewares/artist.middleware');
const admin = require('../middlewares/admin.middleware');
const { audit } = require('../middlewares/audit.middleware');

// artist
router.post('/', auth, artist, validate(schemas.song.create), songMedia, controller.createSong);
router.get('/my', auth, artist, controller.getMySongs);
router.get('/:id', auth, validate(schemas.song.byId), controller.getSongById);
router.patch('/:id', auth, artist, validate(schemas.song.update), songMediaUpdate, controller.updateSong);

// admin
router.get('/admin/pending', auth, admin, controller.getPendingSongs);
router.get('/admin/pending/individual', auth, admin, controller.getPendingIndividualSongs);
router.get('/admin/pending/album', auth, admin, controller.getPendingAlbumSongs);
router.post('/admin/approve', auth, admin, validate(schemas.song.approve), audit('SONG_APPROVED', { target: 'song', id: (req) => req.body.songId }), controller.approveSong);
router.post('/admin/reject', auth, admin, validate(schemas.song.reject), audit('SONG_REJECTED', { target: 'song', id: (req) => req.body.songId }), controller.rejectSong);
router.post('/admin/create-for-artist', auth, admin, validate(schemas.song.createForArtist), songMedia, audit('SONG_CREATED_FOR_ARTIST', { target: 'song' }), controller.createSongOnBehalfOfArtist);
module.exports = router;
