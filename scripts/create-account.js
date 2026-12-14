// Creates (or resets) the login for an existing staff member.
//   npm run create-account                       -> asks for email and password
//   npm run create-account -- neha.kapoor@example.com
// The password is typed hidden, asked twice, and only its scrypt hash is stored.
import readline from 'node:readline';
import { assertConfig } from '../src/config.js';
import { pool } from '../src/db.js';
import * as v from '../src/validate.js';
import { hashPassword } from '../src/password.js';

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); };  // don't echo typed characters
    }
    rl.question(question, (answer) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(answer); });
  });
}

try {
  assertConfig();
  const [staff] = await pool.query(
    `SELECT s.staff_id, CONCAT(s.first_name, ' ', s.last_name) AS name, s.email, s.role,
            IF(a.staff_id IS NULL, 'no', 'yes') AS has_login
       FROM staff s LEFT JOIN staff_accounts a ON a.staff_id = s.staff_id ORDER BY s.staff_id`);
  console.table(staff);

  const email = v.email(process.argv[2] || await ask('Staff email: '));
  const member = staff.find((s) => s.email === email);
  if (!member) throw new Error(`No staff member has the email ${email}`);

  const pw = await ask('New password (min 8 chars, letters + numbers): ', { hidden: true });
  v.password(pw);
  const again = await ask('Repeat password: ', { hidden: true });
  if (pw !== again) throw new Error('Passwords do not match');

  const hash = await hashPassword(pw);
  await pool.query(
    'INSERT INTO staff_accounts (staff_id, password_hash) VALUES (?, ?) ON DUPLICATE KEY UPDATE password_hash = ?',
    [member.staff_id, hash, hash]);
  console.log(`Login ${member.has_login === 'yes' ? 'reset' : 'created'} for ${member.name} (${member.role}).`);
} catch (err) {
  console.error('Failed:', err.code === 'ER_NO_SUCH_TABLE' ? 'Run "npm run db:migrate" first.' : err.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
