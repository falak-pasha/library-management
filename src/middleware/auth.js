import { HttpError } from '../errors.js';

/** Blocks any request that is not from a logged-in staff member. */
export function requireAuth(req, res, next) {
  if (req.session && req.session.user) return next();
  next(new HttpError(401, 'Please log in'));
}

/** Allows only the listed staff roles (e.g. deletes need a Librarian or Administrator). */
export const requireRole = (...roles) => (req, res, next) => {
  const role = req.session?.user?.role;
  if (role && roles.includes(role)) return next();
  next(new HttpError(403, `Only ${roles.join(' / ')} staff can do this`));
};

export const MANAGERS = ['Librarian', 'Administrator'];

/**
 * Very small in-memory brute-force guard for the login route:
 * 5 failed attempts per email+IP locks that pair for 15 minutes.
 */
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000, MAX_FAILS = 5;

export function loginGuard(key) {
  const now = Date.now();
  const rec = attempts.get(key);
  if (rec && now - rec.first > WINDOW_MS) attempts.delete(key);
  const cur = attempts.get(key);
  return {
    blocked: !!cur && cur.count >= MAX_FAILS,
    fail() {
      const r = attempts.get(key) || { count: 0, first: now };
      r.count += 1;
      attempts.set(key, r);
    },
    reset() { attempts.delete(key); },
  };
}
