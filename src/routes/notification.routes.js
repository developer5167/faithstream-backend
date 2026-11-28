const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const ctrl = require('../controllers/notification.controller');
const auth = require('../middlewares/auth.middleware');

router.post('/register-token', auth, validate(schemas.notification.registerToken), ctrl.registerToken);
router.post('/test', auth, ctrl.sendTestNotification);

router.get('/', auth, validate(schemas.notification.list), ctrl.getNotifications);
router.patch('/mark-all-read', auth, ctrl.markAllAsRead);
router.patch('/:id/read', auth, validate(schemas.notification.byId), ctrl.markAsRead);

module.exports = router;
