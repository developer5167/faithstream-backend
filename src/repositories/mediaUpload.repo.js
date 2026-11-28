const db = require('../config/db');

exports.record = async ({ s3Key, uploaderId, uploaderType, uploadType, contentType }) => {
  await db.query(
    `INSERT INTO media_uploads (s3_key, uploader_id, uploader_type, upload_type, content_type)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (s3_key) DO NOTHING`,
    [s3Key, uploaderId, uploaderType, uploadType, contentType]
  );
};

exports.findByKeys = async (keys) => {
  if (!keys.length) return [];
  const res = await db.query(`SELECT * FROM media_uploads WHERE s3_key = ANY($1)`, [keys]);
  return res.rows;
};
