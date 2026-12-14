// Circulation rules: issuing, returning, reservation holds and fines.
// Every exported function that changes data runs inside ONE transaction and
// locks the rows it depends on (SELECT ... FOR UPDATE), so two librarians can
// never issue the same copy at the same time or return a loan twice.
import { query, queryOne, withTransaction } from '../db.js';
import { config } from '../config.js';
import { HttpError, badRequest, notFound, conflict } from '../errors.js';

const L = config.library;

/**
 * Keeps "Reserved" copies in step with the reservation queue of one book:
 * number of Reserved copies = min(pending reservations, copies on the shelf).
 * Extra holds are released back to Available; missing holds take Available copies.
 */
export async function syncHolds(conn, bookId) {
  const { pending } = await queryOne(
    `SELECT COUNT(*) AS pending FROM reservations
      WHERE book_id = ? AND status = 'Pending' AND expiry_date >= CURDATE()`, [bookId], conn);
  const { reserved } = await queryOne(
    `SELECT COUNT(*) AS reserved FROM book_copies WHERE book_id = ? AND status = 'Reserved'`, [bookId], conn);
  if (reserved > pending) {
    await query(`UPDATE book_copies SET status = 'Available'
                  WHERE book_id = ? AND status = 'Reserved' ORDER BY copy_id LIMIT ?`, [bookId, reserved - pending], conn);
  } else if (reserved < pending) {
    await query(`UPDATE book_copies SET status = 'Reserved'
                  WHERE book_id = ? AND status = 'Available' ORDER BY copy_id LIMIT ?`, [bookId, pending - reserved], conn);
  }
}

/** Issue a copy to a member. Returns the new loan. */
export function issueLoan({ memberId, copyId, barcode, loanDays, loanDate, staffId }) {
  return withTransaction(async (conn) => {
    const today = (await queryOne('SELECT CURDATE() AS d', [], conn)).d;
    const start = loanDate || today;
    if (start > today) throw badRequest('loan_date: cannot be in the future');
    const { too_old } = await queryOne('SELECT ? < DATE_SUB(CURDATE(), INTERVAL 60 DAY) AS too_old', [start], conn);
    if (too_old) throw badRequest('loan_date: cannot be more than 60 days in the past');
    const days = loanDays ?? L.loanDays;

    // 1. Member must exist and be Active (row locked for the rest of the transaction).
    const member = await queryOne(
      'SELECT member_id, first_name, last_name, membership_type, status FROM members WHERE member_id = ? FOR UPDATE',
      [memberId], conn);
    if (!member) throw notFound('Member');
    if (member.status !== 'Active') throw conflict(`Member is ${member.status} and cannot borrow books`);

    // 2. Borrowing limits: max books held, no overdue books, unpaid fines under threshold.
    const stats = await queryOne(
      `SELECT
         (SELECT COUNT(*) FROM loans WHERE member_id = ? AND return_date IS NULL)                         AS open_loans,
         (SELECT COUNT(*) FROM loans WHERE member_id = ? AND return_date IS NULL AND due_date < CURDATE()) AS overdue,
         (SELECT COALESCE(SUM(f.amount), 0) FROM fines f JOIN loans l ON l.loan_id = f.loan_id
           WHERE l.member_id = ? AND f.status = 'Unpaid')                                               AS unpaid`,
      [memberId, memberId, memberId], conn);
    const limit = L.loanLimits[member.membership_type] ?? 2;
    if (stats.open_loans >= limit) throw conflict(`Loan limit reached: ${member.membership_type} members may hold ${limit} book(s) at a time`);
    if (stats.overdue > 0) throw conflict(`Member has ${stats.overdue} overdue book(s); they must be returned first`);
    if (stats.unpaid >= L.fineBlockThreshold) throw conflict(`Member owes ${stats.unpaid.toFixed(2)} in unpaid fines (limit ${L.fineBlockThreshold.toFixed(2)})`);

    // 3. Copy must exist and be on the shelf (row locked).
    const copy = await queryOne(
      `SELECT bc.copy_id, bc.book_id, bc.barcode, bc.status, b.title
         FROM book_copies bc JOIN books b ON b.book_id = bc.book_id
        WHERE ${copyId ? 'bc.copy_id = ?' : 'bc.barcode = ?'} FOR UPDATE`,
      [copyId || barcode], conn);
    if (!copy) throw notFound('Book copy');

    const openOnCopy = await queryOne('SELECT loan_id FROM loans WHERE copy_id = ? AND return_date IS NULL FOR UPDATE', [copy.copy_id], conn);
    if (openOnCopy) throw conflict(`Copy ${copy.barcode} is already on loan (loan #${openOnCopy.loan_id})`);

    const myReservation = await queryOne(
      `SELECT reservation_id FROM reservations
        WHERE book_id = ? AND member_id = ? AND status = 'Pending' AND expiry_date >= CURDATE()
        ORDER BY reservation_date, reservation_id LIMIT 1 FOR UPDATE`, [copy.book_id, memberId], conn);

    if (copy.status === 'Reserved') {
      // A held copy may only go to a member near the front of the queue.
      const { rank } = myReservation ? await queryOne(
        `SELECT COUNT(*) AS \`rank\` FROM reservations r
          WHERE r.book_id = ? AND r.status = 'Pending' AND r.expiry_date >= CURDATE()
            AND (r.reservation_date, r.reservation_id) <=
                (SELECT reservation_date, reservation_id FROM reservations WHERE reservation_id = ?)`,
        [copy.book_id, myReservation.reservation_id], conn) : { rank: Infinity };
      const { held } = await queryOne(`SELECT COUNT(*) AS held FROM book_copies WHERE book_id = ? AND status = 'Reserved'`, [copy.book_id], conn);
      if (rank > held) throw conflict(`Copy ${copy.barcode} is being held for another member's reservation`);
    } else if (copy.status !== 'Available') {
      throw conflict(`Copy ${copy.barcode} is not available (status: ${copy.status})`);
    }

    // 4. Create the loan and mark the copy as On Loan.
    const ins = await query(
      `INSERT INTO loans (copy_id, member_id, issued_by, loan_date, due_date)
       VALUES (?, ?, ?, ?, DATE_ADD(?, INTERVAL ? DAY))`,
      [copy.copy_id, memberId, staffId, start, start, days], conn);
    await query(`UPDATE book_copies SET status = 'On Loan' WHERE copy_id = ?`, [copy.copy_id], conn);

    // 5. If the member had reserved this title, the reservation is now fulfilled.
    if (myReservation) {
      await query(`UPDATE reservations SET status = 'Fulfilled' WHERE reservation_id = ?`, [myReservation.reservation_id], conn);
    }
    await syncHolds(conn, copy.book_id);

    return getLoan(ins.insertId, conn);
  });
}

/** Return a loan. Creates a late fine automatically when the book is overdue. */
export function returnLoan({ loanId, returnDate, copyCondition }) {
  return withTransaction(async (conn) => {
    const loan = await queryOne(
      `SELECT l.loan_id, l.copy_id, l.loan_date, l.due_date, l.return_date, bc.book_id
         FROM loans l JOIN book_copies bc ON bc.copy_id = l.copy_id
        WHERE l.loan_id = ? FOR UPDATE`, [loanId], conn);
    if (!loan) throw notFound('Loan');
    if (loan.return_date) throw conflict(`Loan #${loanId} was already returned on ${loan.return_date}`);

    const today = (await queryOne('SELECT CURDATE() AS d', [], conn)).d;
    const ret = returnDate || today;
    if (ret > today) throw badRequest('return_date: cannot be in the future');
    if (ret < loan.loan_date) throw badRequest('return_date: cannot be before the loan date');

    await query('SELECT copy_id FROM book_copies WHERE copy_id = ? FOR UPDATE', [loan.copy_id], conn);
    await query('UPDATE loans SET return_date = ? WHERE loan_id = ?', [ret, loanId], conn);

    // Damaged books go to Maintenance; otherwise back on the shelf.
    const newStatus = copyCondition === 'Damaged' ? 'Maintenance' : 'Available';
    if (copyCondition) {
      await query('UPDATE book_copies SET status = ?, copy_condition = ? WHERE copy_id = ?', [newStatus, copyCondition, loan.copy_id], conn);
    } else {
      await query('UPDATE book_copies SET status = ? WHERE copy_id = ?', [newStatus, loan.copy_id], conn);
    }

    // Late fine: FINE_PER_DAY x days late (one fine per loan, enforced by UNIQUE(loan_id)).
    const { days_late } = await queryOne('SELECT GREATEST(DATEDIFF(?, ?), 0) AS days_late', [ret, loan.due_date], conn);
    let fine = null;
    if (days_late > 0) {
      const existing = await queryOne('SELECT fine_id FROM fines WHERE loan_id = ? FOR UPDATE', [loanId], conn);
      if (!existing) {
        const amount = Math.round(days_late * L.finePerDay * 100) / 100;
        const f = await query(
          `INSERT INTO fines (loan_id, amount, reason, issued_date, status) VALUES (?, ?, ?, ?, 'Unpaid')`,
          [loanId, amount, `Late return (${days_late} day${days_late === 1 ? '' : 's'})`, ret], conn);
        fine = await queryOne('SELECT * FROM fines WHERE fine_id = ?', [f.insertId], conn);
      }
    }

    // A returned copy goes to the next member waiting for this title, if any.
    await syncHolds(conn, loan.book_id);

    return { loan: await getLoan(loanId, conn), days_late, fine };
  });
}

/** Place a reservation (hold) on a title. */
export function createReservation({ memberId, bookId, days }) {
  return withTransaction(async (conn) => {
    const member = await queryOne('SELECT status FROM members WHERE member_id = ? FOR UPDATE', [memberId], conn);
    if (!member) throw notFound('Member');
    if (member.status !== 'Active') throw conflict(`Member is ${member.status} and cannot reserve books`);
    const book = await queryOne('SELECT book_id FROM books WHERE book_id = ? FOR UPDATE', [bookId], conn);
    if (!book) throw notFound('Book');

    const dup = await queryOne(
      `SELECT reservation_id FROM reservations WHERE member_id = ? AND book_id = ? AND status = 'Pending' AND expiry_date >= CURDATE()`,
      [memberId, bookId], conn);
    if (dup) throw conflict(`Member already has a pending reservation (#${dup.reservation_id}) for this book`);

    const holding = await queryOne(
      `SELECT l.loan_id FROM loans l JOIN book_copies bc ON bc.copy_id = l.copy_id
        WHERE l.member_id = ? AND bc.book_id = ? AND l.return_date IS NULL`, [memberId, bookId], conn);
    if (holding) throw conflict('Member already has a copy of this book on loan');

    const { copies } = await queryOne(`SELECT COUNT(*) AS copies FROM book_copies WHERE book_id = ? AND status <> 'Lost'`, [bookId], conn);
    if (!copies) throw conflict('This book has no copies in the library to reserve');

    const ins = await query(
      `INSERT INTO reservations (book_id, member_id, reservation_date, expiry_date, status)
       VALUES (?, ?, CURDATE(), DATE_ADD(CURDATE(), INTERVAL ? DAY), 'Pending')`,
      [bookId, memberId, days ?? L.reservationDays], conn);
    await syncHolds(conn, bookId);
    return getReservation(ins.insertId, conn);
  });
}

export function cancelReservation(reservationId) {
  return withTransaction(async (conn) => {
    const r = await queryOne('SELECT reservation_id, book_id, status FROM reservations WHERE reservation_id = ? FOR UPDATE', [reservationId], conn);
    if (!r) throw notFound('Reservation');
    if (r.status !== 'Pending') throw conflict(`Reservation is already ${r.status}`);
    await query(`UPDATE reservations SET status = 'Cancelled' WHERE reservation_id = ?`, [reservationId], conn);
    await syncHolds(conn, r.book_id);
    return getReservation(reservationId, conn);
  });
}

/** Marks every pending reservation past its expiry date as Expired and frees its held copy. */
export function expireReservations() {
  return withTransaction(async (conn) => {
    const rows = await query(
      `SELECT reservation_id, book_id FROM reservations WHERE status = 'Pending' AND expiry_date < CURDATE() FOR UPDATE`, [], conn);
    if (!rows.length) return { expired: 0 };
    await query(`UPDATE reservations SET status = 'Expired' WHERE reservation_id IN (?)`, [rows.map((x) => x.reservation_id)], conn);
    for (const bookId of new Set(rows.map((x) => x.book_id))) await syncHolds(conn, bookId);
    return { expired: rows.length };
  });
}

// ---------- read helpers ----------

export const LOAN_SELECT = `
  SELECT l.loan_id, l.copy_id, l.member_id, l.issued_by, l.loan_date, l.due_date, l.return_date,
         bc.barcode, b.book_id, b.title, b.isbn,
         CONCAT(m.first_name, ' ', m.last_name) AS member_name, m.email AS member_email,
         CONCAT(s.first_name, ' ', s.last_name) AS issued_by_name,
         CASE WHEN l.return_date IS NOT NULL THEN 'Returned'
              WHEN l.due_date < CURDATE() THEN 'Overdue' ELSE 'Active' END AS loan_status,
         CASE WHEN l.return_date IS NULL THEN GREATEST(DATEDIFF(CURDATE(), l.due_date), 0)
              ELSE GREATEST(DATEDIFF(l.return_date, l.due_date), 0) END AS days_overdue,
         f.fine_id, f.amount AS fine_amount, f.status AS fine_status
    FROM loans l
    JOIN book_copies bc ON bc.copy_id = l.copy_id
    JOIN books b        ON b.book_id = bc.book_id
    JOIN members m      ON m.member_id = l.member_id
    JOIN staff s        ON s.staff_id = l.issued_by
    LEFT JOIN fines f   ON f.loan_id = l.loan_id`;

export async function getLoan(loanId, conn) {
  const row = await queryOne(`${LOAN_SELECT} WHERE l.loan_id = ?`, [loanId], conn);
  if (!row) throw notFound('Loan');
  return row;
}

export const RESERVATION_SELECT = `
  SELECT r.reservation_id, r.book_id, r.member_id, r.reservation_date, r.expiry_date,
         CASE WHEN r.status = 'Pending' AND r.expiry_date < CURDATE() THEN 'Expired (pending update)' ELSE r.status END AS display_status,
         r.status, b.title, CONCAT(m.first_name, ' ', m.last_name) AS member_name,
         (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = r.book_id AND bc.status = 'Available') AS available_copies,
         (SELECT COUNT(*) FROM book_copies bc WHERE bc.book_id = r.book_id AND bc.status = 'Reserved') AS held_copies
    FROM reservations r
    JOIN books b   ON b.book_id = r.book_id
    JOIN members m ON m.member_id = r.member_id`;

export async function getReservation(id, conn) {
  const row = await queryOne(`${RESERVATION_SELECT} WHERE r.reservation_id = ?`, [id], conn);
  if (!row) throw notFound('Reservation');
  return row;
}

export { HttpError };
