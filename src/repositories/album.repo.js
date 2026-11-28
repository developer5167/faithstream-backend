const db = require('../config/db');
const { AppError } = require('../utils/errors');

exports.create = async (data) => {
  const res = await db.query(
    `INSERT INTO albums
     (artist_user_id, title, description, language, release_type, cover_image_url)
     VALUES ($1,$2,$3,$4,$5,$6)
     RETURNING *`,
    [
      data.artist_user_id,
      data.title,
      data.description,
      data.language,
      data.release_type,
      data.cover_image_url
    ]
  );
  return res.rows[0];
};

exports.findByArtist = async (artistId) => {
  const res = await db.query(
    `SELECT * FROM albums WHERE artist_user_id=$1 ORDER BY created_at DESC`,
    [artistId]
  );
  return res.rows;
};

exports.findPublicByArtist = async (artistId) => {
  try{
  const res = await db.query(
    `SELECT a.*,
            u.name as artist_name,
            ap.artist_name as artist_display_name
     FROM albums a
     JOIN users u ON u.id = a.artist_user_id
     LEFT JOIN artist_profiles ap ON ap.user_id = a.artist_user_id
     WHERE a.artist_user_id=$1 AND a.status='APPROVED' 
     ORDER BY a.created_at DESC`,
    [artistId]
  );
  return res.rows;
}catch(error){
  console.log(error);
}
};

exports.findPending = async () => {
  const res = await db.query(
    `SELECT
       a.*,
       u.name                  AS artist_name,
       u.profile_pic_url       AS artist_profile_pic,
       ap.artist_name          AS artist_display_name,
       COALESCE(
         (
           SELECT json_agg(
             json_build_object(
               'id',                s.id,
               'title',             s.title,
               'track_number',      s.track_number,
               'genre',             s.genre,
               'audio_original_url',s.audio_original_url,
               'audio_processed_url',s.audio_processed_url,
               'cover_image_url',   s.cover_image_url,
               'status',            s.status
             ) ORDER BY s.track_number ASC
           )
           FROM songs s
           WHERE s.album_id = a.id
         ),
         '[]'::json
       ) AS songs
     FROM albums a
     JOIN users u ON u.id = a.artist_user_id
     LEFT JOIN artist_profiles ap ON ap.user_id = a.artist_user_id
     WHERE a.status = 'PENDING'
     ORDER BY a.created_at DESC`
  );
  return res.rows;
};


exports.updateStatus = async (albumId, status) => {
 console.log('Updating album status:', { albumId, status });
  await db.query(
    `UPDATE albums SET status=$2 WHERE id=$1`,
    [albumId, status]
  );
};

exports.reject = async (albumId, reason) => {
  await db.query(
    `UPDATE albums SET status='REJECTED' WHERE id=$1`,
    [albumId]
  );
};

exports.findFullDetailsById = async (albumId) => {
  const res = await db.query(
    `SELECT a.*,
            u.name as artist_name,
            ap.artist_name as artist_display_name
     FROM albums a
     JOIN users u ON u.id = a.artist_user_id
     LEFT JOIN artist_profiles ap ON ap.user_id = a.artist_user_id
     WHERE a.id = $1 AND a.status = 'APPROVED'`,
    [albumId]
  );
  return res.rows[0];
};

exports.findById = async (albumId) => {
  const res = await db.query(
    `SELECT * FROM albums WHERE id=$1`,
    [albumId]
  );
  return res.rows[0];
};

exports.delete = async (albumId) => {
  await db.query(`DELETE FROM albums WHERE id=$1`, [albumId]);
};


exports.update = async (albumId, data) => {
  const fields = [];
  const values = [];
  let paramCount = 1;

  if (data.cover_image_url !== undefined) {
    fields.push(`cover_image_url = $${paramCount}`);
    values.push(data.cover_image_url);
    paramCount++;
  }

  if (data.title !== undefined) {
    fields.push(`title = $${paramCount}`);
    values.push(data.title);
    paramCount++;
  }

  if (data.description !== undefined) {
    fields.push(`description = $${paramCount}`);
    values.push(data.description);
    paramCount++;
  }

  if (fields.length === 0) {
    throw new AppError('No fields to update');
  }

  values.push(albumId);
  const query = `UPDATE albums SET ${fields.join(', ')} WHERE id = $${paramCount} RETURNING *`;
  
  const res = await db.query(query, values);
  return res.rows[0];
};

exports.getRecentApproved = async (limit = 10) => {
  const res = await db.query(
    `SELECT 
       a.id, 
       a.title, 
       a.description,
       a.cover_image_url as image,
       a.release_type,
       a.language,
       a.created_at,
       u.name as artist_name,
       ap.artist_name as artist_display_name
     FROM albums a
     JOIN users u ON u.id = a.artist_user_id
     LEFT JOIN artist_profiles ap ON ap.user_id = a.artist_user_id
     WHERE a.status = 'APPROVED'
     ORDER BY a.created_at DESC
     LIMIT $1`,
    [limit]
  );
  return res.rows;
};

exports.findDraftsOlderThan = async (days) => {
  const res = await db.query(
    `SELECT * FROM albums 
     WHERE status = 'DRAFT' 
     AND created_at < NOW() - ($1 * INTERVAL '1 day')`,
    [days]
  );
  return res.rows;
};
