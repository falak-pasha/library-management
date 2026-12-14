import { api } from '../api.js';
import { $, html, table, badge, money, fmtDate, toast, formModal, debounce, loading, today } from '../ui.js';

export async function render(view) {
  const { rules } = await api.get('/dashboard');
  view.innerHTML = String(html`
    <section class="card">
      <div class="toolbar">
        <input class="grow" type="search" id="q" placeholder="Scan barcode, or search member / title / loan #…" aria-label="Find loan" autofocus>
      </div>
      <div id="result"></div>
      <h3 class="muted small">BOOKS CURRENTLY OUT</h3>
      <div id="list">${loading()}</div>
    </section>`);
  const list = $('#list', view);

  const doReturn = (l) => formModal({
    title: `Return: ${l.title}`,
    intro: html`<div class="callout ${l.loan_status === 'Overdue' ? 'warn' : ''}">
      Borrowed by <strong>${l.member_name}</strong> on ${fmtDate(l.loan_date)} · due ${fmtDate(l.due_date)}
      ${l.loan_status === 'Overdue' ? html`<br>⚠️ ${l.days_overdue} day(s) overdue - a late fine will be created automatically.` : ''}</div>`,
    values: { return_date: today() },
    fields: [
      { name: 'return_date', label: 'Return date', type: 'date', required: true, attrs: `max="${today()}" min="${l.loan_date}"` },
      { name: 'copy_condition', label: 'Condition on return', type: 'select', hint: 'Damaged → sent to maintenance',
        options: ['New', 'Good', 'Fair', 'Damaged'].map((x) => ({ value: x, label: x })) },
    ],
    submitText: 'Confirm return',
    onSubmit: async (d) => {
      const r = await api.post(`/loans/${l.loan_id}/return`, d);
      toast('Book returned');
      $('#result', view).innerHTML = String(html`<div class="callout ${r.fine ? 'warn' : 'ok'}">
        ✅ <strong>${r.loan.title}</strong> (${r.loan.barcode}) returned by ${r.loan.member_name} on ${fmtDate(r.loan.return_date)}.
        ${r.fine ? html`<br>Late by ${r.days_late} day(s): fine <strong>${money(r.fine.amount)}</strong> recorded as Unpaid.
          <a href="#/fines">Collect payment →</a>` : html`<br>Returned on time - no fine.`}</div>`);
      refresh();
    },
  });

  async function refresh() {
    const rows = await api.get('/loans', { status: 'open', q: $('#q', view).value.trim() });
    list.innerHTML = String(table([
      { label: 'Loan', render: (l) => html`#${l.loan_id}` },
      { label: 'Barcode', key: 'barcode' },
      { label: 'Book', key: 'title' },
      { label: 'Member', render: (l) => html`<a href="#/members/${l.member_id}">${l.member_name}</a>` },
      { label: 'Due', cls: 'nowrap', render: (l) => fmtDate(l.due_date) },
      { label: 'Status', render: (l) => html`${badge(l.loan_status)}${l.days_overdue ? html` <span class="small muted">${l.days_overdue}d · ~${money(l.days_overdue * rules.finePerDay)}</span>` : ''}` },
      { label: '', cls: 'right', render: (l) => html`<button class="btn btn-sm btn-success" data-ret="${l.loan_id}">Return</button>` },
    ], rows, { empty: 'No matching books are out on loan' }));
    list.querySelectorAll('[data-ret]').forEach((b) => { b.onclick = () => doReturn(rows.find((l) => l.loan_id === Number(b.dataset.ret))); });
    // Scanning an exact barcode opens the return dialog straight away.
    const q = $('#q', view).value.trim().toUpperCase();
    const exact = rows.find((l) => l.barcode === q);
    if (exact && rows.length === 1) doReturn(exact);
  }
  $('#q', view).addEventListener('input', debounce(refresh, 350));
  await refresh();
}
