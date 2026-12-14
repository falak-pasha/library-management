// Small input validators. Each returns a clean value or throws HTTP 400.
import { badRequest } from './errors.js';

const isBlank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const fail = (field, msg) => { throw badRequest(`${field}: ${msg}`, { field }); };

export function int(value, field, { min = -2147483648, max = 2147483647, optional = false } = {}) {
  if (isBlank(value)) return optional ? null : fail(field, 'is required');
  const n = typeof value === 'number' ? value : (/^-?\d+$/.test(String(value).trim()) ? Number(value) : NaN);
  if (!Number.isInteger(n)) fail(field, 'must be a whole number');
  if (n < min || n > max) fail(field, `must be between ${min} and ${max}`);
  return n;
}

export const id = (value, field = 'id', opts = {}) => int(value, field, { min: 1, max: 4294967295, ...opts });

export function str(value, field, { min = 1, max = 255, optional = false, pattern, patternMsg } = {}) {
  if (isBlank(value)) return optional ? null : fail(field, 'is required');
  if (typeof value !== 'string' && typeof value !== 'number') fail(field, 'must be text');
  const s = String(value).trim().replace(/\s+/g, ' ');
  if (s.length < min) fail(field, `must be at least ${min} characters`);
  if (s.length > max) fail(field, `must be at most ${max} characters`);
  if (pattern && !pattern.test(s)) fail(field, patternMsg || 'has an invalid format');
  return s;
}

export function oneOf(value, field, allowed, { optional = false } = {}) {
  if (isBlank(value)) return optional ? null : fail(field, 'is required');
  if (!allowed.includes(value)) fail(field, `must be one of: ${allowed.join(', ')}`);
  return value;
}

export function date(value, field, { optional = false } = {}) {
  if (isBlank(value)) return optional ? null : fail(field, 'is required');
  const s = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) fail(field, 'must be a date in YYYY-MM-DD format');
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) fail(field, 'is not a real calendar date');
  return s;
}

export function money(value, field, { min = 0, max = 999999.99, optional = false } = {}) {
  if (isBlank(value)) return optional ? null : fail(field, 'is required');
  const s = String(value).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(s)) fail(field, 'must be an amount like 25 or 25.50');
  const n = Number(s);
  if (n < min || n > max) fail(field, `must be between ${min} and ${max}`);
  return n;
}

export const email = (value, field = 'email', opts = {}) =>
  str(value, field, { max: 120, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/, patternMsg: 'must be a valid email address', ...opts })?.toLowerCase() ?? null;

export function idList(value, field, { min = 0, max = 20 } = {}) {
  if (value === undefined || value === null) value = [];
  if (!Array.isArray(value)) fail(field, 'must be a list');
  const ids = value.map((v, i) => id(v, `${field}[${i}]`));
  if (new Set(ids).size !== ids.length) fail(field, 'contains duplicates');
  if (ids.length < min) fail(field, `needs at least ${min} item(s)`);
  if (ids.length > max) fail(field, `allows at most ${max} items`);
  return ids;
}

export function password(value, field = 'password') {
  if (typeof value !== 'string') fail(field, 'is required');
  if (value.length < 8 || value.length > 128) fail(field, 'must be 8-128 characters');
  if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) fail(field, 'must contain at least one letter and one number');
  return value;
}

/** Common list paging: ?limit=&offset= */
export function paging(q) {
  return {
    limit: int(q.limit, 'limit', { min: 1, max: 500, optional: true }) ?? 100,
    offset: int(q.offset, 'offset', { min: 0, max: 1e9, optional: true }) ?? 0,
  };
}

/** Escapes % and _ so a search term is matched literally inside LIKE. */
export const likeTerm = (s) => `%${String(s).replace(/[\\%_]/g, (c) => '\\' + c)}%`;
