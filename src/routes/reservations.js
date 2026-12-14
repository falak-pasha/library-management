import { Router } from 'express';
import { query } from '../db.js';
import { ah } from '../errors.js';
import * as v from '../validate.js';
import {
  createReservation, cancelReservation, expireReservations, getReservation, RESERVATION_SELECT,
} from '../services/circulation.js';

const r = Router();
const STATUSES = ['Pending', 'Fulfilled', 'Cancelled', 'Expired'];

// GET /api/reservations?status=&member_id=&book_id=&q=
r.get('/', ah(async (req, res) => {
  const where = [], params = [];
  if (req.query.status) { where.push('r.status = ?'); params.push(v.oneOf(req.query.status, 'status', STATUSES)); }
  if (req.query.member_id) { where.push('r.member_id = ?'); params.push(v.id(req.query.member_id, 'member_id')); }
  if (req.query.book_id) { where.push('r.book_id = ?'); params.push(v.id(req.query.book_id, 'book_id')); }
  if (req.query.q) {
    const t = v.likeTerm(v.str(req.query.q, 'q', { max: 100 }));
    where.push(`(b.title LIKE ? OR CONCAT(m.first_name, ' ', m.last_name) LIKE ?)`); params.push(t, t);
  }
  const { limit, offset } = v.paging(req.query);
  res.json(await query(`${RESERVATION_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                        ORDER BY (r.status = 'Pending') DESC, r.reservation_date, r.reservation_id LIMIT ? OFFSET ?`,
  [...params, limit, offset]));
}));

r.get('/:id', ah(async (req, res) => res.json(await getReservation(v.id(req.params.id)))));

// POST /api/reservations { member_id, book_id, days? }
r.post('/', ah(async (req, res) => {
  const b = req.body || {};
  res.status(201).json(await createReservation({
    memberId: v.id(b.member_id, 'member_id'),
    bookId: v.id(b.book_id, 'book_id'),
    days: v.int(b.days, 'days', { min: 1, max: 90, optional: true }),
  }));
}));

r.post('/expire', ah(async (req, res) => res.json(await expireReservations())));

r.post('/:id/cancel', ah(async (req, res) => res.json(await cancelReservation(v.id(req.params.id)))));

export default r;
