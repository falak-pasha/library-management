import { Router } from 'express';
import { query, queryOne, withTransaction } from '../db.js';
import { ah, notFound, conflict } from '../errors.js';
import * as v from '../validate.js';
import { requireRole, MANAGERS } from '../middleware/auth.js';

const r = Router();

const BOOK_SELECT = `
  SELECT b.book_id, b.isbn, b.title, b.publisher_id, b.category_id, b.publication_year,
         b.edition, b.language, b.pages,
         p.name AS publisher, c.name AS category,
         (SELECT GROUP_CONCAT(CONCAT(a.first_name, ' ', a.last_name) ORDER BY ba.author_order SEPARATOR ', ')
            FROM book_authors ba JOIN authors a ON a.author_id = ba.author_id
           WHERE ba.book_id = b.book_id) AS authors,
         (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.book_id) AS total_copies,
         (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = b.book_id AND bc.status = 'Available') AS available_copies,
         (SELECT COUNT(*) FROM reservations rv WHERE rv.book_id = b.book_id AND rv.status = 'Pending') AS pending_reservations
    FROM books b
    JOIN publishers p ON p.publisher_id = b.publisher_id
    JOIN categories c ON c.category_id = b.category_id`;

function readBook(body) {
  return {
    isbn: v.str(String(body.isbn ?? '').replace(/[-\s]/g, ''), 'isbn', { min: 13, max: 13, pattern: /^\d{13}$/, patternMsg: 'must be exactly 13 digits (ISBN-13)' }),
    title: v.str(body.title, 'title', { max: 255 }),
    publisher_id: v.id(body.publisher_id, 'publisher_id'),
    category_id: v.id(body.category_id, 'category_id'),
    publication_year: v.int(body.publication_year, 'publication_year', { min: 1450, max: new Date().getFullYear() + 1 }),
    edition: v.int(body.edition, 'edition', { min: 1, max: 255, optional: true }) ?? 1,
    language: v.str(body.language, 'language', { max: 30, optional: true }) ?? 'English',
    pages: v.int(body.pages, 'pages', { min: 1, max: 65535, optional: true }),
    author_ids: v.idList(body.author_ids, 'author_ids', { min: 1, max: 20 }),
  };
}

async function saveAuthors(conn, bookId, authorIds) {
  await query('DELETE FROM book_authors WHERE book_id = ?', [bookId], conn);
  const rows = authorIds.map((aid, i) => [bookId, aid, i + 1]);   // author_order = position in list
  await query('INSERT INTO book_authors (book_id, author_id, author_order) VALUES ?', [rows], conn);
}

// GET /api/books?q=&category_id=&publisher_id=&author_id=&available=1
r.get('/', ah(async (req, res) => {
  const where = [], params = [];
  if (req.query.q) {
    const t = v.likeTerm(v.str(req.query.q, 'q', { max: 100 }));
    where.push(`(b.title LIKE ? OR b.isbn LIKE ? OR EXISTS (
                  SELECT 1 FROM book_authors ba JOIN authors a ON a.author_id = ba.author_id
                   WHERE ba.book_id = b.book_id AND CONCAT(a.first_name, ' ', a.last_name) LIKE ?))`);
    params.push(t, t, t);
  }
  if (req.query.category_id) { where.push('b.category_id = ?'); params.push(v.id(req.query.category_id, 'category_id')); }
  if (req.query.publisher_id) { where.push('b.publisher_id = ?'); params.push(v.id(req.query.publisher_id, 'publisher_id')); }
  if (req.query.author_id) {
    where.push('EXISTS (SELECT 1 FROM book_authors ba WHERE ba.book_id = b.book_id AND ba.author_id = ?)');
    params.push(v.id(req.query.author_id, 'author_id'));
  }
  if (req.query.available === '1') where.push(`EXISTS (SELECT 1 FROM book_copies bc WHERE bc.book_id = b.book_id AND bc.status = 'Available')`);
  const { limit, offset } = v.paging(req.query);
  const rows = await query(`${BOOK_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                            ORDER BY b.title LIMIT ? OFFSET ?`, [...params, limit, offset]);
  res.json(rows);
}));

// GET /api/books/:id  - book with authors, copies and recent loans
r.get('/:id', ah(async (req, res) => {
  const id = v.id(req.params.id);
  const book = await queryOne(`${BOOK_SELECT} WHERE b.book_id = ?`, [id]);
  if (!book) throw notFound('Book');
  book.author_list = await query(
    `SELECT a.author_id, a.first_name, a.last_name, ba.author_order
       FROM book_authors ba JOIN authors a ON a.author_id = ba.author_id
      WHERE ba.book_id = ? ORDER BY ba.author_order`, [id]);
  book.copies = await query(
    `SELECT bc.*, (SELECT l.due_date FROM loans l WHERE l.copy_id = bc.copy_id AND l.return_date IS NULL LIMIT 1) AS due_date
       FROM book_copies bc WHERE bc.book_id = ? ORDER BY bc.copy_id`, [id]);
  book.reservations = await query(
    `SELECT r.reservation_id, r.reservation_date, r.expiry_date, r.status, CONCAT(m.first_name, ' ', m.last_name) AS member_name
       FROM reservations r JOIN members m ON m.member_id = r.member_id
      WHERE r.book_id = ? AND r.status = 'Pending' ORDER BY r.reservation_date, r.reservation_id`, [id]);
  res.json(book);
}));

r.post('/', ah(async (req, res) => {
  const b = readBook(req.body || {});
  const id = await withTransaction(async (conn) => {
    const ins = await query(
      `INSERT INTO books (isbn, title, publisher_id, category_id, publication_year, edition, language, pages)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [b.isbn, b.title, b.publisher_id, b.category_id, b.publication_year, b.edition, b.language, b.pages], conn);
    await saveAuthors(conn, ins.insertId, b.author_ids);
    return ins.insertId;
  });
  res.status(201).json(await queryOne(`${BOOK_SELECT} WHERE b.book_id = ?`, [id]));
}));

r.put('/:id', ah(async (req, res) => {
  const id = v.id(req.params.id);
  const b = readBook(req.body || {});
  await withTransaction(async (conn) => {
    const exists = await queryOne('SELECT book_id FROM books WHERE book_id = ? FOR UPDATE', [id], conn);
    if (!exists) throw notFound('Book');
    await query(
      `UPDATE books SET isbn = ?, title = ?, publisher_id = ?, category_id = ?, publication_year = ?,
              edition = ?, language = ?, pages = ? WHERE book_id = ?`,
      [b.isbn, b.title, b.publisher_id, b.category_id, b.publication_year, b.edition, b.language, b.pages, id], conn);
    await saveAuthors(conn, id, b.author_ids);
  });
  res.json(await queryOne(`${BOOK_SELECT} WHERE b.book_id = ?`, [id]));
}));

// Deleting is only allowed for titles with no copies or reservations (database uses ON DELETE RESTRICT).
r.delete('/:id', requireRole(...MANAGERS), ah(async (req, res) => {
  const id = v.id(req.params.id);
  await withTransaction(async (conn) => {
    const book = await queryOne('SELECT book_id FROM books WHERE book_id = ? FOR UPDATE', [id], conn);
    if (!book) throw notFound('Book');
    const { copies } = await queryOne('SELECT COUNT(*) AS copies FROM book_copies WHERE book_id = ?', [id], conn);
    if (copies) throw conflict(`This book still has ${copies} cop${copies === 1 ? 'y' : 'ies'}; remove them first`);
    const { resv } = await queryOne('SELECT COUNT(*) AS resv FROM reservations WHERE book_id = ?', [id], conn);
    if (resv) throw conflict('This book has reservation history and cannot be deleted');
    await query('DELETE FROM books WHERE book_id = ?', [id], conn);   // book_authors rows cascade
  });
  res.json({ ok: true });
}));

export default r;
