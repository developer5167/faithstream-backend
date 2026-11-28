const { Pool } = require('pg');
require('./env');

// DB_SSL=disable for local/CI databases without SSL. Default keeps SSL on.
// TODO(phase 2): verify the server certificate (rejectUnauthorized: true + CA).
const ssl = process.env.DB_SSL === 'disable' ? false : { rejectUnauthorized: false };

const poolConfig = process.env.DATABASE_URL
  ? {
      connectionString: process.env.DATABASE_URL,
      // Supabase external connections usually require SSL
      ssl,
    }
  : {
      host: process.env.DB_HOST,
      port: process.env.DB_PORT,
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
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
