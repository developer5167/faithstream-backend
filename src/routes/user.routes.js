const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const { requireOwnedMedia, current } = require('../middlewares/ownedMedia.middleware');

const profileMedia = requireOwnedMedia(['profile_pic_url'], {
  loadCurrent: current.user,
});
const userController = require('../controllers/user.controller');
const auth = require('../middlewares/auth.middleware');
const { audit } = require('../middlewares/audit.middleware');

// Get user profile
router.get('/profile', auth, userController.getProfile);

// Update user profile
router.put('/profile', auth, validate(schemas.user.updateProfile), profileMedia, userController.updateProfile);

// Delete account (App Store required)
router.delete('/profile', auth, audit('ACCOUNT_DELETED', { target: 'user', id: (req) => req.user.id, actor: 'user' }), userController.deleteAccount);
module.exports = router;
