const userRepo = require('../repositories/user.repo');

// Admin rights are re-checked in the database on every request, not trusted from the token.
module.exports = async (req, res, next) => {
  if (!(await userRepo.isAdmin(req.user.id))) {
    return res.status(403).json({ error: 'Admin only' });
  }
  next();
};
