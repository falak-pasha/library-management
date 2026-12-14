import { api } from '../api.js';
import { $, html, table, badge, money, fmtDate, toast, toastError, confirmDialog, formModal, loading } from '../ui.js';

const TABS = [['Unpaid', 'Unpaid fines'], ['Paid', 'Paid'], ['Waived', 'Waived'], ['', 'All fines'], ['balances', 'Balances by member'], ['accrued', 'Accruing (books still out)']];

export async function render(view, ctx) {
  const manager = ['Librarian', 'Administrator'].includes(ctx.user.role);
  let tab = 'Unpaid';
  view.innerHTML = String(html`
    <div class="stats" id="totals"></div>
    <section class="card">
      <div class="tabs">${TABS.map(([k, label]) => html`<button data-tab="${k}">${label}</button>`)}</div>
      <div class="toolbar"><span class="grow muted small">Late fines are created automatically when an overdue book is returned.</span>
        <button class="btn btn-outline" id="manual">+ Manual fine (lost / damaged)</button></div>
      <div id="list">${loading()}</div>
    </section>`);
  const list = $('#list', view);

  async function totals() {
    const { stats: s } = await api.get('/dashboard');
    $('#totals', view).innerHTML = String(html`
      <div class="stat warn"><div class="label">Unpaid</div><div class="value">${money(s.unpaid_fines)}</div><div class="sub">${s.unpaid_fine_count} fine(s)</div></div>
      <div class="stat bad"><div class="label">Accruing on overdue books</div><div class="value">${money(s.accruing_fines)}</div><div class="sub">${s.overdue_loans} book(s) still out</div></div>
      <div class="stat ok"><div class="label">Collected</div><div class="value">${money(s.collected_fines)}</div></div>`);
  }

  async function refresh() {
    view.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    try {
      if (tab === 'balances') {
        list.innerHTML = String(table([
          { label: 'Member', render: (m) => html`<a href="#/members/${m.member_id}">${m.member_name}</a> ${m.status !== 'Active' ? badge(m.status) : ''}` },
          { label: 'Unpaid fines', cls: 'right', render: (m) => html`${money(m.unpaid_fines)} <span class="muted small">(${m.unpaid_count})</span>` },
          { label: 'Accruing', cls: 'right', render: (m) => money(m.accruing_fines) },
          { label: 'Total outstanding', cls: 'right', render: (m) => html`<strong>${money(m.total_outstanding)}</strong>` },
        ], await api.get('/fines/balances'), { empty: 'No outstanding balances 🎉' }));
        return;
      }
      if (tab === 'accrued') {
        list.innerHTML = String(table([
          { label: 'Loan', render: (l) => html`#${l.loan_id}` },
          { label: 'Book', render: (l) => html`${l.title}<br><span class="muted small">${l.barcode}</span>` },
          { label: 'Member', render: (l) => html`<a href="#/members/${l.member_id}">${l.member_name}</a>` },
          { label: 'Was due', render: (l) => fmtDate(l.due_date) },
          { label: 'Days late', cls: 'right', key: 'days_overdue' },
          { label: 'Fine if returned today', cls: 'right', render: (l) => html`<strong>${money(l.accrued_amount)}</strong>` },
          { label: '', cls: 'right', render: () => html`<a class="btn btn-sm btn-success" href="#/returns">Return</a>` },
        ], await api.get('/fines/accrued'), { empty: 'No overdue books' }));
        return;
      }
      const rows = await api.get('/fines', { status: tab, limit: 500 });
      list.innerHTML = String(table([
        { label: 'Fine', render: (f) => html`#${f.fine_id}` },
        { label: 'Member', render: (f) => html`<a href="#/members/${f.member_id}">${f.member_name}</a>` },
        { label: 'Book', render: (f) => html`${f.title}<br><span class="muted small">loan #${f.loan_id} · ${f.barcode}</span>` },
        { label: 'Reason', key: 'reason' },
        { label: 'Issued', cls: 'nowrap', render: (f) => fmtDate(f.issued_date) },
        { label: 'Amount', cls: 'right', render: (f) => html`<strong>${money(f.amount)}</strong>` },
        { label: 'Status', render: (f) => html`${badge(f.status)}${f.paid_date ? html`<br><span class="small muted">${fmtDate(f.paid_date)}</span>` : ''}` },
        { label: '', cls: 'right', render: (f) => (f.status === 'Unpaid' ? html`<div class="actions">
            <button class="btn btn-sm btn-success" data-pay="${f.fine_id}">Record payment</button>
            ${manager ? html`<button class="btn btn-sm btn-outline" data-waive="${f.fine_id}">Waive</button>` : ''}</div>` : '') },
      ], rows, { empty: 'No fines in this view' }));
      const act = (attr, path, verb) => list.querySelectorAll(`[data-${attr}]`).forEach((b) => { b.onclick = async () => {
        const f = rows.find((x) => x.fine_id === Number(b.dataset[attr]));
        if (!(await confirmDialog(`${verb} fine #${f.fine_id} of ${money(f.amount)} for ${f.member_name}?`, { okText: verb }))) return;
        try { await api.post(`/fines/${f.fine_id}/${path}`); toast(`Fine ${path === 'pay' ? 'paid' : 'waived'}`); refresh(); totals(); } catch (e) { toastError(e); }
      }; });
      act('pay', 'pay', 'Record payment for');
      act('waive', 'waive', 'Waive');
    } catch (e) { toastError(e); }
  }

  $('#manual', view).onclick = () => formModal({
    title: 'Manual fine',
    intro: html`<p class="muted small">For a lost or damaged book. Each loan can have only one fine.</p>`,
    fields: [
      { name: 'loan_id', label: 'Loan number', type: 'number', required: true, attrs: 'min="1"' },
      { name: 'amount', label: 'Amount', type: 'number', required: true, attrs: 'min="0.01" step="0.01"' },
      { name: 'reason', label: 'Reason', required: true, full: true, attrs: 'maxlength="120"', placeholder: 'e.g. Lost book replacement' },
    ],
    onSubmit: async (d) => { await api.post('/fines', d); toast('Fine recorded'); tab = 'Unpaid'; refresh(); totals(); },
  });
  view.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => { tab = b.dataset.tab; refresh(); }; });
  await Promise.all([totals(), refresh()]);
}
