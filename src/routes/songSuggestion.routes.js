const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/songSuggestion.controller');
const auth = require('../middlewares/auth.middleware');
const admin = require('../middlewares/admin.middleware');
const { audit } = require('../middlewares/audit.middleware');

// Public route for users to suggest songs
router.post('/', validate(schemas.songSuggestion.create), controller.createSuggestion);

// Admin-only routes to manage suggestions
router.get('/', auth, admin, controller.getSuggestions);
router.delete('/:id', auth, admin, validate(schemas.songSuggestion.byId), audit('SONG_SUGGESTION_DELETED', { target: 'song_suggestion', id: (req) => req.params.id }), controller.deleteSuggestion);
module.exports = router;
