const searchService = require('../services/search.service');
const { sendError } = require('../utils/errors');
const logger = require('../config/logger');

exports.searchAll = async (req, res) => {
  try {
    const { q } = req.query;
    if (!q || q.trim() === '') {
      return res.json({
        songs: [],
        albums: [],
        artists: []
      });
    }

    const results = await searchService.performSearch(q);
    res.json(results);
  } catch (error) {
    logger.error('Search error', { err: error });
    sendError(res, error);
  }
};
