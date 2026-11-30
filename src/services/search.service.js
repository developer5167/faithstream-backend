const searchRepo = require('../repositories/search.repo');
const redisClient = require('../config/redis');
const logger = require('../config/logger');

class SearchService {
  async performSearch(query) {
    const rawQuery = query.toLowerCase().trim();
    const cacheKey = `search:${rawQuery}`;

    // 1. Check Redis Cache
    try {
      const cached = await redisClient.get(cacheKey);
      if (cached) return JSON.parse(cached);
    } catch (err) {
      logger.error('[Redis] Search cache read error', { err: err });
    }

    const [artistRows, albumRows, songRows] = await Promise.all([
      searchRepo.searchArtists(rawQuery),
      searchRepo.searchAlbums(rawQuery),
      searchRepo.searchSongs(rawQuery),
    ]);

    // Map the database output to camelCase objects for the Flutter frontend
    const results = {
      songs: songRows.map(song => ({
        id: song.id,
        title: song.title,
        cover_image_url: song.image,
        audio_original_url: song.audio_original_url,
        audio_processed_url: song.audio_processed_url,
        genre: song.genre,
        language: song.language,
        status: song.status,
        lyrics: song.lyrics,
        description: song.description,
        artist_display_name: song.display_artist,
        artist_user_id: song.artist_user_id,
        album_title: song.album_title,
        album_id: song.album_id,
        stream_count: song.stream_count
      })),

      albums: albumRows.map(album => ({
        id: album.id,
        title: album.title,
        coverImageUrl: album.cover_image_url,
        releaseDate: album.release_date,
        status: album.status,
        displayArtist: album.display_artist,
        artistId: album.artist_user_id
      })),

      artists: artistRows.map(artist => ({
        id: artist.id,
        name: artist.name,
        profilePicUrl: artist.profile_pic_url,
        bio: artist.bio,
        role: artist.role,
        createdAt: artist.created_at,
        total_streams: artist.total_streams
      }))
    };

    // 2. Cache for 10 minutes (before, the function returned above this, so nothing was ever cached)
    try {
      await redisClient.set(cacheKey, JSON.stringify(results), { EX: 600 });
    } catch (err) {
      logger.error('[Redis] Search cache write error', { err: err });
    }

    return results;
  }
}

module.exports = new SearchService();
