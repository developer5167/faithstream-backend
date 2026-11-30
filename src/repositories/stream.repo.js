const db = require('../config/db');

exports.getMonthlyArtistStreams = async (month) => {
  const res = await db.query(
    `
    SELECT s.artist_user_id, COUNT(st.id) AS streams
    FROM streams st
    JOIN songs s ON s.id = st.song_id
    WHERE st.played_at >= to_date($1, 'YYYY-MM') AND st.played_at < to_date($1, 'YYYY-MM') + interval '1 month'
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
    WHERE played_at >= to_date($1, 'YYYY-MM') AND played_at < to_date($1, 'YYYY-MM') + interval '1 month'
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
      AND ($2::TEXT IS NULL OR (st.played_at >= to_date($2, 'YYYY-MM') AND st.played_at < to_date($2, 'YYYY-MM') + interval '1 month'))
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
  // songs.play_count is updated in the same statement, from the rows
  // actually inserted (re-delivered plays add nothing).
  const { rows: [{ inserted }] } = await db.query(
    `WITH ins AS (
       INSERT INTO streams (event_id, song_id, user_id, duration_seconds, played_at)
       SELECT e, s, u, d, to_timestamp(t / 1000.0) AT TIME ZONE 'UTC'
       FROM unnest($1::text[], $2::uuid[], $3::uuid[], $4::int[], $5::bigint[]) AS x(e, s, u, d, t)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING song_id
     ), counted AS (
       UPDATE songs SET play_count = play_count + c.n
       FROM (SELECT song_id, count(*) AS n FROM ins GROUP BY song_id) c
       WHERE songs.id = c.song_id
     )
     SELECT count(*)::int AS inserted FROM ins`,
    [plays.map((p) => p.id), plays.map((p) => p.songId), plays.map((p) => p.userId),
     plays.map((p) => p.duration), plays.map((p) => p.at)]
  );
  return inserted;
};
