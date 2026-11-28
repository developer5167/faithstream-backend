const db = require('../config/db');

exports.createAdvertiser = async (companyName, email, hash, phone) => {
  const res = await db.query(
    `INSERT INTO advertisers (company_name, email, password_hash, phone, email_verified)
     VALUES ($1,$2,$3,$4, TRUE)
     RETURNING id, company_name, email, phone, status, created_at, email_verified`,
    [companyName, email, hash, phone]
  );
  return res.rows[0];
};

exports.findByEmail = async (email) => {
  const res = await db.query(
    `SELECT * FROM advertisers WHERE email=$1`,
    [email]
  );
  return res.rows[0];
};

exports.findById = async (id) => {
  const res = await db.query(`SELECT * FROM advertisers WHERE id=$1`, [id]);
  return res.rows[0];
};

exports.updatePassword = async (advertiserId, hash) => {
  await db.query(
    `UPDATE advertisers SET password_hash = $2, updated_at = NOW() WHERE id = $1`,
    [advertiserId, hash]
  );
};
