import { Router } from 'express';
import { query, queryOne } from '../db.js';
import { config } from '../config.js';
import { ah } from '../errors.js';
import { LOAN_SELECT } from '../services/circulation.js';

const r = Router();

r.get('/', ah(async (req, res) => {
  const stats = await queryOne(
    `SELECT
       (SELECT COUNT(*) FROM books)                                                      AS total_titles,
       (SELECT COUNT(*) FROM book_copies)                                                AS total_copies,
       (SELECT COUNT(*) FROM book_copies WHERE status = 'Available')                     AS available_copies,
       (SELECT COUNT(*) FROM members)                                                    AS total_members,
       (SELECT COUNT(*) FROM members WHERE status = 'Active')                            AS active_members,
       (SELECT COUNT(*) FROM loans WHERE return_date IS NULL)                            AS active_loans,
       (SELECT COUNT(*) FROM loans WHERE return_date IS NULL AND due_date < CURDATE())   AS overdue_loans,
       (SELECT COUNT(*) FROM reservations WHERE status = 'Pending')                      AS pending_reservations,
       (SELECT COALESCE(SUM(amount), 0) FROM fines WHERE status = 'Unpaid')              AS unpaid_fines,
       (SELECT COUNT(*) FROM fines WHERE status = 'Unpaid')                              AS unpaid_fine_count,
       (SELECT COALESCE(SUM(amount), 0) FROM fines WHERE status = 'Paid')                AS collected_fines,
       (SELECT COALESCE(ROUND(SUM(DATEDIFF(CURDATE(), due_date)) * ?, 2), 0)
          FROM loans WHERE return_date IS NULL AND due_date < CURDATE())                 AS accruing_fines,
       CURDATE() AS today`, [config.library.finePerDay]);

  const copiesByStatus = await query('SELECT status, COUNT(*) AS n FROM book_copies GROUP BY status ORDER BY n DESC');
  const loansByCategory = await query(
    `SELECT c.name AS category, COUNT(l.loan_id) AS loans
       FROM categories c
       LEFT JOIN books b ON b.category_id = c.category_id
       LEFT JOIN book_copies bc ON bc.book_id = b.book_id
       LEFT JOIN loans l ON l.copy_id = bc.copy_id
      GROUP BY c.category_id, c.name ORDER BY loans DESC, c.name`);
  const overdue = await query(`${LOAN_SELECT} WHERE l.return_date IS NULL AND l.due_date < CURDATE() ORDER BY l.due_date LIMIT 10`);
  const dueSoon = await query(
    `${LOAN_SELECT} WHERE l.return_date IS NULL AND l.due_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 3 DAY)
      ORDER BY l.due_date LIMIT 10`);
  const recent = await query(`${LOAN_SELECT} ORDER BY l.loan_id DESC LIMIT 8`);

  res.json({ stats, copiesByStatus, loansByCategory, overdue, dueSoon, recent, rules: config.library });
}));

export default r;
