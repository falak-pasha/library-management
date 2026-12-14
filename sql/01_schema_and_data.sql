-- =====================================================================
--  Library Management System  -  schema + sample data
--  Target : MySQL 26.10 on 127.0.0.1:3306  (Workbench: "Library Management")
--  Run    : mysql -u root -h 127.0.0.1 -P 3306 -p < 01_schema_and_data.sql
--           or open in Workbench and press Ctrl/Cmd+Shift+Enter
--
--  Note: CREATE DATABASE has no IF NOT EXISTS on purpose, so this script
--  can never silently mix with or overwrite an existing database.
--  To rebuild from scratch, run 00_reset.sql first.
--  ISBNs are those of real published editions; member/staff contact
--  details are fictitious (example.com, dummy phone numbers).
-- =====================================================================

CREATE DATABASE library_management
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_0900_ai_ci;

USE library_management;

-- ---------------------------------------------------------------------
-- 1. publishers
-- ---------------------------------------------------------------------
CREATE TABLE publishers (
  publisher_id  INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  name          VARCHAR(120)   NOT NULL,
  city          VARCHAR(80)    NULL,
  country       VARCHAR(80)    NULL,
  website       VARCHAR(200)   NULL,
  CONSTRAINT pk_publishers      PRIMARY KEY (publisher_id),
  CONSTRAINT uq_publishers_name UNIQUE (name)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- 2. categories
-- ---------------------------------------------------------------------
CREATE TABLE categories (
  category_id   INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  name          VARCHAR(60)    NOT NULL,
  description   VARCHAR(255)   NULL,
  CONSTRAINT pk_categories      PRIMARY KEY (category_id),
  CONSTRAINT uq_categories_name UNIQUE (name)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- 3. authors
-- ---------------------------------------------------------------------
CREATE TABLE authors (
  author_id     INT UNSIGNED       NOT NULL AUTO_INCREMENT,
  first_name    VARCHAR(60)        NOT NULL,
  last_name     VARCHAR(60)        NOT NULL,
  nationality   VARCHAR(60)        NULL,
  birth_year    SMALLINT UNSIGNED  NULL,
  CONSTRAINT pk_authors            PRIMARY KEY (author_id),
  CONSTRAINT ck_authors_birth_year CHECK (birth_year IS NULL OR birth_year BETWEEN 1000 AND 2100),
  INDEX idx_authors_name (last_name, first_name)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- 4. books  (one row per title / edition)
-- ---------------------------------------------------------------------
CREATE TABLE books (
  book_id           INT UNSIGNED       NOT NULL AUTO_INCREMENT,
  isbn              CHAR(13)           NOT NULL,
  title             VARCHAR(255)       NOT NULL,
  publisher_id      INT UNSIGNED       NOT NULL,
  category_id       INT UNSIGNED       NOT NULL,
  publication_year  SMALLINT UNSIGNED  NOT NULL,
  edition           TINYINT UNSIGNED   NOT NULL DEFAULT 1,
  language          VARCHAR(30)        NOT NULL DEFAULT 'English',
  pages             SMALLINT UNSIGNED  NULL,
  CONSTRAINT pk_books            PRIMARY KEY (book_id),
  CONSTRAINT uq_books_isbn       UNIQUE (isbn),
  CONSTRAINT ck_books_isbn       CHECK (isbn REGEXP '^[0-9]{13}$'),
  CONSTRAINT ck_books_year       CHECK (publication_year BETWEEN 1450 AND 2100),
  CONSTRAINT ck_books_edition    CHECK (edition >= 1),
  CONSTRAINT ck_books_pages      CHECK (pages IS NULL OR pages > 0),
  CONSTRAINT fk_books_publisher  FOREIGN KEY (publisher_id)
      REFERENCES publishers (publisher_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_books_category   FOREIGN KEY (category_id)
      REFERENCES categories (category_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  INDEX idx_books_title (title)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- 5. book_authors  (M:N between books and authors)
-- ---------------------------------------------------------------------
CREATE TABLE book_authors (
  book_id       INT UNSIGNED      NOT NULL,
  author_id     INT UNSIGNED      NOT NULL,
  author_order  TINYINT UNSIGNED  NOT NULL DEFAULT 1,
  CONSTRAINT pk_book_authors        PRIMARY KEY (book_id, author_id),
  CONSTRAINT ck_book_authors_order  CHECK (author_order >= 1),
  CONSTRAINT fk_book_authors_book   FOREIGN KEY (book_id)
      REFERENCES books (book_id)     ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_book_authors_author FOREIGN KEY (author_id)
      REFERENCES authors (author_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  INDEX idx_book_authors_author (author_id)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- 6. book_copies  (physical items on the shelf)
-- ---------------------------------------------------------------------
CREATE TABLE book_copies (
  copy_id           INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  book_id           INT UNSIGNED  NOT NULL,
  barcode           VARCHAR(20)   NOT NULL,
  acquisition_date  DATE          NOT NULL,
  shelf_location    VARCHAR(10)   NOT NULL,
  copy_condition    ENUM('New','Good','Fair','Damaged') NOT NULL DEFAULT 'New',
  status            ENUM('Available','On Loan','Reserved','Maintenance','Lost')
                                  NOT NULL DEFAULT 'Available',
  CONSTRAINT pk_book_copies         PRIMARY KEY (copy_id),
  CONSTRAINT uq_book_copies_barcode UNIQUE (barcode),
  CONSTRAINT fk_book_copies_book    FOREIGN KEY (book_id)
      REFERENCES books (book_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  INDEX idx_book_copies_status (book_id, status)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- 7. members
-- ---------------------------------------------------------------------
CREATE TABLE members (
  member_id        INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  first_name       VARCHAR(60)   NOT NULL,
  last_name        VARCHAR(60)   NOT NULL,
  email            VARCHAR(120)  NOT NULL,
  phone            VARCHAR(20)   NULL,
  address          VARCHAR(255)  NULL,
  membership_type  ENUM('Student','Faculty','Public') NOT NULL DEFAULT 'Student',
  join_date        DATE          NOT NULL,
  status           ENUM('Active','Suspended','Expired') NOT NULL DEFAULT 'Active',
  CONSTRAINT pk_members        PRIMARY KEY (member_id),
  CONSTRAINT uq_members_email  UNIQUE (email),
  CONSTRAINT ck_members_email  CHECK (email LIKE '%_@_%._%'),
  INDEX idx_members_name (last_name, first_name)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- 8. staff
-- ---------------------------------------------------------------------
CREATE TABLE staff (
  staff_id     INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  first_name   VARCHAR(60)   NOT NULL,
  last_name    VARCHAR(60)   NOT NULL,
  email        VARCHAR(120)  NOT NULL,
  role         ENUM('Librarian','Assistant Librarian','Clerk','Administrator') NOT NULL,
  hire_date    DATE          NOT NULL,
  CONSTRAINT pk_staff        PRIMARY KEY (staff_id),
  CONSTRAINT uq_staff_email  UNIQUE (email),
  CONSTRAINT ck_staff_email  CHECK (email LIKE '%_@_%._%')
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- 9. loans  (a copy issued to a member by a staff member)
-- ---------------------------------------------------------------------
CREATE TABLE loans (
  loan_id      INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  copy_id      INT UNSIGNED  NOT NULL,
  member_id    INT UNSIGNED  NOT NULL,
  issued_by    INT UNSIGNED  NOT NULL,
  loan_date    DATE          NOT NULL,
  due_date     DATE          NOT NULL,
  return_date  DATE          NULL,
  CONSTRAINT pk_loans          PRIMARY KEY (loan_id),
  CONSTRAINT ck_loans_due      CHECK (due_date >= loan_date),
  CONSTRAINT ck_loans_return   CHECK (return_date IS NULL OR return_date >= loan_date),
  CONSTRAINT fk_loans_copy     FOREIGN KEY (copy_id)
      REFERENCES book_copies (copy_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_loans_member   FOREIGN KEY (member_id)
      REFERENCES members (member_id)   ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_loans_staff    FOREIGN KEY (issued_by)
      REFERENCES staff (staff_id)      ON UPDATE CASCADE ON DELETE RESTRICT,
  INDEX idx_loans_member (member_id),
  INDEX idx_loans_open   (return_date, due_date)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- 10. reservations  (a member holds a title, not a specific copy)
-- ---------------------------------------------------------------------
CREATE TABLE reservations (
  reservation_id    INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  book_id           INT UNSIGNED  NOT NULL,
  member_id         INT UNSIGNED  NOT NULL,
  reservation_date  DATE          NOT NULL,
  expiry_date       DATE          NOT NULL,
  status            ENUM('Pending','Fulfilled','Cancelled','Expired') NOT NULL DEFAULT 'Pending',
  CONSTRAINT pk_reservations         PRIMARY KEY (reservation_id),
  CONSTRAINT ck_reservations_expiry  CHECK (expiry_date >= reservation_date),
  CONSTRAINT fk_reservations_book    FOREIGN KEY (book_id)
      REFERENCES books (book_id)     ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_reservations_member  FOREIGN KEY (member_id)
      REFERENCES members (member_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  INDEX idx_reservations_queue (book_id, status, reservation_date)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- 11. fines  (at most one fine per loan)
-- ---------------------------------------------------------------------
CREATE TABLE fines (
  fine_id      INT UNSIGNED   NOT NULL AUTO_INCREMENT,
  loan_id      INT UNSIGNED   NOT NULL,
  amount       DECIMAL(8,2)   NOT NULL,
  reason       VARCHAR(120)   NOT NULL,
  issued_date  DATE           NOT NULL,
  paid_date    DATE           NULL,
  status       ENUM('Unpaid','Paid','Waived') NOT NULL DEFAULT 'Unpaid',
  CONSTRAINT pk_fines            PRIMARY KEY (fine_id),
  CONSTRAINT uq_fines_loan       UNIQUE (loan_id),
  CONSTRAINT ck_fines_amount     CHECK (amount >= 0),
  CONSTRAINT ck_fines_paid_date  CHECK (paid_date IS NULL OR paid_date >= issued_date),
  CONSTRAINT ck_fines_paid       CHECK (status <> 'Paid' OR paid_date IS NOT NULL),
  CONSTRAINT fk_fines_loan       FOREIGN KEY (loan_id)
      REFERENCES loans (loan_id) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE = InnoDB;


-- =====================================================================
--  SAMPLE DATA
-- =====================================================================

INSERT INTO publishers (publisher_id, name, city, country, website) VALUES
 (1, 'HarperCollins',            'New York',   'USA', 'https://www.harpercollins.com'),
 (2, 'Penguin Books',            'London',     'UK',  'https://www.penguin.co.uk'),
 (3, 'Scribner',                 'New York',   'USA', 'https://www.simonandschuster.com'),
 (4, 'McGraw-Hill Education',    'New York',   'USA', 'https://www.mheducation.com'),
 (5, 'MIT Press',                'Cambridge',  'USA', 'https://mitpress.mit.edu'),
 (6, 'Pearson',                  'London',     'UK',  'https://www.pearson.com'),
 (7, 'Houghton Mifflin Harcourt','Boston',     'USA', 'https://www.hmhco.com'),
 (8, 'Bantam Books',             'New York',   'USA', 'https://www.penguinrandomhouse.com'),
 (9, 'Random House',             'New York',   'USA', 'https://www.penguinrandomhouse.com');

INSERT INTO categories (category_id, name, description) VALUES
 (1, 'Fiction',            'Modern and contemporary novels'),
 (2, 'Classic Literature', 'Enduring works of literary fiction'),
 (3, 'Computer Science',   'Programming, algorithms and databases'),
 (4, 'Science',            'Popular and academic science'),
 (5, 'History',            'World and human history'),
 (6, 'Fantasy',            'Fantasy and mythic fiction');

INSERT INTO authors (author_id, first_name, last_name, nationality, birth_year) VALUES
 ( 1, 'Harper',       'Lee',         'American', 1926),
 ( 2, 'George',       'Orwell',      'British',  1903),
 ( 3, 'Jane',         'Austen',      'British',  1775),
 ( 4, 'F. Scott',     'Fitzgerald',  'American', 1896),
 ( 5, 'Abraham',      'Silberschatz', NULL,      NULL),
 ( 6, 'Henry F.',     'Korth',        NULL,      NULL),
 ( 7, 'S.',           'Sudarshan',   'Indian',   NULL),
 ( 8, 'Thomas H.',    'Cormen',      'American', NULL),
 ( 9, 'Charles E.',   'Leiserson',   'American', NULL),
 (10, 'Ronald L.',    'Rivest',      'American', 1947),
 (11, 'Clifford',     'Stein',       'American', NULL),
 (12, 'Robert C.',    'Martin',      'American', NULL),
 (13, 'J. R. R.',     'Tolkien',     'British',  1892),
 (14, 'Yuval Noah',   'Harari',      'Israeli',  1976),
 (15, 'Stephen',      'Hawking',     'British',  1942),
 (16, 'Ramez',        'Elmasri',      NULL,      NULL),
 (17, 'Shamkant B.',  'Navathe',      NULL,      NULL),
 (18, 'Arundhati',    'Roy',         'Indian',   1961);

INSERT INTO books (book_id, isbn, title, publisher_id, category_id, publication_year, edition, language, pages) VALUES
 ( 1, '9780061120084', 'To Kill a Mockingbird',               1, 2, 2006, 1, 'English', 336),
 ( 2, '9780451524935', 'Nineteen Eighty-Four',                2, 1, 1961, 1, 'English', 328),
 ( 3, '9780141439518', 'Pride and Prejudice',                 2, 2, 2003, 1, 'English', 480),
 ( 4, '9780743273565', 'The Great Gatsby',                    3, 2, 2004, 1, 'English', 180),
 ( 5, '9780078022159', 'Database System Concepts',            4, 3, 2019, 7, 'English', 1376),
 ( 6, '9780262033848', 'Introduction to Algorithms',          5, 3, 2009, 3, 'English', 1312),
 ( 7, '9780132350884', 'Clean Code',                          6, 3, 2008, 1, 'English', 464),
 ( 8, '9780547928227', 'The Hobbit',                          7, 6, 2012, 1, 'English', 300),
 ( 9, '9780062316097', 'Sapiens: A Brief History of Humankind',1, 5, 2015, 1, 'English', 464),
 (10, '9780553380163', 'A Brief History of Time',             8, 4, 1998, 1, 'English', 212),
 (11, '9780133970777', 'Fundamentals of Database Systems',    6, 3, 2015, 7, 'English', 1272),
 (12, '9780812979657', 'The God of Small Things',             9, 1, 2008, 1, 'English', 352);

INSERT INTO book_authors (book_id, author_id, author_order) VALUES
 ( 1,  1, 1), ( 2,  2, 1), ( 3,  3, 1), ( 4,  4, 1),
 ( 5,  5, 1), ( 5,  6, 2), ( 5,  7, 3),
 ( 6,  8, 1), ( 6,  9, 2), ( 6, 10, 3), ( 6, 11, 4),
 ( 7, 12, 1), ( 8, 13, 1), ( 9, 14, 1), (10, 15, 1),
 (11, 16, 1), (11, 17, 2), (12, 18, 1);

INSERT INTO book_copies (copy_id, book_id, barcode, acquisition_date, shelf_location, copy_condition, status) VALUES
 ( 1,  1, 'LIB-000001', '2024-06-10', 'B-02', 'Good', 'Available'),
 ( 2,  1, 'LIB-000002', '2024-06-10', 'B-02', 'Fair', 'Available'),
 ( 3,  2, 'LIB-000003', '2023-09-15', 'A-04', 'Good', 'On Loan'),
 ( 4,  2, 'LIB-000004', '2023-09-15', 'A-04', 'Damaged', 'Maintenance'),
 ( 5,  3, 'LIB-000005', '2024-01-20', 'B-03', 'Good', 'Available'),
 ( 6,  4, 'LIB-000006', '2024-01-20', 'B-03', 'Good', 'Available'),
 ( 7,  5, 'LIB-000007', '2025-07-01', 'C-01', 'New',  'Available'),
 ( 8,  5, 'LIB-000008', '2025-07-01', 'C-01', 'New',  'On Loan'),
 ( 9,  5, 'LIB-000009', '2025-07-01', 'C-01', 'New',  'Available'),
 (10,  6, 'LIB-000010', '2024-08-05', 'C-02', 'Good', 'Available'),
 (11,  6, 'LIB-000011', '2024-08-05', 'C-02', 'Good', 'On Loan'),
 (12,  7, 'LIB-000012', '2025-02-14', 'C-03', 'Good', 'Available'),
 (13,  8, 'LIB-000013', '2023-11-30', 'D-01', 'Fair', 'Available'),
 (14,  9, 'LIB-000014', '2025-03-18', 'E-01', 'Good', 'On Loan'),
 (15, 10, 'LIB-000015', '2022-05-09', 'F-01', 'Fair', 'Available'),
 (16, 11, 'LIB-000016', '2025-07-01', 'C-01', 'New',  'On Loan'),
 (17, 11, 'LIB-000017', '2025-07-01', 'C-01', 'New',  'Available'),
 (18, 12, 'LIB-000018', '2024-10-22', 'A-05', 'Good', 'On Loan');

INSERT INTO members (member_id, first_name, last_name, email, phone, address, membership_type, join_date, status) VALUES
 ( 1, 'Aarav',  'Sharma',    'aarav.sharma@example.com',    '+91-90000-00001', '12 MG Road, Bengaluru',        'Student', '2025-08-01', 'Active'),
 ( 2, 'Priya',  'Nair',      'priya.nair@example.com',      '+91-90000-00002', '45 Marine Drive, Kochi',       'Student', '2025-08-03', 'Active'),
 ( 3, 'Rohan',  'Mehta',     'rohan.mehta@example.com',     '+91-90000-00003', '7 Park Street, Kolkata',       'Faculty', '2024-06-15', 'Active'),
 ( 4, 'Sara',   'Thomas',    'sara.thomas@example.com',     '+91-90000-00004', '22 Anna Salai, Chennai',       'Student', '2025-08-05', 'Active'),
 ( 5, 'Daniel', 'Fernandes', 'daniel.fernandes@example.com','+91-90000-00005', '3 Panjim Road, Goa',           'Public',  '2025-01-10', 'Active'),
 ( 6, 'Ananya', 'Iyer',      'ananya.iyer@example.com',     '+91-90000-00006', '18 Jubilee Hills, Hyderabad',  'Faculty', '2023-07-01', 'Active'),
 ( 7, 'Kabir',  'Khan',      'kabir.khan@example.com',      '+91-90000-00007', '9 Civil Lines, Delhi',         'Student', '2025-08-07', 'Active'),
 ( 8, 'Meera',  'Joshi',     'meera.joshi@example.com',     '+91-90000-00008', '31 FC Road, Pune',             'Student', '2024-08-02', 'Suspended'),
 ( 9, 'Vikram', 'Rao',       'vikram.rao@example.com',      '+91-90000-00009', '5 Residency Road, Mysuru',     'Public',  '2026-02-20', 'Active'),
 (10, 'Fatima', 'Sheikh',    'fatima.sheikh@example.com',   '+91-90000-00010', '14 Bandra West, Mumbai',       'Student', '2025-08-09', 'Active');

INSERT INTO staff (staff_id, first_name, last_name, email, role, hire_date) VALUES
 (1, 'Neha',    'Kapoor',  'neha.kapoor@example.com',   'Librarian',           '2019-04-01'),
 (2, 'Arjun',   'Das',     'arjun.das@example.com',     'Assistant Librarian', '2021-07-12'),
 (3, 'Lakshmi', 'Menon',   'lakshmi.menon@example.com', 'Clerk',               '2023-01-09'),
 (4, 'Imran',   'Qureshi', 'imran.qureshi@example.com', 'Administrator',       '2020-10-19');

-- Loan period = 14 days. Rows with return_date NULL are still out
-- and match the copies marked 'On Loan' above.
INSERT INTO loans (loan_id, copy_id, member_id, issued_by, loan_date, due_date, return_date) VALUES
 ( 1,  7, 1, 1, '2026-10-05', '2026-10-19', '2026-10-17'),
 ( 2,  1, 2, 2, '2026-10-12', '2026-10-26', '2026-10-30'),   -- 4 days late
 ( 3, 10, 3, 1, '2026-10-20', '2026-11-03', '2026-11-02'),
 ( 4, 13, 4, 3, '2026-11-02', '2026-11-16', '2026-11-25'),   -- 9 days late
 ( 5,  3, 5, 2, '2026-11-10', '2026-11-24', NULL),           -- overdue, still out
 ( 6, 12, 6, 1, '2026-11-18', '2026-12-02', '2026-11-29'),
 ( 7,  8, 7, 2, '2026-11-25', '2026-12-09', NULL),           -- overdue, still out
 ( 8, 14, 1, 3, '2026-12-01', '2026-12-15', NULL),
 ( 9, 16,10, 1, '2026-12-03', '2026-12-17', NULL),
 (10,  5, 8, 2, '2026-09-01', '2026-09-15', '2026-10-10'),   -- 25 days late
 (11, 18, 9, 3, '2026-12-08', '2026-12-22', NULL),
 (12, 11, 2, 1, '2026-11-28', '2026-12-12', NULL);

INSERT INTO reservations (reservation_id, book_id, member_id, reservation_date, expiry_date, status) VALUES
 (1,  2, 4, '2026-11-20', '2026-12-20', 'Pending'),
 (2,  9, 3, '2026-12-02', '2027-01-02', 'Pending'),
 (3, 12, 6, '2026-12-09', '2027-01-09', 'Pending'),
 (4,  7, 6, '2026-11-15', '2026-11-30', 'Fulfilled'),
 (5,  1, 7, '2026-10-01', '2026-10-31', 'Cancelled');

-- Fine rate: 5.00 per day late
INSERT INTO fines (fine_id, loan_id, amount, reason, issued_date, paid_date, status) VALUES
 (1,  2,  20.00, 'Late return (4 days)',  '2026-10-30', '2026-10-30', 'Paid'),
 (2,  4,  45.00, 'Late return (9 days)',  '2026-11-25', NULL,         'Unpaid'),
 (3, 10, 125.00, 'Late return (25 days)', '2026-10-10', NULL,         'Unpaid');
