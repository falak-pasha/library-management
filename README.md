# Library Management System

A DBMS mini-project: a full-stack web application for running a library: catalogue, members, loans, returns, reservations and fines.
It's built on a normalised **MySQL** database with **Node.js + Express** and a **vanilla HTML/CSS/JavaScript** frontend.

| Layer     | Technology |
|-----------|------------|
| Database  | MySQL (`library_management`, 12 tables, InnoDB, foreign keys + CHECK constraints) |
| Backend   | Node.js 20+, Express 4, `mysql2` (parameterized queries), `express-session`, `dotenv` |
| Security  | scrypt password hashing (Node `crypto`), session cookies (`httpOnly`, `sameSite=strict`), CSP headers, input validation, login rate-limit |
| Frontend  | HTML, CSS and plain JavaScript modules: a single-page app with a hash router and no frameworks |
| Tests     | Node's built-in test runner (`node:test`) running end-to-end API tests against the real database |

---

## 1. Features

- **Login and roles.** Staff sign in with email and password. Passwords are stored only as salted **scrypt** hashes. Roles:
  - *Clerk / Assistant Librarian:* day-to-day work (issue, return, reserve, collect fines, edit records).
  - *Librarian:* everything above, plus **delete** records and **waive** fines.
  - *Administrator:* everything above, plus **create and reset staff logins**.
- **Dashboard.** Titles, copies, available copies, members, active and overdue loans, unpaid, accruing and collected fines, the reservation queue, copies by status, loans by category, and recent loans.
- **Books.** Add, edit, delete, search (title, ISBN or author) and filter (category, publisher, available only). Each book has several authors in order. You can manage **individual copies** (barcode, shelf, condition, status) and see total vs. available copies.
- **Authors, Publishers and Categories.** Full CRUD with a count of linked books. Deleting is blocked while books still use the record.
- **Members.** Register, edit, search and filter. Each member has a profile showing their **full borrowing history**, reservations, books held, overdue books and unpaid fines.
- **Issue a book.** This runs as a **transaction**. It checks that the member is Active, that they're under their loan limit (Student 3, Faculty 10, Public 2), that they have no overdue books and that unpaid fines are under 100. It also checks that the copy is on the shelf. The due date is set to today + 14 days.
- **Return a book.** This also runs as a **transaction**. A **duplicate return is refused**. A late return **automatically creates a fine** (5.00 per day). A damaged copy goes to *Maintenance*. If someone has reserved the title, the copy is held for them.
- **Reservations.** Members join a queue for a title. A copy on the shelf (or one that comes back) is set to *Reserved* for the first person in the queue, and only that member can borrow it. Reservations can be cancelled or expired.
- **Fines.** Unpaid, paid and waived lists, outstanding **balance per member**, fines **accruing** on books still out, recording payments, waiving fines (managers only) and manual fines for lost or damaged books.

## 2. Project structure

```
library-management/
├── server.js                  ← starts the web server (entry point)
├── package.json               ← dependencies + npm scripts
├── .env.example               ← template for settings (copy to .env)
├── .env                       ← YOUR settings incl. MySQL password (never committed)
├── .gitignore                 ← keeps .env, secrets and node_modules out of Git
├── .vscode/launch.json        ← VS Code "Run and Debug" configurations
├── src/
│   ├── app.js                 ← Express app: security headers, sessions, routes, error handler
│   ├── config.js              ← reads .env; library rules (loan days, fine rate, limits)
│   ├── db.js                  ← MySQL pool, query helpers, withTransaction()
│   ├── errors.js              ← HTTP errors + friendly MySQL error messages
│   ├── validate.js            ← input validation helpers
│   ├── password.js            ← scrypt hashing / verification
│   ├── middleware/auth.js     ← requireAuth, requireRole, login rate-limit
│   ├── services/circulation.js← issue / return / reservation logic (transactions)
│   └── routes/                ← one file per resource (books, members, loans, …)
├── public/                    ← frontend served by Express
│   ├── login.html, index.html
│   ├── css/styles.css
│   └── js/  (api.js, ui.js, app.js, login.js, pages/*.js)
├── scripts/
│   ├── migrate.js             ← creates the staff_accounts table (additive only)
│   └── create-account.js      ← creates/resets a staff login from the terminal
├── tests/api.test.js          ← end-to-end tests
├── sql/
│   ├── 00_reset.sql           ← ⚠️ DESTRUCTIVE: drops the database. Do not run.
│   ├── 01_schema_and_data.sql ← original schema + 115 sample rows
│   ├── 02_inspect.sql         ← read-only inspection queries for Workbench
│   └── 03_staff_accounts.sql  ← new login table (CREATE TABLE IF NOT EXISTS)
└── diagram/                   ← EER diagram (PNG, SVG, Mermaid) + generator
```

## 3. Database design

The 11 original tables and the new `staff_accounts` table:

| Table | Purpose | Key relationships |
|---|---|---|
| publishers, categories | reference data | 1 : N → books |
| authors | book authors | M : N with books through **book_authors** (with `author_order`) |
| books | one row per title/edition | N : 1 publisher, N : 1 category |
| book_copies | physical copies (barcode, shelf, condition, status) | N : 1 book |
| members | borrowers (Student / Faculty / Public) | 1 : N loans, 1 : N reservations |
| staff | library employees (Librarian, Assistant Librarian, Clerk, Administrator) | 1 : N loans (`issued_by`) |
| **staff_accounts** *(new)* | login password hash for a staff member | **1 : 0..1** with staff (`staff_id` is PK **and** FK) |
| loans | a copy lent to a member by a staff member | N : 1 copy, member, staff |
| reservations | a member waiting for a title | N : 1 book, N : 1 member |
| fines | at most one fine per loan | **1 : 0..1** with loans (`UNIQUE(loan_id)`) |

The DBMS concepts this demonstrates are primary, foreign, unique and composite keys, `ON DELETE RESTRICT/CASCADE`, `ON UPDATE CASCADE`, `CHECK` constraints, ENUM domains, indexes, joins, aggregate subqueries, `GROUP BY`, transactions with row locking (`SELECT … FOR UPDATE`), and an M:N junction table.

## 4. First-time setup (in VS Code)

> You need MySQL running (System Settings → MySQL → *Start*), Node.js 20+ and VS Code.

1. **Open the project.** In VS Code choose **File → Open Folder…** and select `~/library-management`.
   Then open the built-in terminal with **Terminal → New Terminal** (shortcut ``Ctrl+` ``).
2. **Install the dependencies** (only needed once):
   ```bash
   npm install
   ```
3. **Enter your MySQL password in `.env`.** Click `.env` in the Explorer sidebar. It already contains a random `SESSION_SECRET`.
   Fill in `DB_PASSWORD=` with your MySQL root password: no quotes and no spaces. Then save with **⌘S**.
   (If `.env` is missing, run `cp .env.example .env` first, then create a secret with
   `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.)
4. **Create the login table** (additive and safe to repeat):
   ```bash
   npm run db:migrate
   ```
5. **Create your first login** for an existing staff member. Use the Administrator so you can manage the others:
   ```bash
   npm run create-account -- imran.qureshi@example.com
   ```
   Type a password twice. The characters stay hidden. It needs 8+ characters with letters and numbers.

## 5. Running the app

| How | Steps |
|---|---|
| Terminal | `npm start` → open **http://localhost:3000** |
| Auto-restart while editing | `npm run dev` |
| VS Code debugger | **Run and Debug** sidebar (⇧⌘D) → choose **Start Library server** → ▶. Breakpoints in `src/` work. |

Stop the server with **Ctrl+C** in the terminal, or the red ■ button in the debugger.

## 6. Running the tests

```bash
npm test
```

The tests run against the real `library_management` database, but they're **safe**. Every record they create is tagged `zztest…` and deleted at the end. The final check confirms that the row counts of all 11 original tables match exactly what they were before the tests ran. New records you add afterwards may get IDs with gaps, e.g. member #55. That's normal MySQL `AUTO_INCREMENT` behaviour after test rows are deleted. They cover:
- login/logout and protected routes
- hashing
- every CRUD resource, including validation errors and SQL-injection text
- issue/return transactions, double-issue and double-return protection
- automatic late fines and payments
- reservation holds, loan limits and suspended members
- role permissions

## 7. Demo script for the professor (about 10 minutes)

1. **EER diagram.** Open `diagram/library_management_eer.png`. Point out the M:N `book_authors` table and the 1:0..1 relationships (`loans → fines`, `staff → staff_accounts`).
2. **Workbench.** Open `sql/02_inspect.sql` and run query 2 (row counts) and query 4 (foreign keys) with ⌘↵.
3. **Login.** Show that a wrong password is rejected. Then log in as the Administrator.
4. **Dashboard.** Show the live counts and the overdue loans (sample data includes overdue books).
5. **Books.** Search "database". Open *Database System Concepts* to show 3 authors in order, then its copies and their statuses. Add a new copy.
6. **Issue.** Pick member *Aarav Sharma* and copy `LIB-000002`. Issue it and show the due date (+14 days).
   Then try issuing to *Meera Joshi* (Suspended) or *Daniel Fernandes* (has an overdue book) to show the rules blocking it.
7. **Return.** Return *Daniel Fernandes'* overdue *Nineteen Eighty-Four* (`LIB-000003`). A late fine is created automatically. Then go to **Fines** and record the payment.
8. **Reservations.** *Sara Thomas* is waiting for *Nineteen Eighty-Four*. After step 7, the returned copy shows as **Reserved** for her. Issue it to her and the reservation becomes *Fulfilled*.
9. **Member history.** Open a member to show their complete borrowing history and fines.
10. **Staff (as Administrator).** Create a login for a Clerk. Log in as the Clerk and show that Delete and Waive are not allowed.
11. **Tests.** Run `npm test` in the VS Code terminal to show all tests passing.

> Steps 6–8 really do change the sample data, just as a librarian would. Rehearse once beforehand, or simply use the app with whichever records are in the database on the day.

## 8. API overview

All routes except `/api/auth/login` require a logged-in session. Responses are JSON.

| Method & path | Purpose |
|---|---|
| `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` · `POST /api/auth/change-password` | authentication |
| `GET /api/dashboard` | statistics |
| `GET/POST /api/books`, `GET/PUT/DELETE /api/books/:id` | books (with `author_ids`) |
| `GET/POST /api/copies`, `GET/PUT/DELETE /api/copies/:id` | physical copies |
| `/api/authors`, `/api/publishers`, `/api/categories` (+ `/:id`) | catalogue CRUD |
| `GET/POST /api/members`, `GET/PUT/DELETE /api/members/:id` | members (+ history in `GET /:id`) |
| `GET /api/loans?status=open\|overdue\|active\|returned\|all`, `POST /api/loans`, `POST /api/loans/:id/return` | issue / return |
| `GET/POST /api/reservations`, `POST /api/reservations/:id/cancel`, `POST /api/reservations/expire` | reservations |
| `GET /api/fines`, `GET /api/fines/balances`, `GET /api/fines/accrued`, `POST /api/fines`, `POST /api/fines/:id/pay`, `POST /api/fines/:id/waive` | fines |
| `GET /api/staff`, `PUT/DELETE /api/staff/:id/account` | staff logins (Administrator) |

## 9. Library rules (change them in `.env` or `src/config.js`)

| Rule | Value |
|---|---|
| Loan period | 14 days (`LOAN_DAYS`) |
| Late fine | 5.00 per day (`FINE_PER_DAY`) |
| Max books held | Student 3 · Faculty 10 · Public 2 |
| Borrowing blocked when | member not Active, any overdue book, or unpaid fines ≥ 100 |
| Reservation hold | 30 days by default |

## 10. Security notes

- `.env` holds the MySQL password. It's listed in `.gitignore`, readable only by you (`chmod 600`), and never printed by the app.
- `reset-root-password.sh` is also excluded from Git and owner-only. Don't share it.
- All SQL uses `?` placeholders, so user input is never pasted into SQL text.
- Every API input is validated on the server, and the browser escapes all data before displaying it (XSS protection).
- Issue, return, reservation and fine operations run in **transactions** with row locks.
- Login attempts are limited to 5 failures per 15 minutes for each email and IP.
- **Never run `sql/00_reset.sql`**: it deletes the whole database.

## 11. Troubleshooting

| Problem | Fix |
|---|---|
| `Startup failed: DB_PASSWORD is empty in .env` | Fill in `DB_PASSWORD` in `.env` and save. |
| `MySQL rejected the username/password in .env` | The password in `.env` is wrong. Use the same one that works in Workbench. |
| `…caching_sha2_password… needs the server's RSA public key` | Keep `DB_SSL=on` (the default). The app connects to MySQL over TLS. |
| `ECONNREFUSED 127.0.0.1:3306` | MySQL isn't running. Start it in System Settings → MySQL. |
| `table staff_accounts is missing` | Run `npm run db:migrate`. |
| `EADDRINUSE :3000` | The server is already running in another terminal. Stop it or set `PORT=3001` in `.env`. |
| Login says "Invalid email or password" | Create or reset the login with `npm run create-account`. |
