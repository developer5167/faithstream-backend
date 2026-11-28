
const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/redirect.controller');

router.get('/song/:id', validate(schemas.redirect.byId), controller.shareSong);
router.get('/album/:id', validate(schemas.redirect.byId), controller.shareAlbum);
router.get('/artist/:id', validate(schemas.redirect.byId), controller.shareArtist);

module.exports = router;
