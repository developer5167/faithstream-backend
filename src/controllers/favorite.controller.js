const favoriteService = require('../services/favorite.service');
const { publicMessage, statusOf } = require('../utils/errors');
const logger = require('../config/logger');

class FavoriteController {
  // GET /favorites - Get all user favorites
  async getFavorites(req, res) {
    try {
      const userId = req.user.id;
      const favorites = await favoriteService.getUserFavorites(userId);

      res.json({
        success: true,
        favorites: favorites,
        message: 'Favorites retrieved successfully'
      });
    } catch (error) {
      logger.error('Error getting favorites', { err: error });
      res.status(statusOf(error, 500)).json({
        success: false,
        message: 'Failed to get favorites',
        error: publicMessage(error)
      });
    }
  }

  // GET /favorites/:songId/check - Check if song is favorited
  async checkFavorite(req, res) {
    try {
      const userId = req.user.id;
      const { songId } = req.params;

      const isFavorite = await favoriteService.isFavorite(userId, songId);

      res.json({
        success: true,
        is_favorite: isFavorite
      });
    } catch (error) {
      logger.error('Error checking favorite', { err: error });
      res.status(statusOf(error, 500)).json({
        success: false,
        message: 'Failed to check favorite status',
        error: publicMessage(error)
      });
    }
  }

  // POST /favorites - Add song to favorites
  async addFavorite(req, res) {
    try {
      const userId = req.user.id;
      const { song_id } = req.body;

      if (!song_id) {
        return res.status(400).json({
          success: false,
          message: 'song_id is required'
        });
      }

      await favoriteService.addFavorite(userId, song_id);

      res.status(201).json({
        success: true,
        message: 'Song added to favorites'
      });
    } catch (error) {
      logger.error('Error adding favorite', { err: error });
      res.status(statusOf(error, 500)).json({
        success: false,
        message: publicMessage(error, 'Failed to add favorite'),
        error: publicMessage(error)
      });
    }
  }

  // DELETE /favorites/:songId - Remove song from favorites
  async removeFavorite(req, res) {
    try {
      const userId = req.user.id;
      const { songId } = req.params;

      await favoriteService.removeFavorite(userId, songId);

      res.json({
        success: true,
        message: 'Song removed from favorites'
      });
    } catch (error) {
      logger.error('Error removing favorite', { err: error });
      res.status(statusOf(error, 500)).json({
        success: false,
        message: publicMessage(error, 'Failed to remove favorite'),
        error: publicMessage(error)
      });
    }
  }

  // --- Artist Favorites Endpoints ---

  // GET /favorites/artists - Get all favorite artists
  async getFavoriteArtists(req, res) {
    try {
      const userId = req.user.id;
      const artists = await favoriteService.getUserFavoriteArtists(userId);

      res.json({
        success: true,
        artists: artists
      });
    } catch (error) {
      logger.error('Error getting favorite artists', { err: error });
      res.status(statusOf(error, 500)).json({
        success: false,
        message: 'Failed to get favorite artists',
        error: publicMessage(error)
      });
    }
  }

  // GET /favorites/artist/:artistId/check
  async checkFavoriteArtist(req, res) {
    try {
      const userId = req.user.id;
      const { artistId } = req.params;
      const isFavorite = await favoriteService.isFavoriteArtist(userId, artistId);
      res.json({ success: true, is_favorite: isFavorite });
    } catch (error) {
      logger.error('Error checking favorite artist', { err: error });
      res.status(statusOf(error, 500)).json({ success: false, message: 'Failed to check favorite status', error: publicMessage(error) });
    }
  }

  // POST /favorites/artist/:artistId
  async addFavoriteArtist(req, res) {
    try {
      const userId = req.user.id;
      const { artistId } = req.params;
      await favoriteService.addFavoriteArtist(userId, artistId);
      res.status(201).json({ success: true, message: 'Artist added to favorites' });
    } catch (error) {
      logger.error('Error adding favorite artist', { err: error });
      res.status(statusOf(error, 500)).json({ success: false, message: publicMessage(error, 'Failed to add favorite artist'), error: publicMessage(error) });
    }
  }

  // DELETE /favorites/artist/:artistId
  async removeFavoriteArtist(req, res) {
    try {
      const userId = req.user.id;
      const { artistId } = req.params;
      await favoriteService.removeFavoriteArtist(userId, artistId);
      res.json({ success: true, message: 'Artist removed from favorites' });
    } catch (error) {
      logger.error('Error removing favorite artist', { err: error });
      res.status(statusOf(error, 500)).json({ success: false, message: publicMessage(error, 'Failed to remove favorite artist'), error: publicMessage(error) });
    }
  }

  // --- Album Favorites Endpoints ---

  // GET /favorites/albums - Get all favorite albums
  async getFavoriteAlbums(req, res) {
    try {
      const userId = req.user.id;
      const albums = await favoriteService.getUserFavoriteAlbums(userId);

      res.json({
        success: true,
        albums: albums
      });
    } catch (error) {
      logger.error('Error getting favorite albums', { err: error });
      res.status(statusOf(error, 500)).json({
        success: false,
        message: 'Failed to get favorite albums',
        error: publicMessage(error)
      });
    }
  }

  // GET /favorites/album/:albumId/check
  async checkFavoriteAlbum(req, res) {
    try {
      const userId = req.user.id;
      const { albumId } = req.params;
      const isFavorite = await favoriteService.isFavoriteAlbum(userId, albumId);
      res.json({ success: true, is_favorite: isFavorite });
    } catch (error) {
      logger.error('Error checking favorite album', { err: error });
      res.status(statusOf(error, 500)).json({ success: false, message: 'Failed to check favorite status', error: publicMessage(error) });
    }
  }

  // POST /favorites/album/:albumId
  async addFavoriteAlbum(req, res) {
    try {
      const userId = req.user.id;
      const { albumId } = req.params;
      await favoriteService.addFavoriteAlbum(userId, albumId);
      res.status(201).json({ success: true, message: 'Album added to favorites' });
    } catch (error) {
      logger.error('Error adding favorite album', { err: error });
      res.status(statusOf(error, 500)).json({ success: false, message: publicMessage(error, 'Failed to add favorite album'), error: publicMessage(error) });
    }
  }

  // DELETE /favorites/album/:albumId
  async removeFavoriteAlbum(req, res) {
    try {
      const userId = req.user.id;
      const { albumId } = req.params;
      await favoriteService.removeFavoriteAlbum(userId, albumId);
      res.json({ success: true, message: 'Album removed from favorites' });
    } catch (error) {
      logger.error('Error removing favorite album', { err: error });
      res.status(statusOf(error, 500)).json({ success: false, message: publicMessage(error, 'Failed to remove favorite album'), error: publicMessage(error) });
    }
  }
}

module.exports = new FavoriteController();
