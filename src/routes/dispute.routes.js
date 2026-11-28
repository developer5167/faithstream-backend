const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/dispute.controller');
const auth = require('../middlewares/auth.middleware');
const admin = require('../middlewares/admin.middleware');

router.get('/admin', auth, admin, controller.getDisputes);
router.post('/admin/resolve', auth, admin, validate(schemas.dispute.resolve), controller.resolveDispute);

module.exports = router;
