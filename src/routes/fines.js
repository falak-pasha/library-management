import { Router } from 'express';
import { query, queryOne, withTransaction } from '../db.js';
import { config } from '../config.js';
import { ah, notFound, conflict } from '../errors.js';
import * as v from '../validate.js';
import { requireRole, MANAGERS } from '../middleware/auth.js';

const r = Router();
const RATE = config.library.finePerDay;

const FINE_SELECT = `
  SELECT f.*, l.member_id, l.due_date, l.return_date, b.title, bc.barcode,
         CONCAT(m.first_name, ' ', m.last_name) AS member_name
    FROM fines f
    JOIN loans l        ON l.loan_id = f.loan_id
    JOIN book_copies bc ON bc.copy_id = l.copy_id
    JOIN books b        ON b.book_id = bc.book_id
    JOIN members m      ON m.member_id = l.member_id`;

// GET /api/fines?status=&member_id=&q=
r.get('/', ah(async (req, res) => {
  const where = [], params = [];
  if (req.query.status) { where.push('f.status = ?'); params.push(v.oneOf(req.query.status, 'status', ['Unpaid', 'Paid', 'Waived'])); }
  if (req.query.member_id) { where.push('l.member_id = ?'); params.push(v.id(req.query.member_id, 'member_id')); }
  if (req.query.q) {
    const t = v.likeTerm(v.str(req.query.q, 'q', { max: 100 }));
    where.push(`(b.title LIKE ? OR CONCAT(m.first_name, ' ', m.last_name) LIKE ?)`); params.push(t, t);
  }
  const { limit, offset } = v.paging(req.query);
  res.json(await query(`${FINE_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                        ORDER BY (f.status = 'Unpaid') DESC, f.issued_date DESC LIMIT ? OFFSET ?`, [...params, limit, offset]));
}));

// GET /api/fines/accrued - books still out and overdue: fine that will be charged if returned today.
r.get('/accrued', ah(async (req, res) => {
  res.json(await query(
    `SELECT l.loan_id, l.member_id, l.due_date, DATEDIFF(CURDATE(), l.due_date) AS days_overdue,
            ROUND(DATEDIFF(CURDATE(), l.due_date) * ?, 2) AS accrued_amount,
            b.title, bc.barcode, CONCAT(m.first_name, ' ', m.last_name) AS member_name
       FROM loans l
       JOIN book_copies bc ON bc.copy_id = l.copy_id
       JOIN books b        ON b.book_id = bc.book_id
       JOIN members m      ON m.member_id = l.member_id
      WHERE l.return_date IS NULL AND l.due_date < CURDATE()
      ORDER BY l.due_date`, [RATE]));
}));

// GET /api/fines/balances - outstanding balance per member (unpaid fines + accruing overdue fines)
r.get('/balances', ah(async (req, res) => {
  res.json(await query(
    `SELECT m.member_id, CONCAT(m.first_name, ' ', m.last_name) AS member_name, m.status,
            COALESCE(u.unpaid, 0) AS unpaid_fines, COALESCE(u.unpaid_count, 0) AS unpaid_count,
            COALESCE(a.accrued, 0) AS accruing_fines,
            COALESCE(u.unpaid, 0) + COALESCE(a.accrued, 0) AS total_outstanding
       FROM members m
       LEFT JOIN (SELECT l.member_id, SUM(f.amount) AS unpaid, COUNT(*) AS unpaid_count
                    FROM fines f JOIN loans l ON l.loan_id = f.loan_id
                   WHERE f.status = 'Unpaid' GROUP BY l.member_id) u ON u.member_id = m.member_id
       LEFT JOIN (SELECT member_id, ROUND(SUM(DATEDIFF(CURDATE(), due_date)) * ?, 2) AS accrued
                    FROM loans WHERE return_date IS NULL AND due_date < CURDATE()
                   GROUP BY member_id) a ON a.member_id = m.member_id
      WHERE u.unpaid IS NOT NULL OR a.accrued IS NOT NULL
      ORDER BY total_outstanding DESC`, [RATE]));
}));

r.get('/:id', ah(async (req, res) => {
  const row = await queryOne(`${FINE_SELECT} WHERE f.fine_id = ?`, [v.id(req.params.id)]);
  if (!row) throw notFound('Fine');
  res.json(row);
}));

// POST /api/fines { loan_id, amount, reason } - manual fine, e.g. a lost or damaged book
r.post('/', ah(async (req, res) => {
  const b = req.body || {};
  const loanId = v.id(b.loan_id, 'loan_id');
  const amount = v.money(b.amount, 'amount', { min: 0.01 });
  const reason = v.str(b.reason, 'reason', { max: 120 });
  const id = await withTransaction(async (conn) => {
    const loan = await queryOne('SELECT loan_id FROM loans WHERE loan_id = ? FOR UPDATE', [loanId], conn);
    if (!loan) throw notFound('Loan');
    const dup = await queryOne('SELECT fine_id FROM fines WHERE loan_id = ?', [loanId], conn);
    if (dup) throw conflict(`Loan #${loanId} already has fine #${dup.fine_id} (one fine per loan)`);
    const ins = await query(
      `INSERT INTO fines (loan_id, amount, reason, issued_date, status) VALUES (?, ?, ?, CURDATE(), 'Unpaid')`,
      [loanId, amount, reason], conn);
    return ins.insertId;
  });
  res.status(201).json(await queryOne(`${FINE_SELECT} WHERE f.fine_id = ?`, [id]));
}));

async function settle(id, status) {
  await withTransaction(async (conn) => {
    const f = await queryOne('SELECT status FROM fines WHERE fine_id = ? FOR UPDATE', [id], conn);
    if (!f) throw notFound('Fine');
    if (f.status !== 'Unpaid') throw conflict(`Fine is already ${f.status}`);
    // paid_date never earlier than issued_date (database CHECK ck_fines_paid_date)
    await query(
      `UPDATE fines SET status = ?, paid_date = ${status === 'Paid' ? 'GREATEST(CURDATE(), issued_date)' : 'NULL'} WHERE fine_id = ?`,
      [status, id], conn);
  });
  return queryOne(`${FINE_SELECT} WHERE f.fine_id = ?`, [id]);
}

r.post('/:id/pay', ah(async (req, res) => res.json(await settle(v.id(req.params.id), 'Paid'))));
r.post('/:id/waive', requireRole(...MANAGERS), ah(async (req, res) => res.json(await settle(v.id(req.params.id), 'Waived'))));

export default r;
