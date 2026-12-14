import { Router } from 'express';
import { query } from '../db.js';
import { ah, badRequest } from '../errors.js';
import * as v from '../validate.js';
import { issueLoan, returnLoan, getLoan, LOAN_SELECT } from '../services/circulation.js';

const r = Router();

// GET /api/loans?status=active|overdue|returned|all&member_id=&q=
r.get('/', ah(async (req, res) => {
  const where = [], params = [];
  const status = v.oneOf(req.query.status || 'all', 'status', ['active', 'overdue', 'returned', 'all', 'open']);
  if (status === 'open') where.push('l.return_date IS NULL');
  if (status === 'active') where.push('l.return_date IS NULL AND l.due_date >= CURDATE()');
  if (status === 'overdue') where.push('l.return_date IS NULL AND l.due_date < CURDATE()');
  if (status === 'returned') where.push('l.return_date IS NOT NULL');
  if (req.query.member_id) { where.push('l.member_id = ?'); params.push(v.id(req.query.member_id, 'member_id')); }
  if (req.query.q) {
    const t = v.likeTerm(v.str(req.query.q, 'q', { max: 100 }));
    where.push(`(bc.barcode LIKE ? OR b.title LIKE ? OR CONCAT(m.first_name, ' ', m.last_name) LIKE ? OR l.loan_id = ?)`);
    params.push(t, t, t, /^\d+$/.test(req.query.q) ? Number(req.query.q) : 0);
  }
  const { limit, offset } = v.paging(req.query);
  res.json(await query(`${LOAN_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                        ORDER BY (l.return_date IS NULL) DESC, l.due_date, l.loan_id DESC LIMIT ? OFFSET ?`,
  [...params, limit, offset]));
}));

r.get('/:id', ah(async (req, res) => res.json(await getLoan(v.id(req.params.id)))));

// POST /api/loans  { member_id, copy_id | barcode, loan_days?, loan_date? }
r.post('/', ah(async (req, res) => {
  const b = req.body || {};
  const copyId = v.id(b.copy_id, 'copy_id', { optional: true });
  const barcode = copyId ? null : v.str(b.barcode, 'barcode', { max: 20, optional: true })?.toUpperCase();
  if (!copyId && !barcode) throw badRequest('copy_id or barcode: one is required');
  const loan = await issueLoan({
    memberId: v.id(b.member_id, 'member_id'),
    copyId, barcode,
    loanDays: v.int(b.loan_days, 'loan_days', { min: 1, max: 90, optional: true }),
    loanDate: v.date(b.loan_date, 'loan_date', { optional: true }),
    staffId: req.session.user.staff_id,     // the logged-in librarian issues the book
  });
  res.status(201).json(loan);
}));

// POST /api/loans/:id/return  { return_date?, copy_condition? }
r.post('/:id/return', ah(async (req, res) => {
  const b = req.body || {};
  res.json(await returnLoan({
    loanId: v.id(req.params.id),
    returnDate: v.date(b.return_date, 'return_date', { optional: true }),
    copyCondition: v.oneOf(b.copy_condition, 'copy_condition', ['New', 'Good', 'Fair', 'Damaged'], { optional: true }),
  }));
}));

export default r;
