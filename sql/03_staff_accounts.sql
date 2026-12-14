-- =====================================================================
--  Library Management System  -  staff login accounts (approved: Option A)
--  ADDITIVE ONLY: creates one new table. No existing table or row changes.
--  Safe to run more than once (IF NOT EXISTS).
--  Run:  npm run db:migrate      (or open in Workbench and press Cmd+Shift+Enter)
--
--  staff (1) ---- (0..1) staff_accounts
--  staff_id is both the PRIMARY KEY and the FOREIGN KEY, so each staff
--  member can have at most one login. Only a scrypt hash is stored,
--  never the plain password.
-- =====================================================================
USE library_management;

CREATE TABLE IF NOT EXISTS staff_accounts (
  staff_id       INT UNSIGNED  NOT NULL,
  password_hash  VARCHAR(255)  NOT NULL,
  created_at     TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pk_staff_accounts       PRIMARY KEY (staff_id),
  CONSTRAINT ck_staff_accounts_hash  CHECK (password_hash LIKE 'scrypt$%'),
  CONSTRAINT fk_staff_accounts_staff FOREIGN KEY (staff_id)
      REFERENCES staff (staff_id) ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE = InnoDB;
