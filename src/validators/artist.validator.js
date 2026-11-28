const { AppError } = require('../utils/errors');
exports.validateArtist = ({ artist_name }) => {
  if (!artist_name || typeof artist_name !== 'string' || artist_name.trim().length === 0) {
    throw new AppError('Artist name is required');
  }
  if (artist_name.length > 100) {
    throw new AppError('Artist name must be 100 characters or less');
  }
};
