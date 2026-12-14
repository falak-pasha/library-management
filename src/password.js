// Password hashing with Node's built-in scrypt (a memory-hard KDF, OWASP-recommended).
// Stored format:  scrypt$N$r$p$<salt base64>$<hash base64>
// Each password gets its own random 16-byte salt; plain passwords are never stored.
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const N = 2 ** 15, R = 8, P = 1, KEYLEN = 64;
const MAXMEM = 64 * 1024 * 1024;

export async function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(plain.normalize('NFKC'), salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM });
  return ['scrypt', N, R, P, salt.toString('base64'), hash.toString('base64')].join('$');
}

export async function verifyPassword(plain, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(String(plain).normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length,
    { N: Number(n), r: Number(r), p: Number(p), maxmem: MAXMEM });
  return crypto.timingSafeEqual(actual, expected);   // constant-time comparison
}

// Used when the email is unknown, so a failed login takes the same time either way.
let dummyHash;
export async function dummyVerify(plain) {
  dummyHash ??= await hashPassword('dummy-password-for-timing-1');
  await verifyPassword(plain, dummyHash);
  return false;
}
