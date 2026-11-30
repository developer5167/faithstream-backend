const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/complaint.controller');
const auth = require('../middlewares/auth.middleware');
const admin = require('../middlewares/admin.middleware');
const { audit } = require('../middlewares/audit.middleware');

// user reports a song
router.post('/', auth, validate(schemas.complaint.create), controller.createComplaint);

// user views their own complaints
router.get('/my', auth, controller.getMyComplaints);

// admin views complaints
router.get('/admin', auth, admin, controller.getComplaints);

// admin searches songs to find reported content
router.get('/admin/search-songs', auth, admin, validate(schemas.complaint.searchSongs), controller.searchSongs);

// admin links a song to a complaint
router.post('/admin/link-content', auth, admin, validate(schemas.complaint.linkContent), audit('COMPLAINT_LINKED', { target: 'complaint', id: (req) => req.body.complaint_id }), controller.linkContent);
// admin resolves complaint
router.post('/admin/resolve', auth, admin, validate(schemas.complaint.resolve), audit('COMPLAINT_RESOLVED', { target: 'complaint', id: (req) => req.body.complaint_id }), controller.resolveComplaint);
module.exports = router;
