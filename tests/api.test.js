// End-to-end API tests against the real library_management database.
// SAFE: every record the tests create is marked "ZZTEST" and deleted in after();
// the test also proves the original rows are unchanged (row counts before = after).
// Run:  npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { assertConfig } from '../src/config.js';
import { pool, query } from '../src/db.js';
import { hashPassword } from '../src/password.js';

const TAG = `zztest${Date.now()}`;
const PW = 'TestPass123';
const TABLES = ['publishers', 'categories', 'authors', 'books', 'book_authors', 'book_copies',
  'members', 'staff', 'loans', 'reservations', 'fines'];
const made = { staff: [], members: [], books: [], authors: [], publishers: [], categories: [] };
let server, base, countsBefore;

async function rowCounts() {
  const out = {};
  for (const t of TABLES) out[t] = (await query(`SELECT COUNT(*) AS n FROM ${t}`))[0].n;
  return out;
}

/** Tiny HTTP client that keeps its own session cookie. */
function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}

async function makeStaff(role) {
  const r = await query(
    `INSERT INTO staff (first_name, last_name, email, role, hire_date) VALUES ('Test', ?, ?, ?, CURDATE())`,
    [role, `${TAG}.${role.replace(/\s/g, '').toLowerCase()}@example.com`, role]);
  made.staff.push(r.insertId);
  await query('INSERT INTO staff_accounts (staff_id, password_hash) VALUES (?, ?)', [r.insertId, await hashPassword(PW)]);
  return `${TAG}.${role.replace(/\s/g, '').toLowerCase()}@example.com`;
}

let admin, clerk, adminEmail, clerkEmail;

before(async () => {
  assertConfig();
  countsBefore = await rowCounts();
  adminEmail = await makeStaff('Administrator');
  clerkEmail = await makeStaff('Clerk');
  server = createApp().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  admin = client();
  clerk = client();
});

after(async () => {
  server?.close();
  // Delete only what this test created, children before parents.
  const ids = (a) => (a.length ? a : [0]);
  await query(`DELETE f FROM fines f JOIN loans l ON l.loan_id = f.loan_id WHERE l.member_id IN (?)`, [ids(made.members)]);
  await query('DELETE FROM loans WHERE member_id IN (?)', [ids(made.members)]);
  await query('DELETE FROM reservations WHERE member_id IN (?)', [ids(made.members)]);
  await query('DELETE FROM book_copies WHERE book_id IN (?)', [ids(made.books)]);
  await query('DELETE FROM books WHERE book_id IN (?)', [ids(made.books)]);          // book_authors cascade
  await query('DELETE FROM authors WHERE author_id IN (?)', [ids(made.authors)]);
  await query('DELETE FROM publishers WHERE publisher_id IN (?)', [ids(made.publishers)]);
  await query('DELETE FROM categories WHERE category_id IN (?)', [ids(made.categories)]);
  await query('DELETE FROM members WHERE member_id IN (?)', [ids(made.members)]);
  await query('DELETE FROM staff WHERE staff_id IN (?)', [ids(made.staff)]);           // staff_accounts cascade
  const countsAfter = await rowCounts();
  await pool.end();
  assert.deepEqual(countsAfter, countsBefore, 'original data must be unchanged after tests');
});

// ---------------------------------------------------------------------------
test('authentication: protected routes, bad login, good login, logout', async () => {
  const anon = client();
  assert.equal((await anon('GET', '/api/dashboard')).status, 401);
  assert.equal((await anon('POST', '/api/auth/login', { email: adminEmail, password: 'wrong-pass1' })).status, 401);
  assert.equal((await anon('POST', '/api/auth/login', { email: 'nobody@example.com', password: PW })).status, 401);

  const ok = await admin('POST', '/api/auth/login', { email: adminEmail, password: PW });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.user.role, 'Administrator');
  assert.equal(ok.body.user.password_hash, undefined, 'hash must never be sent to the browser');
  assert.equal((await admin('GET', '/api/auth/me')).status, 200);
  assert.equal((await clerk('POST', '/api/auth/login', { email: clerkEmail, password: PW })).status, 200);

  const tmp = client();
  await tmp('POST', '/api/auth/login', { email: adminEmail, password: PW });
  assert.equal((await tmp('POST', '/api/auth/logout')).status, 200);
  assert.equal((await tmp('GET', '/api/auth/me')).status, 401);
});

test('password hashes are salted scrypt hashes, never plain text', async () => {
  const rows = await query('SELECT password_hash FROM staff_accounts WHERE staff_id IN (?)', [made.staff]);
  assert.equal(rows.length, 2);
  for (const r of rows) {
    assert.match(r.password_hash, /^scrypt\$\d+\$\d+\$\d+\$/);
    assert.ok(!r.password_hash.includes(PW));
  }
  assert.notEqual(rows[0].password_hash, rows[1].password_hash, 'same password, different salt');
});

test('dashboard returns live statistics', async () => {
  const r = await admin('GET', '/api/dashboard');
  assert.equal(r.status, 200);
  for (const k of ['total_titles', 'total_copies', 'available_copies', 'total_members', 'active_loans', 'overdue_loans', 'unpaid_fines']) {
    assert.equal(typeof r.body.stats[k], 'number', k);
  }
});

// Shared fixtures for the remaining tests
let pub, cat, auth1, auth2, book, copy1, copy2, memA, memB, memC;

test('catalogue: publishers, categories, authors CRUD + validation', async () => {
  pub = (await admin('POST', '/api/publishers', { name: `${TAG} Press`, city: 'Pune', country: 'India', website: 'https://example.com' })).body;
  made.publishers.push(pub.publisher_id);
  cat = (await admin('POST', '/api/categories', { name: `${TAG} Cat`, description: 'test' })).body;
  made.categories.push(cat.category_id);
  auth1 = (await admin('POST', '/api/authors', { first_name: 'Ada', last_name: TAG })).body;
  auth2 = (await admin('POST', '/api/authors', { first_name: 'Alan', last_name: TAG, birth_year: 1912 })).body;
  made.authors.push(auth1.author_id, auth2.author_id);

  assert.equal((await admin('POST', '/api/publishers', { name: `${TAG} Press` })).status, 409, 'duplicate name');
  assert.equal((await admin('POST', '/api/publishers', { name: 'X', website: 'javascript:alert(1)' })).status, 400);
  assert.equal((await admin('POST', '/api/authors', { first_name: '', last_name: 'X' })).status, 400);
  const upd = await admin('PUT', `/api/authors/${auth2.author_id}`, { first_name: 'Alan M.', last_name: TAG, nationality: 'British', birth_year: 1912 });
  assert.equal(upd.body.nationality, 'British');
});

test('books: add with authors, search, edit, validation', async () => {
  const bad = await admin('POST', '/api/books', { isbn: '123', title: 'x', publisher_id: pub.publisher_id, category_id: cat.category_id, publication_year: 2020, author_ids: [auth1.author_id] });
  assert.equal(bad.status, 400);
  const noAuthor = await admin('POST', '/api/books', { isbn: '9990000000001', title: 'x', publisher_id: pub.publisher_id, category_id: cat.category_id, publication_year: 2020, author_ids: [] });
  assert.equal(noAuthor.status, 400);

  const isbn = String(Date.now()).padStart(13, '9').slice(-13);
  const r = await admin('POST', '/api/books', {
    isbn, title: `${TAG} Databases`, publisher_id: pub.publisher_id, category_id: cat.category_id,
    publication_year: 2024, pages: 300, author_ids: [auth2.author_id, auth1.author_id],
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  book = r.body;
  made.books.push(book.book_id);
  assert.equal(book.authors, `Alan M. ${TAG}, Ada ${TAG}`, 'author order kept');

  const s = await admin('GET', `/api/books?q=${encodeURIComponent(TAG)}`);
  assert.equal(s.body.length, 1);
  const byAuthor = await admin('GET', `/api/books?q=${encodeURIComponent('Ada ' + TAG)}`);
  assert.equal(byAuthor.body.length, 1);
  const inj = await admin('GET', `/api/books?q=${encodeURIComponent("' OR 1=1 --")}`);
  assert.equal(inj.status, 200);
  assert.equal(inj.body.length, 0, 'SQL injection text is treated as plain search text');

  const e = await admin('PUT', `/api/books/${book.book_id}`, { ...book, title: `${TAG} Databases 2e`, edition: 2, author_ids: [auth1.author_id] });
  assert.equal(e.status, 200);
  assert.equal(e.body.edition, 2);
  assert.equal(e.body.authors, `Ada ${TAG}`);
});

test('copies: add copies, totals and availability', async () => {
  copy1 = (await admin('POST', '/api/copies', { book_id: book.book_id, barcode: `${TAG}-1`.slice(-20), shelf_location: 'Z-99' })).body;
  copy2 = (await admin('POST', '/api/copies', { book_id: book.book_id, barcode: `${TAG}-2`.slice(-20), shelf_location: 'Z-99' })).body;
  assert.equal(copy1.status, 'Available');
  assert.equal((await admin('POST', '/api/copies', { book_id: book.book_id, barcode: copy1.barcode, shelf_location: 'Z-99' })).status, 409);
  const b = (await admin('GET', `/api/books/${book.book_id}`)).body;
  assert.equal(b.total_copies, 2);
  assert.equal(b.available_copies, 2);
  assert.equal((await admin('DELETE', `/api/books/${book.book_id}`)).status, 409, 'cannot delete a book that has copies');
});

test('members: add, validate, search, edit', async () => {
  const mk = async (n, type = 'Student') => {
    const r = await admin('POST', '/api/members', { first_name: n, last_name: TAG, email: `${n}.${TAG}@example.com`, membership_type: type });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    made.members.push(r.body.member_id);
    return r.body;
  };
  memA = await mk('alice'); memB = await mk('bob'); memC = await mk('carol', 'Public');
  assert.equal((await admin('POST', '/api/members', { first_name: 'x', last_name: 'y', email: 'not-an-email', membership_type: 'Student' })).status, 400);
  assert.equal((await admin('POST', '/api/members', { first_name: 'x', last_name: 'y', email: memA.email, membership_type: 'Student' })).status, 409);
  assert.equal((await admin('POST', '/api/members', { first_name: 'x', last_name: 'y', email: 'q@example.com', membership_type: 'VIP' })).status, 400);
  assert.equal((await admin('GET', `/api/members?q=${TAG}`)).body.length, 3);
  const e = await admin('PUT', `/api/members/${memC.member_id}`, { ...memC, phone: '+91 99999 00000' });
  assert.equal(e.body.phone, '+91 99999 00000');
});

test('loans: issue in a transaction, block double issue, validate availability', async () => {
  const r = await clerk('POST', '/api/loans', { member_id: memA.member_id, copy_id: copy1.copy_id });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.loan_status, 'Active');
  const due = new Date(r.body.loan_date); due.setUTCDate(due.getUTCDate() + 14);
  assert.equal(r.body.due_date, due.toISOString().slice(0, 10), 'default 14-day loan');
  assert.equal((await admin('GET', `/api/copies/${copy1.copy_id}`)).body.status, 'On Loan');

  const again = await admin('POST', '/api/loans', { member_id: memB.member_id, copy_id: copy1.copy_id });
  assert.equal(again.status, 409, 'copy already on loan');
  assert.equal((await admin('POST', '/api/loans', { member_id: 99999999, copy_id: copy2.copy_id })).status, 404);
  assert.equal((await admin('POST', '/api/loans', { member_id: memB.member_id, barcode: 'NOPE-0000' })).status, 404);
  assert.equal((await admin('POST', '/api/loans', { member_id: memB.member_id })).status, 400);
  const future = await admin('POST', '/api/loans', { member_id: memB.member_id, copy_id: copy2.copy_id, loan_date: '2999-01-01' });
  assert.equal(future.status, 400);
  assert.equal((await admin('GET', `/api/books/${book.book_id}`)).body.available_copies, 1);
});

test('returns: process return, refuse duplicate return, restore availability', async () => {
  const loan = (await admin('GET', `/api/loans?member_id=${memA.member_id}&status=open`)).body[0];
  const r = await admin('POST', `/api/loans/${loan.loan_id}/return`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.days_late, 0);
  assert.equal(r.body.fine, null);
  assert.equal(r.body.loan.loan_status, 'Returned');
  const dup = await admin('POST', `/api/loans/${loan.loan_id}/return`, {});
  assert.equal(dup.status, 409, 'duplicate return is refused');
  assert.equal((await admin('GET', `/api/copies/${copy1.copy_id}`)).body.status, 'Available');
});

test('fines: overdue return creates a fine; pay it; outstanding balances', async () => {
  // A loan that started 30 days ago with a 14-day period is 16 days late today.
  const start = (await query('SELECT DATE_SUB(CURDATE(), INTERVAL 30 DAY) AS d'))[0].d;
  const issued = await admin('POST', '/api/loans', { member_id: memB.member_id, copy_id: copy2.copy_id, loan_date: start });
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  assert.equal(issued.body.loan_status, 'Overdue');
  assert.equal(issued.body.days_overdue, 16);

  const accrued = (await admin('GET', '/api/fines/accrued')).body.find((x) => x.loan_id === issued.body.loan_id);
  assert.equal(accrued.accrued_amount, 80);
  const bal = (await admin('GET', '/api/fines/balances')).body.find((x) => x.member_id === memB.member_id);
  assert.equal(bal.total_outstanding, 80);

  const blocked = await admin('POST', '/api/loans', { member_id: memB.member_id, copy_id: copy1.copy_id });
  assert.equal(blocked.status, 409, 'members with overdue books cannot borrow');

  const ret = await admin('POST', `/api/loans/${issued.body.loan_id}/return`, { copy_condition: 'Good' });
  assert.equal(ret.body.days_late, 16);
  assert.equal(ret.body.fine.amount, 80);
  assert.equal(ret.body.fine.status, 'Unpaid');

  const fineId = ret.body.fine.fine_id;
  assert.equal((await admin('POST', '/api/fines', { loan_id: issued.body.loan_id, amount: 5, reason: 'x' })).status, 409, 'one fine per loan');
  assert.equal((await clerk('POST', `/api/fines/${fineId}/waive`)).status, 403, 'clerks cannot waive fines');
  const paid = await clerk('POST', `/api/fines/${fineId}/pay`);
  assert.equal(paid.status, 200);
  assert.equal(paid.body.status, 'Paid');
  assert.ok(paid.body.paid_date);
  assert.equal((await clerk('POST', `/api/fines/${fineId}/pay`)).status, 409, 'cannot pay twice');
});

test('reservations: hold returned copy for the next member in the queue', async () => {
  // A borrows both copies' worth: copy1 to A, copy2 to C (Public member).
  const l1 = (await admin('POST', '/api/loans', { member_id: memA.member_id, copy_id: copy1.copy_id })).body;
  const l2 = (await admin('POST', '/api/loans', { member_id: memC.member_id, copy_id: copy2.copy_id })).body;
  assert.ok(l1.loan_id && l2.loan_id);

  const res = await admin('POST', '/api/reservations', { member_id: memB.member_id, book_id: book.book_id });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.status, 'Pending');
  assert.equal((await admin('POST', '/api/reservations', { member_id: memB.member_id, book_id: book.book_id })).status, 409, 'no duplicate reservation');
  assert.equal((await admin('POST', '/api/reservations', { member_id: memA.member_id, book_id: book.book_id })).status, 409, 'already holds a copy');

  // A returns copy1 -> it is held (Reserved) for B, not put back on the shelf.
  await admin('POST', `/api/loans/${l1.loan_id}/return`, {});
  assert.equal((await admin('GET', `/api/copies/${copy1.copy_id}`)).body.status, 'Reserved');
  const steal = await admin('POST', '/api/loans', { member_id: memA.member_id, copy_id: copy1.copy_id });
  assert.equal(steal.status, 409, 'held copy cannot go to someone else');

  const ok = await admin('POST', '/api/loans', { member_id: memB.member_id, copy_id: copy1.copy_id });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  assert.equal((await admin('GET', `/api/reservations/${res.body.reservation_id}`)).body.status, 'Fulfilled');

  // Cancel flow: A reserves while both copies are out, then cancels.
  const r2 = (await admin('POST', '/api/reservations', { member_id: memA.member_id, book_id: book.book_id })).body;
  const c = await admin('POST', `/api/reservations/${r2.reservation_id}/cancel`);
  assert.equal(c.body.status, 'Cancelled');
  assert.equal((await admin('POST', `/api/reservations/${r2.reservation_id}/cancel`)).status, 409);

  await admin('POST', `/api/loans/${ok.body.loan_id}/return`, {});
  await admin('POST', `/api/loans/${l2.loan_id}/return`, {});
  assert.equal((await admin('GET', `/api/books/${book.book_id}`)).body.available_copies, 2);
});

test('borrowing rules: loan limit and suspended members', async () => {
  // Public members may hold 2 books.
  const copy3 = (await admin('POST', '/api/copies', { book_id: book.book_id, barcode: `${TAG}-3`.slice(-20), shelf_location: 'Z-99' })).body;
  assert.equal((await admin('POST', '/api/loans', { member_id: memC.member_id, copy_id: copy1.copy_id })).status, 201);
  assert.equal((await admin('POST', '/api/loans', { member_id: memC.member_id, copy_id: copy2.copy_id })).status, 201);
  const over = await admin('POST', '/api/loans', { member_id: memC.member_id, copy_id: copy3.copy_id });
  assert.equal(over.status, 409);
  assert.match(over.body.error, /limit/i);

  await admin('PUT', `/api/members/${memA.member_id}`, { ...memA, status: 'Suspended' });
  const susp = await admin('POST', '/api/loans', { member_id: memA.member_id, copy_id: copy3.copy_id });
  assert.equal(susp.status, 409);
  assert.match(susp.body.error, /Suspended/);
});

test('member history and role-based permissions', async () => {
  const h = (await admin('GET', `/api/members/${memB.member_id}`)).body;
  assert.ok(h.loans.length >= 2, 'borrowing history listed');
  assert.ok(h.reservations.length >= 1);
  assert.equal((await clerk('DELETE', `/api/members/${memB.member_id}`)).status, 403, 'clerks cannot delete');
  assert.equal((await admin('DELETE', `/api/members/${memB.member_id}`)).status, 409, 'members with history are kept');
  assert.equal((await clerk('PUT', `/api/staff/${made.staff[1]}/account`, { password: 'Another123' })).status, 403);
  const staff = (await admin('GET', '/api/staff')).body;
  assert.ok(staff.every((s) => s.password_hash === undefined));
});
