const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/search.controller');
const optionalAuth = require('../middlewares/optionalAuth.middleware');

// Public search endpoint - finds songs, albums, and artists based on query
router.get('/', optionalAuth, validate(schemas.search), controller.searchAll);

module.exports = router;
