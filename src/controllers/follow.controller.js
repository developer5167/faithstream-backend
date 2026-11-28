const followService = require('../services/follow.service');
const { sendError } = require('../utils/errors');

exports.followArtist = async (req, res) => {
  try {
    const followerId = req.user.id;
    const { artistId } = req.params;
    await followService.followArtist(followerId, artistId);
    res.json({ message: 'Followed successfully' });
  } catch (error) {
    sendError(res, error);
  }
};

exports.unfollowArtist = async (req, res) => {
  try {
    const followerId = req.user.id;
    const { artistId } = req.params;
    await followService.unfollowArtist(followerId, artistId);
    res.json({ message: 'Unfollowed successfully' });
  } catch (error) {
    sendError(res, error);
  }
};

exports.checkFollowing = async (req, res) => {
  try {
    const followerId = req.user.id;
    const { artistId } = req.params;
    const isFollowing = await followService.isFollowing(followerId, artistId);
    res.json({ isFollowing });
  } catch (error) {
    sendError(res, error);
  }
};

exports.getTopArtists = async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 10;
    const topArtists = await followService.getTopArtists(limit);
    res.json(topArtists);
  } catch (error) {
    sendError(res, error);
  }
};
