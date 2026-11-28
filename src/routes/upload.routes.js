const router = require('express').Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const controller = require('../controllers/upload.controller');
const auth = require('../middlewares/auth.middleware');
const advertiserAuth = require('../middlewares/advertiser_auth.middleware');
const { uploadLimiter } = require('../middlewares/rateLimiter');
const jwtUtil = require('../utils/jwt.util');

// Generate presigned URL for file upload (protected route)
// We verify the JWT signature first, THEN decide which auth middleware to run
// based on the `type` claim in the verified payload.
// Previously this was done by decoding Base64 WITHOUT verifying the signature — 
// which allowed an attacker to forge `"type":"advertiser"` in the JWT payload.
router.post('/presigned-url', uploadLimiter, async (req, res, next) => {
    // 🛡️ SECURITY: Find the token in either the header (Mobile App) or HttpOnly cookies (Web Portals)
    const authHeader = req.headers.authorization;
    let token = authHeader?.split(' ')[1];

    if (!token) {
        // Fallback to cookies for Advertiser/Admin portals
        token = req.cookies?.advertiser_token || req.cookies?.token;
    }

    if (!token) {
        return res.status(401).json({ error: 'Authentication required' });
    }

    // Advertiser and user tokens are signed with different keys: route to the
    // middleware whose key verifies it (that middleware then checks it fully).
    try {
        jwtUtil.verifyAdvertiser(token);
        return advertiserAuth(req, res, next);
    } catch {
        return auth(req, res, next);
    }
}, validate(schemas.upload.presign), controller.getPresignedUrl);

module.exports = router;

