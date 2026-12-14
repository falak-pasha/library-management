// MySQL connection pool and helpers. Every query uses ? placeholders, so
// user input is always escaped by the driver and never concatenated into SQL.
import mysql from 'mysql2/promise';
import { config } from './config.js';

export const pool = mysql.createPool({
  ...config.db,
  waitForConnections: true,
  connectionLimit: 10,
  dateStrings: true,      // DATE columns come back as 'YYYY-MM-DD' (no timezone shifts)
  decimalNumbers: true,   // DECIMAL columns come back as JS numbers
  multipleStatements: false,
});

/** Run one parameterized statement and return its rows (or result header). */
export async function query(sql, params = [], conn = pool) {
  const [rows] = await conn.query(sql, params);
  return rows;
}

/** Return the first row, or null. */
export async function queryOne(sql, params = [], conn = pool) {
  const rows = await query(sql, params, conn);
  return rows[0] ?? null;
}

/**
 * Run fn(conn) inside a transaction: COMMIT if it succeeds, ROLLBACK if it
 * throws, so a half-finished issue/return can never be saved.
 */
export async function withTransaction(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try { await conn.rollback(); } catch { /* connection already broken */ }
    throw err;
  } finally {
    conn.release();
  }
}
