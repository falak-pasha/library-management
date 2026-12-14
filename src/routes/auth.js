import { Router } from 'express';
import { query, queryOne } from '../db.js';
import { ah, HttpError } from '../errors.js';
import * as v from '../validate.js';
import { hashPassword, verifyPassword, dummyVerify } from '../password.js';
import { requireAuth, loginGuard } from '../middleware/auth.js';

const r = Router();

r.post('/login', ah(async (req, res) => {
  const email = v.email(req.body?.email);
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password) throw new HttpError(400, 'password: is required');

  const guard = loginGuard(`${req.ip}|${email}`);
  if (guard.blocked) throw new HttpError(429, 'Too many failed attempts. Try again in 15 minutes.');

  const row = await queryOne(
    `SELECT s.staff_id, s.first_name, s.last_name, s.email, s.role, a.password_hash
       FROM staff s JOIN staff_accounts a ON a.staff_id = s.staff_id
      WHERE s.email = ?`, [email]);

  const ok = row ? await verifyPassword(password, row.password_hash) : await dummyVerify(password);
  if (!ok) {
    guard.fail();
    throw new HttpError(401, 'Invalid email or password');   // same message either way
  }
  guard.reset();

  const user = { staff_id: row.staff_id, name: `${row.first_name} ${row.last_name}`, email: row.email, role: row.role };
  // New session id on login prevents session-fixation attacks.
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'Could not start session' });
    req.session.user = user;
    req.session.save(() => res.json({ user }));
  });
}));

r.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('lms.sid');
    res.json({ ok: true });
  });
});

r.get('/me', requireAuth, (req, res) => res.json({ user: req.session.user }));

r.post('/change-password', requireAuth, ah(async (req, res) => {
  const current = typeof req.body?.current_password === 'string' ? req.body.current_password : '';
  const next = v.password(req.body?.new_password, 'new_password');
  const row = await queryOne('SELECT password_hash FROM staff_accounts WHERE staff_id = ?', [req.session.user.staff_id]);
  if (!row || !(await verifyPassword(current, row.password_hash))) throw new HttpError(400, 'Current password is incorrect');
  await query('UPDATE staff_accounts SET password_hash = ? WHERE staff_id = ?', [await hashPassword(next), req.session.user.staff_id]);
  res.json({ ok: true });
}));

export default r;
