// MySQL connection pool (mysql2/promise).
// Every query in this project goes through `query()` or a pooled connection,
// always with `?` placeholders: values are escaped by the driver, never
// concatenated into SQL (prevents SQL injection).
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  dateStrings: true,     // DATETIME comes back as 'YYYY-MM-DD HH:MM:SS' (no time-zone shifting)
  decimalNumbers: true,  // DECIMAL comes back as a JS number, not a string
});

// Run one parameterized statement and return the rows.
async function query(sql, params = []) {
  const [rows] = await pool.query(sql, params);
  return rows;
}

// Borrow one connection for several statements that must share a session
// (e.g. CALL proc(..., @out) followed by SELECT @out), then give it back.
async function withConnection(fn) {
  const conn = await pool.getConnection();
  try {
    return await fn(conn);
  } finally {
    conn.release();
  }
}

module.exports = { pool, query, withConnection };
