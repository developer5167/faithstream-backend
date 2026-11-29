const db = require('../config/db');

exports.getMonthlyArtistStreams = async (month) => {
  const res = await db.query(
    `
    SELECT s.artist_user_id, COUNT(st.id) AS streams
    FROM streams st
    JOIN songs s ON s.id = st.song_id
    WHERE to_char(st.played_at, 'YYYY-MM') = $1
    GROUP BY s.artist_user_id
    `,
    [month]
  );

  return res.rows;
};

exports.getTotalStreamsForMonth = async (month) => {
  const res = await db.query(
    `
    SELECT COUNT(*) AS total
    FROM streams
    WHERE to_char(played_at, 'YYYY-MM') = $1
    `,
    [month]
  );

  return parseInt(res.rows[0].total);
};

exports.getArtistMonthlySummary = async (artistUserId, month) => {
  const res = await db.query(
    `
    SELECT
      s.id          AS song_id,
      s.title       AS song_title,
      COUNT(st.id)  AS stream_count
    FROM streams st
    JOIN songs s ON s.id = st.song_id
    WHERE s.artist_user_id = $1
      AND ($2::TEXT IS NULL OR to_char(st.played_at, 'YYYY-MM') = $2)
    GROUP BY s.id, s.title
    ORDER BY stream_count DESC
    `,
    [artistUserId, month || null]
  );
  return res.rows;
};

// Revenue actually received that month (payments ledger), not the current
// state of subscriptions: renewals and expiries no longer erase revenue.
exports.getMonthlyRevenue = (month) => require('./payment.repo').getSubscriptionRevenue(month);

/**
 * Bulk insert counted plays from the plays stream. event_id is the stream
 * entry id: re-delivered plays are skipped. played_at is stored as UTC
 * wall-clock time, like the monthly revenue buckets.
 * @param {{id: string, songId: string, userId: string, duration: number, at: number}[]} plays
 */
exports.insertPlays = async (plays) => {
  if (plays.length === 0) return 0;
  const { rowCount } = await db.query(
    `INSERT INTO streams (event_id, song_id, user_id, duration_seconds, played_at)
     SELECT e, s, u, d, to_timestamp(t / 1000.0) AT TIME ZONE 'UTC'
     FROM unnest($1::text[], $2::uuid[], $3::uuid[], $4::int[], $5::bigint[]) AS x(e, s, u, d, t)
     ON CONFLICT (event_id) DO NOTHING`,
    [plays.map((p) => p.id), plays.map((p) => p.songId), plays.map((p) => p.userId),
     plays.map((p) => p.duration), plays.map((p) => p.at)]
  );
  return rowCount;
};
