// Shared UI helpers. All dynamic text goes through esc()/html`` so data from
// the database can never inject HTML or scripts into the page (XSS protection).

export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
/** Marks a string as already-safe HTML (only use for HTML built with html``). */
export const raw = (s) => new Raw(s);

/** Tagged template: escapes every ${value} unless it is raw() or an array of raw(). */
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => {
    if (Array.isArray(v)) out += v.map((x) => (x instanceof Raw ? x.s : esc(x))).join('');
    else out += v instanceof Raw ? v.s : esc(v);
    out += strings[i + 1];
  });
  return raw(out);
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- formatting ----------
export const money = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export function fmtDate(s) {
  if (!s) return '—';
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
export const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

const BADGE = {
  Available: 'green', Active: 'green', Paid: 'green', Fulfilled: 'green', Returned: 'grey', New: 'green', Good: 'green',
  'On Loan': 'blue', Pending: 'blue', Reserved: 'amber', Student: 'blue', Faculty: 'blue', Public: 'blue', Fair: 'amber',
  Overdue: 'red', Unpaid: 'red', Lost: 'red', Damaged: 'red', Suspended: 'red',
  Maintenance: 'amber', Waived: 'grey', Cancelled: 'grey', Expired: 'grey',
};
export const badge = (text) => html`<span class="badge ${BADGE[text] || 'grey'}">${text}</span>`;

// ---------- toast ----------
export function toast(message, type = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toast-root').append(el);
  setTimeout(() => el.remove(), type === 'err' ? 6000 : 3500);
}
export const toastError = (err) => toast(err.message || String(err), 'err');

// ---------- table ----------
/**
 * columns: [{ label, key } | { label, render: row => html`...`, cls }]
 * Returns safe HTML for a table.
 */
export function table(columns, rows, { empty = 'Nothing to show', rowAttr } = {}) {
  if (!rows.length) return html`<div class="empty">${empty}</div>`;
  return html`<div class="table-wrap"><table>
    <thead><tr>${columns.map((c) => html`<th class="${c.cls || ''}">${c.label}</th>`)}</tr></thead>
    <tbody>${rows.map((r) => html`<tr ${raw(rowAttr ? rowAttr(r) : '')}>${columns.map((c) =>
      html`<td class="${c.cls || ''}">${c.render ? c.render(r) : (r[c.key] ?? '—')}</td>`)}</tr>`)}</tbody>
  </table></div>`;
}

// ---------- modal ----------
export function openModal({ title, body, wide = false }) {
  const root = $('#modal-root');
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = String(html`<div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
    <div class="modal-head"><h2>${title}</h2><button class="btn btn-ghost" data-close aria-label="Close">✕</button></div>
    <div class="modal-body"></div></div>`);
  const bodyEl = $('.modal-body', wrap);
  if (body instanceof Node) bodyEl.append(body); else bodyEl.innerHTML = String(body ?? '');
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  root.append(wrap);
  $('input, select, textarea, button.btn-primary', bodyEl)?.focus();
  return { el: bodyEl, close };
}

/** In-page confirmation (no browser pop-ups). Resolves true/false. */
export function confirmDialog(message, { okText = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    const m = openModal({
      title: 'Please confirm',
      body: html`<p>${message}</p><div class="form-actions">
        <button class="btn btn-outline" data-no>Cancel</button>
        <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-yes>${okText}</button></div>`,
    });
    $('[data-yes]', m.el).onclick = () => { m.close(); resolve(true); };
    $('[data-no]', m.el).onclick = () => { m.close(); resolve(false); };
  });
}

// ---------- forms ----------
/**
 * fields: [{ name, label, type, required, options:[{value,label}], full, hint, attrs, placeholder }]
 * type: text | email | number | date | select | multiselect | textarea | password
 */
export function formHtml(fields, values = {}) {
  return html`<div class="form-grid">${fields.map((f) => {
    const v = values[f.name] ?? f.default ?? '';
    const req = f.required ? raw(' required') : '';
    const attrs = raw(f.attrs || '');
    const hint = f.hint ? html` <span class="hint">${f.hint}</span>` : '';
    let input;
    if (f.type === 'select' || f.type === 'multiselect') {
      const multi = f.type === 'multiselect';
      const selected = new Set((multi ? (Array.isArray(v) ? v : []) : [v]).map(String));
      input = html`<select name="${f.name}" ${raw(multi ? 'multiple' : '')}${req} ${attrs}>
        ${multi || f.required ? '' : raw('<option value="">—</option>')}
        ${f.required && !multi ? raw('<option value="" disabled' + (v === '' ? ' selected' : '') + '>Select…</option>') : ''}
        ${f.options.map((o) => html`<option value="${o.value}" ${raw(selected.has(String(o.value)) ? 'selected' : '')}>${o.label}</option>`)}
      </select>`;
    } else if (f.type === 'textarea') {
      input = html`<textarea name="${f.name}" rows="3"${req} ${attrs}>${v}</textarea>`;
    } else {
      input = html`<input type="${f.type || 'text'}" name="${f.name}" value="${v}" placeholder="${f.placeholder || ''}"${req} ${attrs}>`;
    }
    return html`<label class="${f.full ? 'full' : ''}">${f.label}${f.required ? ' *' : ''}${hint}${input}</label>`;
  })}</div>`;
}

export function readForm(form) {
  const data = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.multiple) data[el.name] = [...el.selectedOptions].map((o) => o.value);
    else data[el.name] = el.value.trim() === '' ? null : el.value.trim();
  }
  return data;
}

/** Modal with a form. onSubmit(data) may throw; the error is shown inside the form. */
export function formModal({ title, fields, values, submitText = 'Save', onSubmit, wide, intro }) {
  const m = openModal({
    title, wide,
    body: html`<form novalidate>${intro || ''}${formHtml(fields, values)}
      <p class="form-error" hidden></p>
      <div class="form-actions"><button type="button" class="btn btn-outline" data-close>Cancel</button>
      <button type="submit" class="btn btn-primary">${submitText}</button></div></form>`,
  });
  const form = $('form', m.el);
  const errEl = $('.form-error', form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    try {
      await onSubmit(readForm(form), m);
      m.close();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.hidden = false;
      if (err.field && form.elements[err.field]) form.elements[err.field].focus();
    } finally {
      btn.disabled = false;
    }
  });
  return m;
}

/** Calls fn after the user stops typing for `ms`. */
export function debounce(fn, ms = 300) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export const loading = () => html`<div class="empty">Loading…</div>`;
