const albumService = require('../services/album.service');
const albumRepo = require('../repositories/album.repo');
const logger = require('../config/logger');

const MAX_DRAFT_AGE_DAYS = 7;

/** Delete draft albums older than a week (songs and media included). Safe to re-run. */
module.exports = async function runDraftCleanup() {
  const oldDrafts = await albumRepo.findDraftsOlderThan(MAX_DRAFT_AGE_DAYS);
  let failed = 0;
  for (const album of oldDrafts) {
    try {
      // rejectAlbum already deletes the songs and their S3 objects.
      await albumService.rejectAlbum(album.id, `Automatic cleanup: Draft expired after ${MAX_DRAFT_AGE_DAYS} days.`, null);
    } catch (err) {
      failed++;
      logger.error('[DraftCleanup] Failed to delete draft album', { albumId: album.id, error: err.message });
    }
  }
  logger.info(`[DraftCleanup] ${oldDrafts.length - failed} of ${oldDrafts.length} expired draft(s) removed`);
  return { removed: oldDrafts.length - failed, failed };
};
