export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const badRequest = (msg, details) => new HttpError(400, msg, details);
export const notFound = (what = 'Record') => new HttpError(404, `${what} not found`);
export const conflict = (msg) => new HttpError(409, msg);

/** Wraps an async route handler so thrown errors reach the error middleware. */
export const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Translates MySQL errors into clear HTTP errors without leaking internals. */
export function translateDbError(err) {
  switch (err && err.code) {
    case 'ER_DUP_ENTRY': {
      const m = /for key '(?:[\w]+\.)?([\w]+)'/.exec(err.sqlMessage || '');
      const key = m ? m[1] : '';
      const friendly = {
        uq_books_isbn: 'A book with this ISBN already exists',
        uq_book_copies_barcode: 'A copy with this barcode already exists',
        uq_members_email: 'A member with this email already exists',
        uq_staff_email: 'A staff member with this email already exists',
        uq_publishers_name: 'A publisher with this name already exists',
        uq_categories_name: 'A category with this name already exists',
        uq_fines_loan: 'This loan already has a fine',
        PRIMARY: 'This record already exists',
      }[key];
      return new HttpError(409, friendly || 'Duplicate value: this record already exists');
    }
    case 'ER_ROW_IS_REFERENCED':
    case 'ER_ROW_IS_REFERENCED_2':
      return new HttpError(409, 'Cannot delete: other records depend on this one (e.g. copies, loans or reservations)');
    case 'ER_NO_REFERENCED_ROW':
    case 'ER_NO_REFERENCED_ROW_2':
      return new HttpError(400, 'A referenced record (e.g. publisher, category, member or book) does not exist');
    case 'ER_CHECK_CONSTRAINT_VIOLATED': {
      const m = /Check constraint '([\w]+)'/.exec(err.sqlMessage || '');
      return new HttpError(400, `Value rejected by database rule ${m ? m[1] : ''}`.trim());
    }
    case 'ER_DATA_TOO_LONG':
      return new HttpError(400, 'A value is too long for its field');
    case 'ER_TRUNCATED_WRONG_VALUE':
    case 'WARN_DATA_TRUNCATED':
      return new HttpError(400, 'A value has the wrong format');
    case 'ER_LOCK_DEADLOCK':
    case 'ER_LOCK_WAIT_TIMEOUT':
      return new HttpError(503, 'The database was busy; please try again');
    default:
      return null;
  }
}
