const fs = require('fs');
const { pipeline } = require('stream/promises');
const {
  S3Client,
  GetObjectCommand,
  PutObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { createPresignedPost } = require('@aws-sdk/s3-presigned-post');
require('../config/env');

// AWS SDK v3 (v2 reached end of support in September 2025).
// Created on first use so tests can set AWS_* before anything connects.
let client;
const s3 = () => {
  if (!client) {
    client = new S3Client({
      region: process.env.AWS_REGION,
      credentials: process.env.AWS_ACCESS_KEY
        ? { accessKeyId: process.env.AWS_ACCESS_KEY, secretAccessKey: process.env.AWS_SECRET_KEY }
        : undefined, // fall back to the default chain (instance role, env, profile)
    });
  }
  return client;
};
const bucket = () => process.env.AWS_BUCKET;

/** Time-limited GET URL. 24 h so a queued Flutter playlist doesn't expire mid-queue. */
exports.getSignedUrl = (key, expiresIn = 60 * 60 * 24) =>
  getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn });

exports.getObjectAsString = async (key) => {
  const data = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  return data.Body.transformToString('utf-8');
};

/** Stream an object to a local file. */
exports.downloadToFile = async (key, localPath) => {
  const data = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  await pipeline(data.Body, fs.createWriteStream(localPath));
};

/** Upload a local file (streamed; S3 needs the length up front). */
exports.uploadFile = async (localPath, key, contentType) => {
  await s3().send(new PutObjectCommand({
    Bucket: bucket(),
    Key: key,
    Body: fs.createReadStream(localPath),
    ContentLength: fs.statSync(localPath).size,
    ContentType: contentType,
  }));
  return key;
};

const { mediaPrefix: envPrefix, appEnv } = require('../config/appEnv');
const logger = require('../config/logger');
const bucketUrlBase = () => `https://${process.env.AWS_BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/`;

// Only user media lives under these folders. Deletion helpers refuse
// anything else (database backups, other environments, typos).
const MEDIA_FOLDERS = ['songs', 'albums', 'ads', 'profiles', 'admin', 'general'];
exports.isMediaKey = (key) =>
  typeof key === 'string' &&
  !key.includes('..') &&
  MEDIA_FOLDERS.some((f) => key.startsWith(`${envPrefix()}/${f}/`));

/** S3 key for a URL in our bucket, or null for anything else. */
exports.keyFromUrl = (url) => {
  if (typeof url !== 'string') return null;
  const base = bucketUrlBase();
  if (!url.startsWith(base)) return null;
  const key = decodeURIComponent(url.slice(base.length).split('?')[0]);
  return key || null;
};

exports.publicUrlForKey = (key) => `${bucketUrlBase()}${key}`;

/**
 * Songs store either a full bucket URL or a bare key. Returns the key, or
 * null for a URL that isn't in our bucket.
 */
exports.toKey = (urlOrKey) => {
  if (typeof urlOrKey !== 'string' || !urlOrKey) return null;
  if (/^https?:\/\//i.test(urlOrKey)) return exports.keyFromUrl(urlOrKey);
  return urlOrKey;
};

/** Delete a media object by key. Non-media keys are refused, not deleted. */
exports.deleteMediaKey = async (key) => {
  if (!exports.isMediaKey(key)) {
    logger.warn(`[S3 Util] Refusing to delete non-media key: ${key}`);
    return false;
  }
  await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
  return true;
};

/**
 * Delete an object from S3 using its full public URL
 * @param {string} url - The full public URL of the S3 object
 */
exports.deleteFromS3ByUrl = async (url) => {
  if (!url) return;
  try {
    const key = exports.keyFromUrl(url);
    if (!key) {
      logger.info(`[S3 Util] URL ${url} is not from standard bucket format. Skipping.`);
      return;
    }
    if (await exports.deleteMediaKey(key)) logger.info(`[S3 Util] Deleted Object: ${key}`);
  } catch (err) {
    logger.error(`[S3 Util] Error deleting ${url} from S3`, { err: err });
  }
};

/**
 * Presigned POST for browser/app uploads. Unlike a presigned PUT, the signed
 * policy is enforced by S3: the file must be between 1 byte and maxBytes,
 * must be sent with exactly this Content-Type, and lands only at this key.
 *
 * Client: POST multipart/form-data to `url` with every entry of `fields`
 * first, then the file as the last field named "file".
 */
exports.getPresignedPost = (key, contentType, maxBytes, expiresSeconds = 300) =>
  createPresignedPost(s3(), {
    Bucket: bucket(),
    Key: key, // also added to the policy as an exact-match condition
    Expires: expiresSeconds,
    Fields: {
      'Content-Type': contentType,
      'Content-Disposition': 'inline',
    },
    Conditions: [
      ['content-length-range', 1, maxBytes],
      ['eq', '$Content-Type', contentType],
      ['eq', '$Content-Disposition', 'inline'],
    ],
  });

/**
 * Generate S3 key with proper folder structure
 * @param {Object} params - Parameters for generating the key
 * @param {string} params.uploadType - Type of upload (album, song, artist_profile, user_profile)
 * @param {string} params.userId - ID of the user uploading
 * @param {string} params.resourceId - ID of the resource (album_id, song_id, etc.)
 * @param {string} params.fileName - Original file name
 * @param {string} params.userRole - Role of the user (ADMIN, ARTIST, USER)
 * @returns {string} - S3 key with proper folder structure
 */
exports.generateS3Key = ({ uploadType, userId, resourceId, fileName, userRole }) => {
  const timestamp = Date.now();
  const fileExtension = fileName.split('.').pop();
  
  // development/, staging/ or live/ (see config/appEnv.js)
  const prefix = envPrefix();
  
  let keyPath = '';

  switch (uploadType) {
    case "album_cover":
      // {env}/albums/{albumId}/album_cover_{timestamp}.{ext}
      keyPath = `albums/${resourceId}/album_cover_${timestamp}.${fileExtension}`;
      break;
    
    case "song_audio":
      // {env}/songs/{songId}/audio_{timestamp}.{ext}
      keyPath = `songs/${resourceId}/audio_${timestamp}.${fileExtension}`;
      break;
    
    case "song_cover":
      // {env}/songs/{songId}/cover_{timestamp}.{ext}
      keyPath = `songs/${resourceId}/cover_${timestamp}.${fileExtension}`;
      break;
    
    case "artist_profile":
      // {env}/profiles/artist/{userId}/{filename}_{timestamp}.{ext}
      keyPath = `profiles/artist/${userId}/${fileName.split('.')[0]}_${timestamp}.${fileExtension}`;
      break;
    
    case "artist_selfie_video":
      // {env}/profiles/artist/{userId}/selfie_videos/selfie_video_${timestamp}.{ext}
      keyPath = `profiles/artist/${userId}/selfie_videos/selfie_video_${timestamp}.${fileExtension}`;
      break;
    
    case "user_profile":
      // {env}/profiles/user/{userId}/{filename}_{timestamp}.{ext}
      keyPath = `profiles/user/${userId}/${fileName.split('.')[0]}_${timestamp}.${fileExtension}`;
      break;
    
    case "admin_upload":
      // {env}/admin/{userId}/{filename}_{timestamp}.{ext}
      keyPath = `admin/${userId}/${fileName.split('.')[0]}_${timestamp}.${fileExtension}`;
      break;
    
    case "ad_image":
      // {env}/ads/images/{userId}/{filename}_{timestamp}.{ext}
      keyPath = `ads/images/${userId}/${fileName.split('.')[0]}_${timestamp}.${fileExtension}`;
      break;
    
    case "ad_video":
      // {env}/ads/videos/{userId}/{filename}_{timestamp}.{ext}
      keyPath = `ads/videos/${userId}/${fileName.split('.')[0]}_${timestamp}.${fileExtension}`;
      break;
    
    default:
      // {env}/general/{userRole}/{userId}/{filename}_{timestamp}.{ext}
      const role = (userRole || 'user').toLowerCase();
      keyPath = `general/${role}/${userId}/${fileName.split('.')[0]}_${timestamp}.${fileExtension}`;
      break;
  }

  return `${prefix}/${keyPath}`;
};

// One folder per deployment, so a staging backup can never be restored into production.
const backupPrefix = () => `backups/${appEnv()}/`;

/**
 * Upload a database backup file to S3
 * @param {string} filePath - Local path to the backup file
 * @param {string} fileName - Name of the file
 * @returns {Promise<string>} - The S3 key of the uploaded backup
 */
exports.uploadDatabaseBackup = (filePath, fileName) =>
  exports.uploadFile(filePath, `${backupPrefix()}${fileName}`, 'application/octet-stream');

/**
 * List all available database backups in S3
 * @returns {Promise<Array>} - Array of backup objects containing Key and LastModified
 */
exports.listDatabaseBackups = async () => {
  const data = await s3().send(new ListObjectsV2Command({ Bucket: bucket(), Prefix: backupPrefix() }));
  // Sort descending (newest first)
  const sortedFiles = (data.Contents || [])
    .filter(obj => obj.Key.endsWith('.backup'))
    .sort((a, b) => b.LastModified - a.LastModified);
    
  return sortedFiles;
};

/**
 * Download a database backup from S3
 * @param {string} key - S3 Key of the backup file
 * @param {string} destinationPath - Local path to save the downloaded file
 * @returns {Promise<void>}
 */
exports.downloadDatabaseBackup = (key, destinationPath) => exports.downloadToFile(key, destinationPath);
