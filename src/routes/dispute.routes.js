const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/dispute.controller');
const auth = require('../middlewares/auth.middleware');
const admin = require('../middlewares/admin.middleware');
const { audit } = require('../middlewares/audit.middleware');

router.get('/admin', auth, admin, controller.getDisputes);
router.post('/admin/resolve', auth, admin, validate(schemas.dispute.resolve), audit('DISPUTE_RESOLVED', { target: 'dispute', id: (req) => req.body.dispute_id }), controller.resolveDispute);
module.exports = router;
