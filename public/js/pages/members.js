import { api } from '../api.js';
import { $, html, table, badge, money, fmtDate, toast, toastError, formModal, confirmDialog, debounce, loading } from '../ui.js';

const TYPES = ['Student', 'Faculty', 'Public'].map((x) => ({ value: x, label: x }));
const STATUSES = ['Active', 'Suspended', 'Expired'].map((x) => ({ value: x, label: x }));
const FIELDS = [
  { name: 'first_name', label: 'First name', required: true, attrs: 'maxlength="60"' },
  { name: 'last_name', label: 'Last name', required: true, attrs: 'maxlength="60"' },
  { name: 'email', label: 'Email', type: 'email', required: true, attrs: 'maxlength="120"' },
  { name: 'phone', label: 'Phone', type: 'tel', attrs: 'maxlength="20"', placeholder: '+91-90000-00000' },
  { name: 'address', label: 'Address', full: true, attrs: 'maxlength="255"' },
  { name: 'membership_type', label: 'Membership type', type: 'select', required: true, options: TYPES },
  { name: 'status', label: 'Status', type: 'select', required: true, options: STATUSES },
  { name: 'join_date', label: 'Join date', type: 'date', hint: 'blank = today' },
];

const editMember = (m, done) => formModal({
  title: m ? `Edit member: ${m.first_name} ${m.last_name}` : 'Register a new member',
  fields: FIELDS, values: m || { membership_type: 'Student', status: 'Active' },
  onSubmit: async (d) => {
    const saved = m ? await api.put(`/members/${m.member_id}`, d) : await api.post('/members', d);
    toast(m ? 'Member updated' : 'Member registered');
    done(saved);
  },
});

async function renderDetail(view, ctx, id) {
  const m = await api.get(`/members/${id}`);
  const canDelete = ['Librarian', 'Administrator'].includes(ctx.user.role);
  view.innerHTML = String(html`
    <p><a href="#/members">← All members</a></p>
    <section class="card">
      <div class="card-head"><h2>${m.first_name} ${m.last_name} ${badge(m.status)} ${badge(m.membership_type)}</h2>
        <div class="actions">
          ${m.status === 'Active' ? html`<a class="btn btn-primary" href="#/issue/${m.member_id}">Issue a book</a>` : ''}
          <button class="btn btn-outline" id="edit">Edit</button>
          ${canDelete ? html`<button class="btn btn-ghost" id="del">🗑 Delete</button>` : ''}</div></div>
      <div class="grid grid-2">
        <dl class="kv">
          <dt>Member ID</dt><dd>#${m.member_id}</dd>
          <dt>Email</dt><dd>${m.email}</dd>
          <dt>Phone</dt><dd>${m.phone || '—'}</dd>
          <dt>Address</dt><dd>${m.address || '—'}</dd>
          <dt>Joined</dt><dd>${fmtDate(m.join_date)}</dd>
        </dl>
        <div class="stats">
          <div class="stat"><div class="label">Books held</div><div class="value">${m.active_loans}</div></div>
          <div class="stat ${m.overdue_loans ? 'bad' : 'ok'}"><div class="label">Overdue</div><div class="value">${m.overdue_loans}</div></div>
          <div class="stat ${m.unpaid_fines ? 'warn' : 'ok'}"><div class="label">Unpaid fines</div><div class="value">${money(m.unpaid_fines)}</div></div>
          <div class="stat"><div class="label">Total loans</div><div class="value">${m.loans.length}</div></div>
        </div>
      </div>
    </section>
    <section class="card"><div class="card-head"><h2>Borrowing history</h2></div>
      ${table([
        { label: 'Loan', render: (l) => html`#${l.loan_id}` },
        { label: 'Book', render: (l) => html`${l.title}<br><span class="muted small">${l.barcode}</span>` },
        { label: 'Borrowed', render: (l) => fmtDate(l.loan_date), cls: 'nowrap' },
        { label: 'Due', render: (l) => fmtDate(l.due_date), cls: 'nowrap' },
        { label: 'Returned', render: (l) => fmtDate(l.return_date), cls: 'nowrap' },
        { label: 'Status', render: (l) => html`${badge(l.loan_status)}${l.days_overdue ? html` <span class="small muted">${l.days_overdue}d late</span>` : ''}` },
        { label: 'Fine', render: (l) => (l.fine_id ? html`${money(l.fine_amount)} ${badge(l.fine_status)}` : '—') },
      ], m.loans, { empty: 'This member has not borrowed any books yet' })}</section>
    <section class="card"><div class="card-head"><h2>Reservations</h2><a class="btn btn-outline btn-sm" href="#/reservations">Manage</a></div>
      ${table([
        { label: 'Book', key: 'title' },
        { label: 'Reserved', render: (r) => fmtDate(r.reservation_date) },
        { label: 'Expires', render: (r) => fmtDate(r.expiry_date) },
        { label: 'Status', render: (r) => badge(r.status) },
      ], m.reservations, { empty: 'No reservations' })}</section>`);

  $('#edit', view).onclick = () => editMember(m, () => renderDetail(view, ctx, id));
  const del = $('#del', view);
  if (del) del.onclick = async () => {
    if (!(await confirmDialog(`Delete member ${m.first_name} ${m.last_name}?`, { danger: true, okText: 'Delete' }))) return;
    try { await api.del(`/members/${id}`); toast('Member deleted'); location.hash = '#/members'; } catch (e) { toastError(e); }
  };
}

export async function render(view, ctx) {
  if (ctx.params[0]) return renderDetail(view, ctx, Number(ctx.params[0]));

  view.innerHTML = String(html`<section class="card">
    <div class="toolbar">
      <input class="grow" type="search" id="q" placeholder="Search name, email, phone or ID…" aria-label="Search members">
      <select id="type" class="w-auto"><option value="">All types</option>${TYPES.map((t) => html`<option>${t.value}</option>`)}</select>
      <select id="status" class="w-auto"><option value="">All statuses</option>${STATUSES.map((t) => html`<option>${t.value}</option>`)}</select>
      <button class="btn btn-primary" id="add">+ Add member</button>
    </div><div id="list">${loading()}</div></section>`);

  const list = $('#list', view);
  const refresh = async () => {
    try {
      const rows = await api.get('/members', { q: $('#q', view).value.trim(), membership_type: $('#type', view).value, status: $('#status', view).value });
      list.innerHTML = String(table([
        { label: 'ID', render: (m) => html`#${m.member_id}` },
        { label: 'Name', render: (m) => html`<a href="#/members/${m.member_id}"><strong>${m.first_name} ${m.last_name}</strong></a><br><span class="muted small">${m.email}</span>` },
        { label: 'Type', render: (m) => badge(m.membership_type) },
        { label: 'Status', render: (m) => badge(m.status) },
        { label: 'Books held', cls: 'right', render: (m) => html`${m.active_loans}${m.overdue_loans ? html` <span class="badge red">${m.overdue_loans} overdue</span>` : ''}` },
        { label: 'Unpaid fines', cls: 'right', render: (m) => (m.unpaid_fines ? money(m.unpaid_fines) : '—') },
        { label: '', cls: 'right', render: (m) => html`<a class="btn btn-sm btn-outline" href="#/members/${m.member_id}">History</a>` },
      ], rows, { empty: 'No members match your search' }));
    } catch (e) { toastError(e); }
  };
  $('#q', view).addEventListener('input', debounce(refresh));
  $('#type', view).onchange = refresh;
  $('#status', view).onchange = refresh;
  $('#add', view).onclick = () => editMember(null, (m) => { location.hash = `#/members/${m.member_id}`; });
  await refresh();
}
