import { api } from '../api.js';
import { html, table, badge, money, fmtDate } from '../ui.js';

const stat = (label, value, sub = '', cls = '') =>
  html`<div class="stat ${cls}"><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub}</div></div>`;

const loanCols = [
  { label: 'Loan', render: (l) => html`#${l.loan_id}` },
  { label: 'Book', render: (l) => html`${l.title}<br><span class="muted small">${l.barcode}</span>` },
  { label: 'Member', render: (l) => html`<a href="#/members/${l.member_id}">${l.member_name}</a>` },
  { label: 'Due', render: (l) => fmtDate(l.due_date), cls: 'nowrap' },
  { label: 'Status', render: (l) => html`${badge(l.loan_status)}${l.loan_status === 'Overdue' ? html` <span class="small muted">${l.days_overdue}d</span>` : ''}` },
];

export async function render(view) {
  const d = await api.get('/dashboard');
  const s = d.stats;
  const maxCat = Math.max(1, ...d.loansByCategory.map((c) => c.loans));
  const totalCopies = Math.max(1, s.total_copies);

  view.innerHTML = String(html`
    <p class="muted">Today is <strong>${fmtDate(s.today)}</strong> · loan period ${d.rules.loanDays} days · fine ${money(d.rules.finePerDay)} per day late</p>
    <div class="stats">
      ${stat('Book titles', s.total_titles, `${s.total_copies} physical copies`)}
      ${stat('Available copies', s.available_copies, `${Math.round((s.available_copies / totalCopies) * 100)}% of all copies on shelf`, 'ok')}
      ${stat('Members', s.total_members, `${s.active_members} active`)}
      ${stat('Active loans', s.active_loans, 'books currently out')}
      ${stat('Overdue loans', s.overdue_loans, `${money(s.accruing_fines)} in fines accruing`, s.overdue_loans ? 'bad' : 'ok')}
      ${stat('Unpaid fines', money(s.unpaid_fines), `${s.unpaid_fine_count} fine(s) · ${money(s.collected_fines)} collected`, s.unpaid_fines ? 'warn' : 'ok')}
      ${stat('Reservations', s.pending_reservations, 'pending in queue')}
    </div>

    <div class="grid grid-2">
      <section class="card">
        <div class="card-head"><h2>Overdue loans</h2><a href="#/loans/overdue" class="small">View all →</a></div>
        ${table(loanCols, d.overdue, { empty: 'No overdue loans 🎉' })}
      </section>
      <section class="card">
        <div class="card-head"><h2>Due in the next 3 days</h2><a href="#/loans/open" class="small">All open loans →</a></div>
        ${table(loanCols, d.dueSoon, { empty: 'Nothing due soon' })}
      </section>
      <section class="card">
        <div class="card-head"><h2>Copies by status</h2></div>
        <div class="bars">${d.copiesByStatus.map((c) => html`
          <div class="bar-row"><span>${badge(c.status)}</span>
          <div class="bar-track"><div class="bar-fill" data-w="${Math.round((c.n / totalCopies) * 100)}"></div></div>
          <span class="right">${c.n}</span></div>`)}</div>
      </section>
      <section class="card">
        <div class="card-head"><h2>Loans by category (all time)</h2></div>
        <div class="bars">${d.loansByCategory.map((c) => html`
          <div class="bar-row"><span>${c.category}</span>
          <div class="bar-track"><div class="bar-fill" data-w="${Math.round((c.loans / maxCat) * 100)}"></div></div>
          <span class="right">${c.loans}</span></div>`)}</div>
      </section>
    </div>

    <section class="card">
      <div class="card-head"><h2>Recent loans</h2><div class="actions">
        <a class="btn btn-primary" href="#/issue">Issue a book</a><a class="btn btn-outline" href="#/returns">Return a book</a></div></div>
      ${table(loanCols, d.recent)}
    </section>`);
  // Bar widths are set through the DOM (inline style attributes are blocked by our CSP).
  view.querySelectorAll('[data-w]').forEach((el) => { el.style.width = `${el.dataset.w}%`; });
}
