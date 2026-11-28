const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/supportTicket.controller');
const auth = require('../middlewares/auth.middleware');
const admin = require('../middlewares/admin.middleware');

// User endpoints
router.post('/', auth, validate(schemas.supportTicket.create), controller.createTicket);
router.get('/my', auth, controller.getMyTickets);

// Admin endpoints
router.get('/admin', auth, admin, controller.getOpenTickets);
router.post('/admin/reply', auth, admin, validate(schemas.supportTicket.reply), controller.replyToTicket);

module.exports = router;
