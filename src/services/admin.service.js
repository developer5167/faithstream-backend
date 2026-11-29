const adminActionRepo = require('../repositories/adminAction.repo');
const userRepo = require('../repositories/user.repo');

/** Admin dashboard reads. */
exports.getDashboardStats = () => adminActionRepo.getStats();
exports.getAuditLogs = () => adminActionRepo.getAuditLogs();
exports.getVerifiedArtists = () => userRepo.getVerifiedArtists();
