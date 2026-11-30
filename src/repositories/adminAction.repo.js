const db = require('../config/db');

/** Appends one audit record (the table refuses updates and deletes). */
exports.insert = async ({ actorId, actorType, action, targetType, targetId, description, metadata, ip, requestId }) => {
  await db.query(
    `INSERT INTO admin_actions
       (actor_id, actor_type, action_type, target_type, target_id, description, metadata, ip, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [actorId || null, actorType, action, targetType || null, targetId == null ? null : String(targetId),
     description || null, metadata || {}, ip || null, requestId || null]
  );
};

exports.getAuditLogs = async ({ limit = 500, actorId, targetType, targetId } = {}) => {
  const res = await db.query(
    `SELECT aa.id, aa.action_type, aa.actor_type, aa.actor_id, aa.target_type, aa.target_id,
            aa.description, aa.metadata, host(aa.ip) AS ip, aa.request_id, aa.created_at,
            u.name AS admin_name, u.email AS admin_email
     FROM admin_actions aa
     LEFT JOIN users u ON u.id = aa.actor_id
     WHERE ($2::uuid IS NULL OR aa.actor_id = $2)
       AND ($3::text IS NULL OR aa.target_type = $3)
       AND ($4::text IS NULL OR aa.target_id = $4)
     ORDER BY aa.created_at DESC
     LIMIT $1`,
    [limit, actorId || null, targetType || null, targetId == null ? null : String(targetId)]
  );
  return res.rows;
};

exports.getStats = async () => {
  const result = await db.query(`
    SELECT
      (SELECT COUNT(*) FROM artist_profiles WHERE verification_status = 'REQUESTED') AS pending_artists,
      (SELECT COUNT(*) FROM songs WHERE status = 'DRAFT') AS pending_songs,
      (SELECT COUNT(*) FROM albums WHERE status = 'DRAFT') AS pending_albums,
      (SELECT COUNT(*) FROM complaints WHERE status = 'OPEN') AS open_complaints
  `);

  return result.rows[0];
};
