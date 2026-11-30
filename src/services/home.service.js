const albumRepo = require('../repositories/album.repo');
const songRepo = require('../repositories/song.repo');
const artistRepo = require('../repositories/artist.repo');
const recentlyPlayedRepo = require('../repositories/recentlyPlayed.repo');
const followRepo = require('../repositories/follow.repo');
const redisClient = require('../config/redis');
const logger = require('../config/logger');

/** Value from Redis, or computed and cached for `seconds`. Cache errors never fail the request. */
async function cached(key, seconds, compute) {
  try {
    const hit = await redisClient.get(key);
    if (hit) return JSON.parse(hit);
  } catch (err) {
    logger.error('[Redis] Home feed cache get error', { err });
  }
  const value = await compute();
  try {
    await redisClient.set(key, JSON.stringify(value), { EX: seconds });
  } catch (err) {
    logger.error('[Redis] Home feed cache set error', { err });
  }
  return value;
}

/**
 * Home feed. The shared sections (same for everyone, including the 30-day
 * trending query over recent plays) are computed once per 5 minutes for all
 * users; only the personal sections are per user. Before, every user's
 * first visit recomputed everything, which exhausted the database pool
 * under load.
 */
exports.getHomeFeed = async (userId = null) => {
  const [shared, personal] = await Promise.all([
    cached('home_feed:shared', 300, async () => {
      const [albums, trending, topPlayed, topArtists, topPlayedArtists] = await Promise.all([
        albumRepo.getRecentApproved(10),
        songRepo.getPopularSongs(10), // trending (30 days)
        songRepo.getTopPlayedSongs(10), // most played (all time)
        followRepo.getTopArtistsByFollowers(10),
        artistRepo.getTopArtistsByStreams(10),
      ]);
      return { albums, trending_songs: trending, top_played_songs: topPlayed, top_artists: topArtists, top_played_artists: topPlayedArtists };
    }),
    userId
      ? cached(`home_feed:user:${userId}`, 60, async () => {
          const [recentlyPlayed, followedArtists] = await Promise.all([
            recentlyPlayedRepo.getRecentlyPlayed(userId, 10),
            followRepo.getFollowedArtists(userId, 10),
          ]);
          return { recentlyPlayed, followed_artists: followedArtists };
        })
      : { recentlyPlayed: [], followed_artists: [] },
  ]);
  return { ...shared, ...personal };
};
