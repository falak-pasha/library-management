-- =====================================================================
--  Library Management System  -  inspection queries
--  Run any statement in Workbench with Cmd+Enter (cursor on it).
-- =====================================================================
USE library_management;

-- 1. All tables with engine and row counts ---------------------------
SELECT table_name, engine, table_rows, create_time
FROM   information_schema.tables
WHERE  table_schema = 'library_management'
ORDER  BY table_name;

-- 2. Exact row count per table (table_rows above is an estimate) -----
SELECT 'publishers'   AS tbl, COUNT(*) AS n FROM publishers   UNION ALL
SELECT 'categories',          COUNT(*)      FROM categories   UNION ALL
SELECT 'authors',             COUNT(*)      FROM authors      UNION ALL
SELECT 'books',               COUNT(*)      FROM books        UNION ALL
SELECT 'book_authors',        COUNT(*)      FROM book_authors UNION ALL
SELECT 'book_copies',         COUNT(*)      FROM book_copies  UNION ALL
SELECT 'members',             COUNT(*)      FROM members      UNION ALL
SELECT 'staff',               COUNT(*)      FROM staff        UNION ALL
SELECT 'loans',               COUNT(*)      FROM loans        UNION ALL
SELECT 'reservations',        COUNT(*)      FROM reservations UNION ALL
SELECT 'fines',               COUNT(*)      FROM fines;

-- 3. Every column of every table -------------------------------------
SELECT table_name, ordinal_position AS pos, column_name, column_type,
       is_nullable, column_key, column_default, extra
FROM   information_schema.columns
WHERE  table_schema = 'library_management'
ORDER  BY table_name, ordinal_position;

-- 4. All foreign-key relationships -----------------------------------
SELECT kcu.table_name   AS child_table,
       kcu.column_name  AS child_column,
       kcu.referenced_table_name  AS parent_table,
       kcu.referenced_column_name AS parent_column,
       kcu.constraint_name,
       rc.update_rule, rc.delete_rule
FROM   information_schema.key_column_usage kcu
JOIN   information_schema.referential_constraints rc
       ON  rc.constraint_schema = kcu.constraint_schema
       AND rc.constraint_name   = kcu.constraint_name
WHERE  kcu.table_schema = 'library_management'
ORDER  BY child_table, kcu.constraint_name;

-- 5. All constraints (PK / UNIQUE / FK / CHECK) ----------------------
SELECT table_name, constraint_name, constraint_type
FROM   information_schema.table_constraints
WHERE  table_schema = 'library_management'
ORDER  BY table_name, constraint_type, constraint_name;

-- 6. CHECK constraint definitions ------------------------------------
SELECT constraint_name, check_clause
FROM   information_schema.check_constraints
WHERE  constraint_schema = 'library_management'
ORDER  BY constraint_name;

-- 7. All indexes -----------------------------------------------------
SELECT table_name, index_name, non_unique, seq_in_index, column_name
FROM   information_schema.statistics
WHERE  table_schema = 'library_management'
ORDER  BY table_name, index_name, seq_in_index;

-- 8. Per-table structure (one at a time) -----------------------------
DESCRIBE publishers;   SHOW CREATE TABLE publishers;
DESCRIBE categories;   SHOW CREATE TABLE categories;
DESCRIBE authors;      SHOW CREATE TABLE authors;
DESCRIBE books;        SHOW CREATE TABLE books;
DESCRIBE book_authors; SHOW CREATE TABLE book_authors;
DESCRIBE book_copies;  SHOW CREATE TABLE book_copies;
DESCRIBE members;      SHOW CREATE TABLE members;
DESCRIBE staff;        SHOW CREATE TABLE staff;
DESCRIBE loans;        SHOW CREATE TABLE loans;
DESCRIBE reservations; SHOW CREATE TABLE reservations;
DESCRIBE fines;        SHOW CREATE TABLE fines;

-- 9. Contents of every table -----------------------------------------
SELECT * FROM publishers;
SELECT * FROM categories;
SELECT * FROM authors;
SELECT * FROM books;
SELECT * FROM book_authors;
SELECT * FROM book_copies;
SELECT * FROM members;
SELECT * FROM staff;
SELECT * FROM loans;
SELECT * FROM reservations;
SELECT * FROM fines;

-- 10. Relationship demo queries (prove the joins work) ---------------
-- Books with their authors, publisher and category
SELECT b.title,
       GROUP_CONCAT(CONCAT(a.first_name,' ',a.last_name)
                    ORDER BY ba.author_order SEPARATOR ', ') AS authors,
       p.name AS publisher, c.name AS category
FROM   books b
JOIN   book_authors ba ON ba.book_id    = b.book_id
JOIN   authors a       ON a.author_id   = ba.author_id
JOIN   publishers p    ON p.publisher_id = b.publisher_id
JOIN   categories c    ON c.category_id  = b.category_id
GROUP  BY b.book_id, b.title, p.name, c.name
ORDER  BY b.title;

-- Books currently on loan, who has them, and whether they are overdue
SELECT l.loan_id, b.title, bc.barcode,
       CONCAT(m.first_name,' ',m.last_name) AS member_name,
       l.loan_date, l.due_date,
       GREATEST(DATEDIFF(CURDATE(), l.due_date), 0) AS days_overdue
FROM   loans l
JOIN   book_copies bc ON bc.copy_id  = l.copy_id
JOIN   books b        ON b.book_id   = bc.book_id
JOIN   members m      ON m.member_id = l.member_id
WHERE  l.return_date IS NULL
ORDER  BY l.due_date;

-- Outstanding fines per member
SELECT CONCAT(m.first_name,' ',m.last_name) AS member_name, m.status,
       SUM(f.amount) AS unpaid_total
FROM   fines f
JOIN   loans l   ON l.loan_id   = f.loan_id
JOIN   members m ON m.member_id = l.member_id
WHERE  f.status = 'Unpaid'
GROUP  BY m.member_id, member_name, m.status;
