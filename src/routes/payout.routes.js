const router     = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/payout.controller');
const auth       = require('../middlewares/auth.middleware');
const artist     = require('../middlewares/artist.middleware');
const { audit } = require('../middlewares/audit.middleware');

// All routes require authentication

// GET  /api/payouts/earnings         — wallet + monthly breakdown + request history
router.get('/earnings', auth, artist, controller.getEarnings);

// GET  /api/payouts/bank-details     — get saved bank / UPI info
router.get('/bank-details', auth, artist, controller.getBankDetails);

// POST /api/payouts/bank-details     — save / update bank / UPI info
router.post('/bank-details', auth, artist, validate(schemas.payout.bankDetails), audit('BANK_DETAILS_CHANGED', { target: 'user', id: (req) => req.user.id, actor: 'user' }), controller.saveBankDetails);
// POST /api/payouts/withdraw         — create a withdrawal request
router.post('/withdraw', auth, artist, validate(schemas.payout.withdraw), audit('WITHDRAWAL_REQUESTED', { target: 'user', id: (req) => req.user.id, actor: 'user' }), controller.requestWithdrawal);
// GET  /api/payouts/requests         — artist's own payout request history
router.get('/requests', auth, artist, controller.getMyPayoutRequests);

module.exports = router;
