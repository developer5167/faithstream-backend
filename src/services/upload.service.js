const s3Util = require('../utils/s3.util');
const { AppError } = require('../utils/errors');

const MB = 1024 * 1024;
// Largest file S3 will accept per upload type.
const MAX_UPLOAD_BYTES = {
  song_audio: 200 * MB,
  admin_upload: 200 * MB,
  album_cover: 10 * MB,
  song_cover: 10 * MB,
  artist_profile: 10 * MB,
  user_profile: 10 * MB,
  ad_image: 10 * MB,
  artist_selfie_video: 15 * MB,
  ad_video: 50 * MB,
};
const DEFAULT_MAX_BYTES = 10 * MB;
exports.MAX_UPLOAD_BYTES = MAX_UPLOAD_BYTES;

/**
 * Generate presigned URL for file upload
 * @param {Object} params - Upload parameters
 * @param {string} params.fileName - Original file name
 * @param {string} params.contentType - File content type
 * @param {string} params.uploadType - Type of upload (album_cover, song_cover, etc.)
 * @param {string} params.userId - ID of the user uploading
 * @param {string} params.resourceId - ID of the resource (optional)
 * @param {string} params.userRole - Role of the user
 * @returns {Object} - Object containing upload URL and S3 key
 */
exports.generatePresignedUrl = ({ fileName, contentType, uploadType, userId, resourceId, userRole }) => {
  const fileExtension = fileName.split('.').pop().toLowerCase();

  // Validate file type for audio
  if (uploadType === 'song_audio') {
    const allowedAudioTypes = ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/flac'];
    const allowedAudioExts = ['mp3', 'wav', 'flac'];
    if (!allowedAudioTypes.includes(contentType) || !allowedAudioExts.includes(fileExtension)) {
      throw new AppError('Invalid file type. Only MP3, WAV, and FLAC audio files are allowed.');
    }
  }
  
  // Validate file type for images
  else if (uploadType === 'album_cover' || uploadType === 'song_cover' || uploadType === 'artist_profile' || uploadType === 'user_profile' || uploadType === 'ad_image') {
    const allowedImageTypes = ['image/jpeg', 'image/png', 'image/jpg', 'image/webp'];
    const allowedImageExts = ['jpeg', 'jpg', 'png', 'webp'];
    if (!allowedImageTypes.includes(contentType) || !allowedImageExts.includes(fileExtension)) {
      throw new AppError('Invalid file type. Only JPEG, PNG, and WebP images are allowed.');
    }
  }

  // Validate file type for videos
  else if (uploadType === 'artist_selfie_video' || uploadType === 'ad_video') {
    const allowedVideoTypes = ['video/mp4', 'video/quicktime', 'video/x-msvideo'];
    const allowedVideoExts = ['mp4', 'mov', 'avi'];
    if (!allowedVideoTypes.includes(contentType) || !allowedVideoExts.includes(fileExtension)) {
      throw new AppError('Invalid file type. Only MP4, MOV, and AVI video files are allowed.');
    }
  }

  // Generate S3 key with proper folder structure
  const s3Key = s3Util.generateS3Key({
    uploadType,
    userId,
    resourceId,
    fileName,
    userRole
  });

  // Presigned POST: S3 itself enforces the size limit and content type.
  const maxBytes = MAX_UPLOAD_BYTES[uploadType] || DEFAULT_MAX_BYTES;
  const upload = s3Util.getPresignedPost(s3Key, contentType, maxBytes);

  // Generate the public URL (without query params)
  const publicUrl = `https://${process.env.AWS_BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/${s3Key}`;

  return {
    upload,     // { url, fields }: POST multipart/form-data, file last
    s3Key,
    publicUrl,
    maxBytes,
  };
};
