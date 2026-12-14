import { api } from '../api.js';
import { $, html, table, badge, money, fmtDate, toastError, debounce, loading } from '../ui.js';

const TABS = [['open', 'Currently out'], ['overdue', 'Overdue'], ['active', 'On time'], ['returned', 'Returned'], ['all', 'All loans']];

export async function render(view, ctx) {
  let status = TABS.some(([k]) => k === ctx.params[0]) ? ctx.params[0] : 'open';
  view.innerHTML = String(html`<section class="card">
    <div class="tabs">${TABS.map(([k, label]) => html`<button data-tab="${k}">${label}</button>`)}</div>
    <div class="toolbar">
      <input class="grow" type="search" id="q" placeholder="Search barcode, title, member or loan #…" aria-label="Search loans">
      <a class="btn btn-primary" href="#/issue">+ Issue book</a><a class="btn btn-outline" href="#/returns">Return book</a>
    </div><div id="list">${loading()}</div></section>`);

  const list = $('#list', view);
  const refresh = async () => {
    view.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === status));
    try {
      const rows = await api.get('/loans', { status, q: $('#q', view).value.trim(), limit: 500 });
      list.innerHTML = String(table([
        { label: 'Loan', render: (l) => html`#${l.loan_id}` },
        { label: 'Book', render: (l) => html`${l.title}<br><span class="muted small">${l.barcode}</span>` },
        { label: 'Member', render: (l) => html`<a href="#/members/${l.member_id}">${l.member_name}</a>` },
        { label: 'Issued by', key: 'issued_by_name' },
        { label: 'Borrowed', cls: 'nowrap', render: (l) => fmtDate(l.loan_date) },
        { label: 'Due', cls: 'nowrap', render: (l) => fmtDate(l.due_date) },
        { label: 'Returned', cls: 'nowrap', render: (l) => fmtDate(l.return_date) },
        { label: 'Status', render: (l) => html`${badge(l.loan_status)}${l.days_overdue ? html` <span class="small muted">${l.days_overdue}d</span>` : ''}` },
        { label: 'Fine', render: (l) => (l.fine_id ? html`${money(l.fine_amount)} ${badge(l.fine_status)}` : '—') },
      ], rows, { empty: 'No loans in this view' }));
    } catch (e) { toastError(e); }
  };
  view.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { status = b.dataset.tab; refresh(); }; });
  $('#q', view).addEventListener('input', debounce(refresh));
  await refresh();
}
