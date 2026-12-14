import { Router } from 'express';
import { query, queryOne } from '../db.js';
import { ah, notFound, conflict } from '../errors.js';
import * as v from '../validate.js';
import { requireRole, MANAGERS } from '../middleware/auth.js';
import { LOAN_SELECT, RESERVATION_SELECT } from '../services/circulation.js';

const r = Router();
const TYPES = ['Student', 'Faculty', 'Public'];
const STATUSES = ['Active', 'Suspended', 'Expired'];

const MEMBER_SELECT = `
  SELECT m.*,
         (SELECT COUNT(*) FROM loans l WHERE l.member_id = m.member_id AND l.return_date IS NULL) AS active_loans,
         (SELECT COUNT(*) FROM loans l WHERE l.member_id = m.member_id AND l.return_date IS NULL AND l.due_date < CURDATE()) AS overdue_loans,
         (SELECT COALESCE(SUM(f.amount), 0) FROM fines f JOIN loans l ON l.loan_id = f.loan_id
           WHERE l.member_id = m.member_id AND f.status = 'Unpaid') AS unpaid_fines
    FROM members m`;

function readMember(b) {
  return {
    first_name: v.str(b.first_name, 'first_name', { max: 60 }),
    last_name: v.str(b.last_name, 'last_name', { max: 60 }),
    email: v.email(b.email),
    phone: v.str(b.phone, 'phone', { max: 20, optional: true, pattern: /^[+\d][\d\s()-]{5,19}$/, patternMsg: 'may contain only digits, spaces, +, - and ()' }),
    address: v.str(b.address, 'address', { max: 255, optional: true }),
    membership_type: v.oneOf(b.membership_type, 'membership_type', TYPES),
    join_date: v.date(b.join_date, 'join_date', { optional: true }),
    status: v.oneOf(b.status || 'Active', 'status', STATUSES),
  };
}

// GET /api/members?q=&status=&membership_type=
r.get('/', ah(async (req, res) => {
  const where = [], params = [];
  if (req.query.q) {
    const t = v.likeTerm(v.str(req.query.q, 'q', { max: 100 }));
    where.push(`(CONCAT(m.first_name, ' ', m.last_name) LIKE ? OR m.email LIKE ? OR m.phone LIKE ? OR m.member_id = ?)`);
    params.push(t, t, t, /^\d+$/.test(req.query.q) ? Number(req.query.q) : 0);
  }
  if (req.query.status) { where.push('m.status = ?'); params.push(v.oneOf(req.query.status, 'status', STATUSES)); }
  if (req.query.membership_type) { where.push('m.membership_type = ?'); params.push(v.oneOf(req.query.membership_type, 'membership_type', TYPES)); }
  const { limit, offset } = v.paging(req.query);
  res.json(await query(`${MEMBER_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                        ORDER BY m.last_name, m.first_name LIMIT ? OFFSET ?`, [...params, limit, offset]));
}));

// GET /api/members/:id - profile + full borrowing history, reservations and fines
r.get('/:id', ah(async (req, res) => {
  const id = v.id(req.params.id);
  const member = await queryOne(`${MEMBER_SELECT} WHERE m.member_id = ?`, [id]);
  if (!member) throw notFound('Member');
  member.loans = await query(`${LOAN_SELECT} WHERE l.member_id = ? ORDER BY l.loan_date DESC, l.loan_id DESC`, [id]);
  member.reservations = await query(`${RESERVATION_SELECT} WHERE r.member_id = ? ORDER BY r.reservation_date DESC`, [id]);
  res.json(member);
}));

r.post('/', ah(async (req, res) => {
  const m = readMember(req.body || {});
  const ins = await query(
    `INSERT INTO members (first_name, last_name, email, phone, address, membership_type, join_date, status)
     VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, CURDATE()), ?)`,
    [m.first_name, m.last_name, m.email, m.phone, m.address, m.membership_type, m.join_date, m.status]);
  res.status(201).json(await queryOne(`${MEMBER_SELECT} WHERE m.member_id = ?`, [ins.insertId]));
}));

r.put('/:id', ah(async (req, res) => {
  const id = v.id(req.params.id);
  const m = readMember(req.body || {});
  const result = await query(
    `UPDATE members SET first_name = ?, last_name = ?, email = ?, phone = ?, address = ?,
            membership_type = ?, join_date = COALESCE(?, join_date), status = ? WHERE member_id = ?`,
    [m.first_name, m.last_name, m.email, m.phone, m.address, m.membership_type, m.join_date, m.status, id]);
  if (!result.affectedRows) throw notFound('Member');
  res.json(await queryOne(`${MEMBER_SELECT} WHERE m.member_id = ?`, [id]));
}));

// Members with any loan or reservation history are kept (set status instead).
r.delete('/:id', requireRole(...MANAGERS), ah(async (req, res) => {
  const id = v.id(req.params.id);
  const refs = await queryOne(
    `SELECT (SELECT COUNT(*) FROM loans WHERE member_id = ?) + (SELECT COUNT(*) FROM reservations WHERE member_id = ?) AS n`, [id, id]);
  if (refs.n) throw conflict('Member has loan or reservation history; set their status to Expired instead');
  const result = await query('DELETE FROM members WHERE member_id = ?', [id]);
  if (!result.affectedRows) throw notFound('Member');
  res.json({ ok: true });
}));

export default r;
