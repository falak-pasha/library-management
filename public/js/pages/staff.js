import { api } from '../api.js';
import { $, html, table, badge, fmtDate, toast, toastError, confirmDialog, formModal, loading } from '../ui.js';

export async function render(view, ctx) {
  const isAdmin = ctx.user.role === 'Administrator';
  view.innerHTML = String(html`<section class="card">
    <div class="card-head"><h2>Library staff</h2></div>
    ${isAdmin ? '' : html`<p class="callout">Only Administrators can create or reset staff logins.</p>`}
    <div id="list">${loading()}</div></section>`);
  const list = $('#list', view);

  async function refresh() {
    const rows = await api.get('/staff');
    list.innerHTML = String(table([
      { label: 'Name', render: (s) => html`<strong>${s.first_name} ${s.last_name}</strong>${s.staff_id === ctx.user.staff_id ? ' (you)' : ''}` },
      { label: 'Email', key: 'email' },
      { label: 'Role', render: (s) => badge(s.role) },
      { label: 'Hired', render: (s) => fmtDate(s.hire_date) },
      { label: 'Loans issued', cls: 'right', key: 'loans_issued' },
      { label: 'Login', render: (s) => (s.has_account ? badge('Active') : html`<span class="badge grey">No login</span>`) },
      { label: '', cls: 'right', render: (s) => (isAdmin ? html`<div class="actions">
          <button class="btn btn-sm btn-outline" data-set="${s.staff_id}">${s.has_account ? 'Reset password' : 'Create login'}</button>
          ${s.has_account && s.staff_id !== ctx.user.staff_id ? html`<button class="btn btn-sm btn-ghost" data-remove="${s.staff_id}">Remove login</button>` : ''}
        </div>` : '') },
    ], rows));
    list.querySelectorAll('[data-set]').forEach((b) => { b.onclick = () => {
      const s = rows.find((x) => x.staff_id === Number(b.dataset.set));
      formModal({
        title: `${s.has_account ? 'Reset password' : 'Create login'}: ${s.first_name} ${s.last_name}`,
        intro: html`<p class="muted small">They will sign in with <strong>${s.email}</strong>. Only a secure hash of the password is stored.</p>`,
        fields: [{ name: 'password', label: 'New password', type: 'password', required: true, full: true, hint: '8+ chars, letters and numbers', attrs: 'autocomplete="new-password"' }],
        onSubmit: async (d) => { await api.put(`/staff/${s.staff_id}/account`, d); toast('Login saved'); refresh(); },
      });
    }; });
    list.querySelectorAll('[data-remove]').forEach((b) => { b.onclick = async () => {
      if (!(await confirmDialog('Remove this staff login? Their staff record and loan history are kept.', { danger: true, okText: 'Remove login' }))) return;
      try { await api.del(`/staff/${b.dataset.remove}/account`); toast('Login removed'); refresh(); } catch (e) { toastError(e); }
    }; });
  }
  await refresh();
}
