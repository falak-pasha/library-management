import { Router } from 'express';
import { query, queryOne, withTransaction } from '../db.js';
import { ah, notFound, conflict } from '../errors.js';
import * as v from '../validate.js';
import { requireRole, MANAGERS } from '../middleware/auth.js';
import { syncHolds } from '../services/circulation.js';

const r = Router();
const CONDITIONS = ['New', 'Good', 'Fair', 'Damaged'];
// 'On Loan' and 'Reserved' are set only by the loan / reservation logic.
const MANUAL_STATUSES = ['Available', 'Maintenance', 'Lost'];

const COPY_SELECT = `
  SELECT bc.*, b.title, b.isbn,
         l.loan_id, l.due_date, CONCAT(m.first_name, ' ', m.last_name) AS borrower
    FROM book_copies bc
    JOIN books b ON b.book_id = bc.book_id
    LEFT JOIN loans l   ON l.copy_id = bc.copy_id AND l.return_date IS NULL
    LEFT JOIN members m ON m.member_id = l.member_id`;

r.get('/', ah(async (req, res) => {
  const where = [], params = [];
  if (req.query.book_id) { where.push('bc.book_id = ?'); params.push(v.id(req.query.book_id, 'book_id')); }
  if (req.query.status) { where.push('bc.status = ?'); params.push(v.oneOf(req.query.status, 'status', [...MANUAL_STATUSES, 'On Loan', 'Reserved'])); }
  if (req.query.q) {
    const t = v.likeTerm(v.str(req.query.q, 'q', { max: 100 }));
    where.push('(bc.barcode LIKE ? OR b.title LIKE ?)'); params.push(t, t);
  }
  const { limit, offset } = v.paging(req.query);
  res.json(await query(`${COPY_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                        ORDER BY bc.barcode LIMIT ? OFFSET ?`, [...params, limit, offset]));
}));

r.get('/:id', ah(async (req, res) => {
  const row = await queryOne(`${COPY_SELECT} WHERE bc.copy_id = ?`, [v.id(req.params.id)]);
  if (!row) throw notFound('Copy');
  res.json(row);
}));

r.post('/', ah(async (req, res) => {
  const b = req.body || {};
  const c = {
    book_id: v.id(b.book_id, 'book_id'),
    barcode: v.str(b.barcode, 'barcode', { max: 20, pattern: /^[A-Za-z0-9-]+$/, patternMsg: 'may contain only letters, digits and -' }).toUpperCase(),
    acquisition_date: v.date(b.acquisition_date, 'acquisition_date', { optional: true }),
    shelf_location: v.str(b.shelf_location, 'shelf_location', { max: 10 }),
    copy_condition: v.oneOf(b.copy_condition || 'New', 'copy_condition', CONDITIONS),
    status: v.oneOf(b.status || 'Available', 'status', MANUAL_STATUSES),
  };
  const id = await withTransaction(async (conn) => {
    const ins = await query(
      `INSERT INTO book_copies (book_id, barcode, acquisition_date, shelf_location, copy_condition, status)
       VALUES (?, ?, COALESCE(?, CURDATE()), ?, ?, ?)`,
      [c.book_id, c.barcode, c.acquisition_date, c.shelf_location, c.copy_condition, c.status], conn);
    await syncHolds(conn, c.book_id);   // a new copy may satisfy a waiting reservation
    return ins.insertId;
  });
  res.status(201).json(await queryOne(`${COPY_SELECT} WHERE bc.copy_id = ?`, [id]));
}));

r.put('/:id', ah(async (req, res) => {
  const id = v.id(req.params.id);
  const b = req.body || {};
  const c = {
    barcode: v.str(b.barcode, 'barcode', { max: 20, pattern: /^[A-Za-z0-9-]+$/, patternMsg: 'may contain only letters, digits and -' }).toUpperCase(),
    shelf_location: v.str(b.shelf_location, 'shelf_location', { max: 10 }),
    copy_condition: v.oneOf(b.copy_condition, 'copy_condition', CONDITIONS),
    status: v.oneOf(b.status, 'status', [...MANUAL_STATUSES, 'On Loan', 'Reserved']),
  };
  await withTransaction(async (conn) => {
    const cur = await queryOne('SELECT book_id, status FROM book_copies WHERE copy_id = ? FOR UPDATE', [id], conn);
    if (!cur) throw notFound('Copy');
    let status = c.status;
    if (cur.status === 'On Loan' || c.status === 'On Loan') {
      if (c.status !== cur.status) throw conflict('Loan status changes only through Issue / Return');
    } else if (c.status === 'Reserved' && cur.status !== 'Reserved') {
      throw conflict('Copies are reserved automatically from the reservation queue');
    } else if (cur.status === 'Reserved' && c.status === 'Reserved') {
      status = 'Reserved';
    }
    await query('UPDATE book_copies SET barcode = ?, shelf_location = ?, copy_condition = ?, status = ? WHERE copy_id = ?',
      [c.barcode, c.shelf_location, c.copy_condition, status, id], conn);
    await syncHolds(conn, cur.book_id);
  });
  res.json(await queryOne(`${COPY_SELECT} WHERE bc.copy_id = ?`, [id]));
}));

r.delete('/:id', requireRole(...MANAGERS), ah(async (req, res) => {
  const id = v.id(req.params.id);
  await withTransaction(async (conn) => {
    const cur = await queryOne('SELECT book_id, status FROM book_copies WHERE copy_id = ? FOR UPDATE', [id], conn);
    if (!cur) throw notFound('Copy');
    const { n } = await queryOne('SELECT COUNT(*) AS n FROM loans WHERE copy_id = ?', [id], conn);
    if (n) throw conflict(`This copy has ${n} loan record(s); mark it Lost instead of deleting it`);
    await query('DELETE FROM book_copies WHERE copy_id = ?', [id], conn);
    await syncHolds(conn, cur.book_id);
  });
  res.json({ ok: true });
}));

export default r;
