const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const { requireOwnedMedia } = require('../middlewares/ownedMedia.middleware');

// The S3 key (deleted by the ad cleanup job) is derived from the verified media_url.
const adMedia = requireOwnedMedia(['media_url'], { keyField: 's3_key' });
const controller = require('../controllers/ad.controller');
const auth = require('../middlewares/auth.middleware');
const advertiserAuth = require('../middlewares/advertiser_auth.middleware');
const admin = require('../middlewares/admin.middleware');
const { audit } = require('../middlewares/audit.middleware');

// Public or User fetching ads
router.get('/next', validate(schemas.ad.next), controller.getNextAd);
// Allowing tracking with or without auth (if without auth, need to handle tracking without user_id)
// We'll enforce auth for now since the app requires login for most actions
router.post('/track', auth, validate(schemas.ad.track), controller.trackAdEvent);

// Advertiser Dashboard
// Advertiser Dashboard
router.post('/', advertiserAuth, validate(schemas.ad.create), adMedia, controller.createAd);
router.get('/my', advertiserAuth, controller.getMyAds);
router.get('/my/dashboard', advertiserAuth, controller.getDashboardStats);
router.get('/my/:id', advertiserAuth, validate(schemas.ad.byId), controller.getAdDetails);
router.patch('/my/:id/pause', advertiserAuth, validate(schemas.ad.byId), controller.pauseAd);
router.patch('/my/:id/resume', advertiserAuth, validate(schemas.ad.byId), controller.resumeAd);
router.delete('/my/:id', advertiserAuth, validate(schemas.ad.byId), controller.deleteAd);

// Admin Actions
router.get('/admin/pending', auth, admin, controller.getPendingAds);
router.patch('/admin/:id/review', auth, admin, validate(schemas.ad.review), audit('AD_REVIEWED', { target: 'ad', id: (req) => req.params.id }), controller.reviewAd);
module.exports = router;
