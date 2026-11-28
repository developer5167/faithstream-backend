const router = require('express').Router();
const { requireOwnedMedia } = require('../middlewares/ownedMedia.middleware');
const songRepo = require('../repositories/song.repo');

const songMedia = requireOwnedMedia(['audio_original_url', 'cover_image_url']);
const songMediaUpdate = requireOwnedMedia(['audio_original_url', 'cover_image_url'], {
  loadCurrent: (req) => songRepo.getSongById(req.params.id),
});
const controller = require('../controllers/song.controller');
const auth = require('../middlewares/auth.middleware');
const artist = require('../middlewares/artist.middleware');
const admin = require('../middlewares/admin.middleware');

// artist
router.post('/', auth, artist, songMedia, controller.createSong);
router.get('/my', auth, artist, controller.getMySongs);
router.get('/:id', auth, controller.getSongById);
router.patch('/:id', auth, artist, songMediaUpdate, controller.updateSong);

// admin
router.get('/admin/pending', auth, admin, controller.getPendingSongs);
router.get('/admin/pending/individual', auth, admin, controller.getPendingIndividualSongs);
router.get('/admin/pending/album', auth, admin, controller.getPendingAlbumSongs);
router.post('/admin/approve', auth, admin, controller.approveSong);
router.post('/admin/reject', auth, admin, controller.rejectSong);
router.post('/admin/create-for-artist', auth, admin, songMedia, controller.createSongOnBehalfOfArtist);

module.exports = router;
