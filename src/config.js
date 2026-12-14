// Loads settings from .env (never printed, never committed).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(ROOT, '.env'), quiet: true });

function num(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`Setting ${name} in .env must be a number`);
  return n;
}

export const config = {
  root: ROOT,
  port: num('PORT', 3000),
  isProduction: process.env.NODE_ENV === 'production',
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: num('DB_PORT', 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME || 'library_management',
    // MySQL's default login method (caching_sha2_password) needs an encrypted connection.
    // The local server uses self-generated certificates, so they are not CA-verified;
    // set DB_SSL=verify with a trusted certificate for a remote server, or DB_SSL=off to disable.
    ...(process.env.DB_SSL === 'off' ? {}
      : { ssl: { rejectUnauthorized: process.env.DB_SSL === 'verify' } }),
  },
  sessionSecret: process.env.SESSION_SECRET || '',
  library: {
    loanDays: num('LOAN_DAYS', 14),
    finePerDay: num('FINE_PER_DAY', 5),
    // Maximum books a member may hold at once, by membership type.
    loanLimits: { Student: 3, Faculty: 10, Public: 2 },
    // Members whose unpaid fines reach this amount cannot borrow.
    fineBlockThreshold: num('FINE_BLOCK_THRESHOLD', 100),
    reservationDays: 30,
  },
};

/** Fails fast with a helpful message (without revealing any secret values). */
export function assertConfig() {
  const problems = [];
  if (!process.env.DB_PASSWORD) problems.push('DB_PASSWORD is empty in .env');
  if (config.sessionSecret.length < 32) problems.push('SESSION_SECRET in .env must be at least 32 characters');
  if (problems.length) {
    throw new Error('Configuration problem:\n  - ' + problems.join('\n  - ') +
      '\nSee .env.example and README.md ("Setup").');
  }
}
