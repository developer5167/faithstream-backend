const { Pool } = require('pg');
require('./env');

// TLS for both connection styles (see config/dbSsl.js). Before, the DB_*
// branch had no ssl option at all, so production connected unencrypted.
const ssl = require('./dbSsl').pgSsl();

const poolConfig = process.env.DATABASE_URL
  ? { connectionString: process.env.DATABASE_URL, ssl }
  : {
      host: process.env.DB_HOST,
      port: process.env.DB_PORT,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      ssl,
    };

const pool = new Pool(poolConfig);
const initDb = async () => {
  const client = await pool.connect();
  try {
    await client.query('SELECT NOW()');
    console.log('Database connected successfully');
  } catch (err) {
    console.error('Database connection error', err.stack);
  } finally {
    client.release();
  }
};
initDb();
module.exports = pool;
