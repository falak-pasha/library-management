import { config, assertConfig } from './src/config.js';
import { pool } from './src/db.js';
import { createApp } from './src/app.js';

try {
  assertConfig();
  // Fail early with a clear message if MySQL is unreachable or the login is wrong.
  const conn = await pool.getConnection();
  await conn.ping();
  const [[{ n }]] = await conn.query(
    'SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = ? AND table_name = ?',
    [config.db.database, 'staff_accounts']);
  conn.release();
  if (!n) console.warn('WARNING: table staff_accounts is missing - run "npm run db:migrate" before logging in.');
} catch (err) {
  console.error('Startup failed:', err.code === 'ER_ACCESS_DENIED_ERROR'
    ? 'MySQL rejected the username/password in .env' : err.message);
  process.exit(1);
}

const server = createApp().listen(config.port, '127.0.0.1', () => {
  console.log(`Library Management System running at http://localhost:${config.port}`);
});

const shutdown = () => server.close(() => pool.end().then(() => process.exit(0)));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
