// Staff list (all logged-in users) and login-account management (Administrators only).
import { Router } from 'express';
import { query, queryOne } from '../db.js';
import { ah, notFound, conflict } from '../errors.js';
import * as v from '../validate.js';
import { requireRole } from '../middleware/auth.js';
import { hashPassword } from '../password.js';

const r = Router();

r.get('/', ah(async (req, res) => {
  res.json(await query(
    `SELECT s.staff_id, s.first_name, s.last_name, s.email, s.role, s.hire_date,
            a.staff_id IS NOT NULL AS has_account, a.created_at AS account_created,
            (SELECT COUNT(*) FROM loans l WHERE l.issued_by = s.staff_id) AS loans_issued
       FROM staff s LEFT JOIN staff_accounts a ON a.staff_id = s.staff_id
      ORDER BY s.staff_id`));
}));

// PUT /api/staff/:id/account { password } - create or reset a staff login (hash only is stored)
r.put('/:id/account', requireRole('Administrator'), ah(async (req, res) => {
  const id = v.id(req.params.id);
  const pw = v.password(req.body?.password);
  const s = await queryOne('SELECT staff_id FROM staff WHERE staff_id = ?', [id]);
  if (!s) throw notFound('Staff member');
  const hash = await hashPassword(pw);
  await query(
    `INSERT INTO staff_accounts (staff_id, password_hash) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE password_hash = ?`, [id, hash, hash]);
  res.json({ ok: true });
}));

r.delete('/:id/account', requireRole('Administrator'), ah(async (req, res) => {
  const id = v.id(req.params.id);
  if (id === req.session.user.staff_id) throw conflict('You cannot remove your own login');
  const result = await query('DELETE FROM staff_accounts WHERE staff_id = ?', [id]);
  if (!result.affectedRows) throw notFound('Login account');
  res.json({ ok: true });
}));

export default r;
