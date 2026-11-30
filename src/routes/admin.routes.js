const router          = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller      = require('../controllers/admin.controller');
const albumController = require('../controllers/album.controller');
const artistController = require('../controllers/artist.controller');
const duplicateController = require('../controllers/duplicate_detection.controller');

const auth  = require('../middlewares/auth.middleware');
const admin = require('../middlewares/admin.middleware');
const { audit } = require('../middlewares/audit.middleware');

// ─── Dashboard & Audit ────────────────────────────────────────────────────────
router.get('/dashboard/stats', auth, admin, controller.dashboard);
router.get('/audit-logs',      auth, admin, controller.auditLogs);
router.get('/artists',         auth, admin, controller.getArtistList);

// ─── Earnings (all time records) ──────────────────────────────────────────────
router.get('/payouts',           auth, admin, controller.getPayouts);
router.post('/payouts/mark-paid', auth, admin, validate(schemas.admin.markPaid), audit('PAYOUT_MARKED_PAID', { target: 'artist_earning', id: (req) => req.body.payout_id }), controller.markPaid);
// ─── Monthly Calculation ──────────────────────────────────────────────────────
// POST body: { "month": "2026-02" }
router.post('/payouts/trigger', auth, admin, validate(schemas.admin.payoutTrigger), audit('PAYOUTS_CALCULATED', { target: 'month', id: (req) => req.body.month }), controller.triggerMonthlyPayout);
// ─── Payout Dashboard Stats ───────────────────────────────────────────────────
router.get('/payouts/dashboard', auth, admin, controller.getPayoutDashboard);

// ─── Withdrawal Requests ──────────────────────────────────────────────────────
// GET  ?status=PENDING|PROCESSING|COMPLETED|FAILED
router.get('/payouts/requests', auth, admin, validate(schemas.admin.payoutRequests), controller.getAllPayoutRequests);
// POST /api/admin/payouts/requests/:id/approve
router.post('/payouts/requests/:id/approve', auth, admin, validate(schemas.admin.approvePayoutRequest), audit('PAYOUT_APPROVED', { target: 'payout_request', id: (req) => req.params.id }), controller.approvePayoutRequest);
// ─── Verified Artists Management ─────────────────────────────────────────────
router.get('/verified-artists', auth, admin, validate(schemas.admin.verifiedArtists), artistController.getVerifiedArtists);
router.get('/verified-artists/:artistId', auth, admin, validate(schemas.admin.verifiedArtist), artistController.getVerifiedArtistById);

// ─── Album Management ─────────────────────────────────────────────────────────
router.post('/albums/submit-for-artist', auth, admin, validate(schemas.admin.submitAlbumForArtist), audit('ALBUM_SUBMITTED_FOR_ARTIST', { target: 'album', id: (req) => req.body.album_id }), albumController.submitAlbumOnBehalfOfArtist);
// ─── Artist Account Creation by Admin (fast-track, bypasses verification) ────
router.post('/artists/create', auth, admin, validate(schemas.admin.createArtist), audit('ARTIST_ACCOUNT_CREATED', { target: 'user' }), controller.createArtistAccount);
// ─── Duplicate Song Management ───────────────────────────────────────────────
router.get('/songs/potential-duplicates', auth, admin, duplicateController.getPotentialDuplicates);
router.post('/songs/merge', auth, admin, validate(schemas.admin.mergeSongs), audit('SONGS_MERGED', { target: 'song', id: (req) => req.body.master_id }), duplicateController.mergeSongs);
// ─── App Configuration Management ───────────────────────────────────────────
const adminConfigCtrl = require('../controllers/adminConfig.controller');
router.get('/app-configs', auth, admin, adminConfigCtrl.getAllAppConfigs);
router.put('/app-config', auth, admin, validate(schemas.admin.updateAppConfig), audit('APP_CONFIG_UPDATED', { target: 'app_config', id: (req) => req.body.key }), adminConfigCtrl.updateAppConfig);
module.exports = router;


