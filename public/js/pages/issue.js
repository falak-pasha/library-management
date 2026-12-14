import { api } from '../api.js';
import { $, html, table, badge, money, fmtDate, toast, today } from '../ui.js';
import { picker } from './_picker.js';

export async function render(view, ctx) {
  const dash = await api.get('/dashboard');
  const rules = dash.rules;
  let member = null, copy = null;

  view.innerHTML = String(html`
    <div class="grid grid-2">
      <section class="card">
        <div class="card-head"><h2>1. Choose member</h2></div>
        <div id="member-pick" class="picker"></div>
        <div id="member-info" class="mt-20"></div>
      </section>
      <section class="card">
        <div class="card-head"><h2>2. Choose copy</h2></div>
        <form id="barcode-form" class="field-row">
          <label class="grow">Scan or type barcode<input name="barcode" placeholder="LIB-000001" autocomplete="off"></label>
          <button class="btn btn-outline">Find</button>
        </form>
        <p class="muted small">…or search a title to see its available copies:</p>
        <div id="book-pick" class="picker"></div>
        <div id="copy-info" class="mt-20"></div>
      </section>
    </div>
    <section class="card">
      <div class="card-head"><h2>3. Confirm loan</h2></div>
      <form id="issue-form" class="form-grid">
        <label>Loan period (days)<input type="number" name="loan_days" min="1" max="90" value="${rules.loanDays}"></label>
        <label>Loan date <span class="hint">normally today</span><input type="date" name="loan_date" value="${today()}" max="${today()}"></label>
        <div class="full" id="summary"></div>
        <p class="form-error full" hidden></p>
        <div class="full form-actions"><button class="btn btn-primary" id="issue-btn" disabled>Issue book</button></div>
      </form>
      <div id="result"></div>
    </section>`);

  const updateSummary = () => {
    const ok = member && copy;
    $('#issue-btn', view).disabled = !ok;
    $('#summary', view).innerHTML = ok
      ? String(html`<div class="callout">Issue <strong>${copy.title}</strong> (${copy.barcode}) to <strong>${member.first_name} ${member.last_name}</strong>.</div>`)
      : String(html`<p class="muted">Select a member and a copy.</p>`);
  };

  async function chooseMember(m) {
    member = await api.get(`/members/${m.member_id}`);
    const limit = rules.loanLimits[member.membership_type];
    const problems = [];
    if (member.status !== 'Active') problems.push(`Member is ${member.status}`);
    if (member.active_loans >= limit) problems.push(`Loan limit reached (${limit})`);
    if (member.overdue_loans) problems.push(`${member.overdue_loans} overdue book(s)`);
    if (member.unpaid_fines >= rules.fineBlockThreshold) problems.push(`Unpaid fines ${money(member.unpaid_fines)}`);
    $('#member-info', view).innerHTML = String(html`
      <div class="callout ${problems.length ? 'bad' : 'ok'}">
        <strong>${member.first_name} ${member.last_name}</strong> ${badge(member.membership_type)} ${badge(member.status)}<br>
        Holding ${member.active_loans} of ${limit} · unpaid fines ${money(member.unpaid_fines)}
        ${problems.length ? html`<br><strong>Cannot borrow:</strong> ${problems.join('; ')}` : ''}
      </div>
      ${table([
        { label: 'Currently borrowed', key: 'title' },
        { label: 'Due', render: (l) => html`${fmtDate(l.due_date)} ${l.loan_status === 'Overdue' ? badge('Overdue') : ''}` },
      ], member.loans.filter((l) => !l.return_date), { empty: 'No books currently borrowed' })}`);
    updateSummary();
  }

  function chooseCopy(c) {
    copy = c;
    const usable = ['Available', 'Reserved'].includes(c.status);
    $('#copy-info', view).innerHTML = String(html`<div class="callout ${usable ? 'ok' : 'bad'}">
      <strong>${c.title}</strong><br>Copy ${c.barcode} · shelf ${c.shelf_location} · ${badge(c.status)}
      ${c.status === 'Reserved' ? html`<br>This copy is held for a reservation - only the member at the front of the queue can borrow it.` : ''}
      ${c.borrower ? html`<br>Currently borrowed by ${c.borrower}, due ${fmtDate(c.due_date)}` : ''}</div>`);
    if (!usable) copy = null;
    updateSummary();
  }

  picker({
    el: $('#member-pick', view), placeholder: 'Search member by name, email or ID…', endpoint: '/members',
    label: (m) => `${m.first_name} ${m.last_name}`, sub: (m) => `#${m.member_id} · ${m.membership_type} · ${m.status}`,
    onPick: chooseMember,
  });
  picker({
    el: $('#book-pick', view), placeholder: 'Search title, ISBN or author…', endpoint: '/books',
    label: (b) => b.title, sub: (b) => `${b.available_copies} of ${b.total_copies} available`,
    onPick: async (b) => {
      const copies = await api.get('/copies', { book_id: b.book_id });
      $('#copy-info', view).innerHTML = String(table([
        { label: 'Barcode', key: 'barcode' }, { label: 'Shelf', key: 'shelf_location' },
        { label: 'Status', render: (c) => badge(c.status) },
        { label: '', cls: 'right', render: (c) => (['Available', 'Reserved'].includes(c.status)
          ? html`<button type="button" class="btn btn-sm btn-primary" data-copy="${c.copy_id}">Select</button>` : '') },
      ], copies, { empty: 'This book has no copies' }));
      $('#copy-info', view).querySelectorAll('[data-copy]').forEach((btn) => {
        btn.onclick = () => chooseCopy(copies.find((c) => c.copy_id === Number(btn.dataset.copy)));
      });
    },
  });

  $('#barcode-form', view).onsubmit = async (e) => {
    e.preventDefault();
    const code = e.target.barcode.value.trim();
    if (!code) return;
    const rows = await api.get('/copies', { q: code });
    const exact = rows.find((c) => c.barcode.toLowerCase() === code.toLowerCase());
    if (exact) chooseCopy(exact);
    else $('#copy-info', view).innerHTML = String(html`<div class="callout bad">No copy with barcode ${code}</div>`);
  };

  $('#issue-form', view).onsubmit = async (e) => {
    e.preventDefault();
    const err = $('.form-error', e.target);
    err.hidden = true;
    try {
      const loan = await api.post('/loans', {
        member_id: member.member_id, copy_id: copy.copy_id,
        loan_days: e.target.loan_days.value, loan_date: e.target.loan_date.value,
      });
      toast(`Issued: ${loan.title}`);
      $('#result', view).innerHTML = String(html`<div class="callout ok">✅ Loan #${loan.loan_id} created.
        <strong>${loan.title}</strong> issued to ${loan.member_name}. <strong>Due back ${fmtDate(loan.due_date)}</strong>.
        <a href="#/members/${loan.member_id}">View member</a></div>`);
      copy = null;
      $('#copy-info', view).innerHTML = '';
      $('#barcode-form', view).reset();
      await chooseMember(member);
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
    }
  };

  updateSummary();
  if (ctx.params[0]) chooseMember({ member_id: Number(ctx.params[0]) }).catch(() => {});
}
