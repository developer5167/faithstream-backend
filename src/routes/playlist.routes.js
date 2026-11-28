const express = require('express');
const router = express.Router();
const { validate } = require('../middlewares/validate');
const schemas = require('../validators/requests');
const playlistController = require('../controllers/playlist.controller');
const authMiddleware = require('../middlewares/auth.middleware');

// All routes require authentication
router.use(authMiddleware);

// GET /playlists - Get all playlists
router.get('/', playlistController.getPlaylists);

// GET /playlists/:id - Get playlist by ID
router.get('/:id', validate(schemas.playlist.byId), playlistController.getPlaylistById);

// POST /playlists - Create playlist
router.post('/', validate(schemas.playlist.create), playlistController.createPlaylist);

// PUT /playlists/:id - Update playlist
router.put('/:id', validate(schemas.playlist.update), playlistController.updatePlaylist);

// DELETE /playlists/:id - Delete playlist
router.delete('/:id', validate(schemas.playlist.byId), playlistController.deletePlaylist);

// POST /playlists/:id/songs - Add song to playlist
router.post('/:id/songs', validate(schemas.playlist.addSong), playlistController.addSongToPlaylist);

// DELETE /playlists/:id/songs/:songId - Remove song from playlist
router.delete('/:id/songs/:songId', validate(schemas.playlist.removeSong), playlistController.removeSongFromPlaylist);

module.exports = router;
