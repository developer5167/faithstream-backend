const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const { requireOwnedMedia, current } = require('../middlewares/ownedMedia.middleware');

const applicationMedia = requireOwnedMedia(['govt_id_url', 'selfie_video_url'], {
  loadCurrent: current.artistProfile,
});
const artistController = require('../controllers/artist.controller');
const auth = require('../middlewares/auth.middleware');
const admin = require('../middlewares/admin.middleware');
const { audit } = require('../middlewares/audit.middleware');

// user → request artist access
router.post('/request', auth, validate(schemas.artist.request), applicationMedia, artistController.requestArtist);

// user → check artist status
router.get('/status', auth, artistController.getArtistStatus);

// user → get artist dashboard stats (songs, albums, streams, earnings)
router.get('/dashboard-stats', auth, artistController.getDashboardStats);
router.get('/:id', auth, validate(schemas.artist.byId), artistController.getArtistProfile);

// admin → view artist requests
router.get('/admin/requests', auth, admin, artistController.getArtistRequests);

// admin → approve artist
router.post('/admin/approve', auth, admin, validate(schemas.artist.approve), audit('ARTIST_APPROVED', { target: 'user', id: (req) => req.body.artistId }), artistController.approveArtist);
// admin → reject artist
router.post('/admin/reject', auth, admin, validate(schemas.artist.reject), audit('ARTIST_REJECTED', { target: 'user', id: (req) => req.body.artistId }), artistController.rejectArtist);
// admin → get verified artists
router.get('/admin/verified', auth, admin, validate(schemas.artist.verified), artistController.getVerifiedArtists);

// admin → get verified artist by id
router.get('/admin/verified/:artistId', auth, admin, validate(schemas.artist.byArtistId), artistController.getVerifiedArtistById);

// admin → get supporting links for an artist profile
router.get('/admin/supporting-links/:artistId', auth, admin, validate(schemas.artist.byArtistId), artistController.getSupportingLinks);

// admin → get supporting links by user id
router.get('/admin/supporting-links/user/:userId', auth, admin, validate(schemas.artist.byUserId), artistController.getSupportingLinksByUserId);

module.exports = router;
