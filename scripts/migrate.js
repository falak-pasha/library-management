// Applies sql/03_staff_accounts.sql. Additive only: as a safety net this script
// refuses to run any statement other than USE / CREATE TABLE IF NOT EXISTS.
import fs from 'node:fs/promises';
import path from 'node:path';
import { config, assertConfig } from '../src/config.js';
import { pool } from '../src/db.js';

const FILE = path.join(config.root, 'sql', '03_staff_accounts.sql');

try {
  assertConfig();
  const sql = (await fs.readFile(FILE, 'utf8')).replace(/--.*$/gm, '');
  const statements = sql.split(';').map((s) => s.trim()).filter(Boolean);
  for (const stmt of statements) {
    if (!/^(USE\s+\w+|CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s)/i.test(stmt)) {
      throw new Error(`Refusing to run a non-additive statement: ${stmt.slice(0, 60)}...`);
    }
  }
  const before = (await pool.query(
    'SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ? AND table_name = ?',
    [config.db.database, 'staff_accounts']))[0][0].n;
  for (const stmt of statements) await pool.query(stmt);
  console.log(before ? 'staff_accounts already existed - nothing changed.' : 'Created table staff_accounts.');
  const [cols] = await pool.query(
    `SELECT column_name AS col, column_type AS type, column_key AS \`key\`
       FROM information_schema.columns WHERE table_schema = ? AND table_name = 'staff_accounts' ORDER BY ordinal_position`,
    [config.db.database]);
  console.table(cols);
} catch (err) {
  console.error('Migration failed:', err.code === 'ER_ACCESS_DENIED_ERROR' ? 'MySQL rejected the login in .env' : err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
