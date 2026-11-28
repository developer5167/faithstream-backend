const router = require('express').Router();
const { requireOwnedMedia } = require('../middlewares/ownedMedia.middleware');
const userRepo = require('../repositories/user.repo');

const profileMedia = requireOwnedMedia(['profile_pic_url'], {
  loadCurrent: (req) => userRepo.findById(req.user.id),
});
const userController = require('../controllers/user.controller');
const auth = require('../middlewares/auth.middleware');

// Get user profile
router.get('/profile', auth, userController.getProfile);

// Update user profile
router.put('/profile', auth, profileMedia, userController.updateProfile);

// Delete account (App Store required)
router.delete('/profile', auth, userController.deleteAccount);

module.exports = router;
