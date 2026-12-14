// Authors, publishers and categories: simple CRUD built from one template.
import { Router } from 'express';
import { query, queryOne } from '../db.js';
import { ah, notFound, conflict } from '../errors.js';
import * as v from '../validate.js';
import { requireRole, MANAGERS } from '../middleware/auth.js';

function crudRouter({ table, idCol, label, read, select, searchSql, orderBy, refCheck }) {
  const r = Router();
  const one = (id) => queryOne(`${select} WHERE t.${idCol} = ?`, [id]);

  r.get('/', ah(async (req, res) => {
    const params = [];
    let where = '';
    if (req.query.q) {
      const t = v.likeTerm(v.str(req.query.q, 'q', { max: 100 }));
      where = `WHERE ${searchSql}`;
      params.push(...searchSql.split('?').slice(1).map(() => t));
    }
    res.json(await query(`${select} ${where} ORDER BY ${orderBy}`, params));
  }));

  r.get('/:id', ah(async (req, res) => {
    const row = await one(v.id(req.params.id));
    if (!row) throw notFound(label);
    res.json(row);
  }));

  r.post('/', ah(async (req, res) => {
    const data = read(req.body || {});
    const cols = Object.keys(data);
    const ins = await query(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, Object.values(data));
    res.status(201).json(await one(ins.insertId));
  }));

  r.put('/:id', ah(async (req, res) => {
    const id = v.id(req.params.id);
    const data = read(req.body || {});
    const result = await query(`UPDATE ${table} SET ${Object.keys(data).map((c) => `${c} = ?`).join(', ')} WHERE ${idCol} = ?`,
      [...Object.values(data), id]);
    if (!result.affectedRows) throw notFound(label);
    res.json(await one(id));
  }));

  r.delete('/:id', requireRole(...MANAGERS), ah(async (req, res) => {
    const id = v.id(req.params.id);
    const { n } = await queryOne(refCheck, [id]);
    if (n) throw conflict(`${label} is used by ${n} book(s) and cannot be deleted`);
    const result = await query(`DELETE FROM ${table} WHERE ${idCol} = ?`, [id]);
    if (!result.affectedRows) throw notFound(label);
    res.json({ ok: true });
  }));
  return r;
}

export const authorRoutes = crudRouter({
  table: 'authors', idCol: 'author_id', label: 'Author',
  read: (b) => ({
    first_name: v.str(b.first_name, 'first_name', { max: 60 }),
    last_name: v.str(b.last_name, 'last_name', { max: 60 }),
    nationality: v.str(b.nationality, 'nationality', { max: 60, optional: true }),
    birth_year: v.int(b.birth_year, 'birth_year', { min: 1000, max: new Date().getFullYear(), optional: true }),
  }),
  select: `SELECT t.*, (SELECT COUNT(*) FROM book_authors ba WHERE ba.author_id = t.author_id) AS book_count FROM authors t`,
  searchSql: `(CONCAT(t.first_name, ' ', t.last_name) LIKE ? OR t.nationality LIKE ?)`,
  orderBy: 't.last_name, t.first_name',
  refCheck: 'SELECT COUNT(*) AS n FROM book_authors WHERE author_id = ?',
});

export const publisherRoutes = crudRouter({
  table: 'publishers', idCol: 'publisher_id', label: 'Publisher',
  read: (b) => ({
    name: v.str(b.name, 'name', { max: 120 }),
    city: v.str(b.city, 'city', { max: 80, optional: true }),
    country: v.str(b.country, 'country', { max: 80, optional: true }),
    website: v.str(b.website, 'website', { max: 200, optional: true, pattern: /^https?:\/\/[^\s]+$/i, patternMsg: 'must start with http:// or https://' }),
  }),
  select: `SELECT t.*, (SELECT COUNT(*) FROM books b WHERE b.publisher_id = t.publisher_id) AS book_count FROM publishers t`,
  searchSql: '(t.name LIKE ? OR t.city LIKE ? OR t.country LIKE ?)',
  orderBy: 't.name',
  refCheck: 'SELECT COUNT(*) AS n FROM books WHERE publisher_id = ?',
});

export const categoryRoutes = crudRouter({
  table: 'categories', idCol: 'category_id', label: 'Category',
  read: (b) => ({
    name: v.str(b.name, 'name', { max: 60 }),
    description: v.str(b.description, 'description', { max: 255, optional: true }),
  }),
  select: `SELECT t.*, (SELECT COUNT(*) FROM books b WHERE b.category_id = t.category_id) AS book_count FROM categories t`,
  searchSql: '(t.name LIKE ? OR t.description LIKE ?)',
  orderBy: 't.name',
  refCheck: 'SELECT COUNT(*) AS n FROM books WHERE category_id = ?',
});
