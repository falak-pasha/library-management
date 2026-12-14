import { api } from '../api.js';
import { $, html, table, badge, fmtDate, toast, toastError, confirmDialog, loading } from '../ui.js';
import { picker } from './_picker.js';

const TABS = [['Pending', 'Pending'], ['Fulfilled', 'Fulfilled'], ['Cancelled', 'Cancelled'], ['Expired', 'Expired'], ['', 'All']];

export async function render(view) {
  let status = 'Pending', member = null, book = null;
  view.innerHTML = String(html`
    <section class="card">
      <div class="card-head"><h2>New reservation</h2></div>
      <p class="muted small">Reserve a title for a member. When a copy is on the shelf (or comes back) it is held for the first member in the queue.</p>
      <div class="form-grid">
        <label>Member<div id="m-pick" class="picker"></div></label>
        <label>Book<div id="b-pick" class="picker"></div></label>
        <label>Hold for (days)<input type="number" id="days" min="1" max="90" value="30"></label>
        <div class="form-actions"><button class="btn btn-primary" id="create" disabled>Reserve</button></div>
      </div>
      <p class="form-error" id="err" hidden></p>
    </section>
    <section class="card">
      <div class="tabs">${TABS.map(([k, label]) => html`<button data-tab="${k}">${label}</button>`)}</div>
      <div class="toolbar"><span class="grow"></span>
        <button class="btn btn-outline" id="expire" title="Mark pending reservations past their expiry date as Expired">Expire old reservations</button></div>
      <div id="list">${loading()}</div>
    </section>`);

  const ready = () => { $('#create', view).disabled = !(member && book); };
  picker({ el: $('#m-pick', view), placeholder: 'Search member…', endpoint: '/members', params: { status: 'Active' },
    label: (m) => `${m.first_name} ${m.last_name}`, sub: (m) => `#${m.member_id} · ${m.membership_type}`,
    onPick: (m) => { member = m; ready(); } });
  picker({ el: $('#b-pick', view), placeholder: 'Search book…', endpoint: '/books',
    label: (b) => b.title, sub: (b) => `${b.available_copies}/${b.total_copies} available · ${b.pending_reservations} in queue`,
    onPick: (b) => { book = b; ready(); } });

  const list = $('#list', view);
  async function refresh() {
    view.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === status));
    const rows = await api.get('/reservations', { status, limit: 500 });
    list.innerHTML = String(table([
      { label: '#', render: (r) => html`${r.reservation_id}` },
      { label: 'Book', key: 'title' },
      { label: 'Member', render: (r) => html`<a href="#/members/${r.member_id}">${r.member_name}</a>` },
      { label: 'Reserved', cls: 'nowrap', render: (r) => fmtDate(r.reservation_date) },
      { label: 'Expires', cls: 'nowrap', render: (r) => fmtDate(r.expiry_date) },
      { label: 'Status', render: (r) => badge(r.display_status.startsWith('Expired') ? 'Expired' : r.status) },
      { label: 'Copies', render: (r) => (r.status === 'Pending'
        ? html`${r.held_copies ? badge('Reserved') : ''} ${r.held_copies} held · ${r.available_copies} free` : '—') },
      { label: '', cls: 'right', render: (r) => (r.status === 'Pending' ? html`<div class="actions">
          <a class="btn btn-sm btn-primary" href="#/issue/${r.member_id}">Issue</a>
          <button class="btn btn-sm btn-outline" data-cancel="${r.reservation_id}">Cancel</button></div>` : '') },
    ], rows, { empty: 'No reservations in this view' }));
    list.querySelectorAll('[data-cancel]').forEach((b) => { b.onclick = async () => {
      if (!(await confirmDialog('Cancel this reservation? A held copy will be released.', { okText: 'Cancel reservation', danger: true }))) return;
      try { await api.post(`/reservations/${b.dataset.cancel}/cancel`); toast('Reservation cancelled'); refresh(); } catch (e) { toastError(e); }
    }; });
  }

  $('#create', view).onclick = async () => {
    const err = $('#err', view);
    err.hidden = true;
    try {
      const r = await api.post('/reservations', { member_id: member.member_id, book_id: book.book_id, days: $('#days', view).value });
      toast(`Reserved "${r.title}" for ${r.member_name}`);
      status = 'Pending';
      refresh();
    } catch (e) { err.textContent = e.message; err.hidden = false; }
  };
  $('#expire', view).onclick = async () => {
    try { const r = await api.post('/reservations/expire'); toast(`${r.expired} reservation(s) expired`); refresh(); } catch (e) { toastError(e); }
  };
  view.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { status = b.dataset.tab; refresh(); }; });
  await refresh();
}
