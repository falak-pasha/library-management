// Single-page app shell: checks the login, then loads one page module per #/route.
import { api } from './api.js';
import { $, $$, html, toast, toastError, formModal, loading } from './ui.js';

const PAGES = {
  dashboard: 'Dashboard', issue: 'Issue Book', returns: 'Return Book', loans: 'Loans',
  reservations: 'Reservations', fines: 'Fines', books: 'Books', authors: 'Authors',
  publishers: 'Publishers', categories: 'Categories', members: 'Members', staff: 'Staff',
};

const view = $('#view');
let user;

async function route() {
  const [name = 'dashboard', ...params] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  const page = PAGES[name] ? name : 'dashboard';
  $('#page-title').textContent = PAGES[page];
  document.title = `${PAGES[page]} · Library Management System`;
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
  $('#sidebar').classList.remove('open');
  view.innerHTML = String(loading());
  try {
    const mod = await import(`./pages/${page}.js`);
    await mod.render(view, { user, params: params.map(decodeURIComponent) });
  } catch (err) {
    view.innerHTML = String(html`<div class="callout bad">Could not load this page: ${err.message}</div>`);
  }
  view.focus({ preventScroll: true });
}

async function start() {
  try {
    ({ user } = await api.get('/auth/me'));
  } catch {
    location.href = '/login.html';
    return;
  }
  $('#user-name').textContent = user.name;
  $('#user-role').textContent = user.role;

  $('#logout-btn').onclick = async () => {
    await api.post('/auth/logout').catch(() => {});
    location.href = '/login.html';
  };
  $('#menu-btn').onclick = () => $('#sidebar').classList.toggle('open');
  $('#pw-btn').onclick = () => formModal({
    title: 'Change my password',
    fields: [
      { name: 'current_password', label: 'Current password', type: 'password', required: true, full: true },
      { name: 'new_password', label: 'New password', type: 'password', required: true, full: true, hint: '8+ chars, letters and numbers' },
    ],
    submitText: 'Change password',
    onSubmit: async (d) => { await api.post('/auth/change-password', d); toast('Password changed'); },
  });

  window.addEventListener('hashchange', route);
  window.addEventListener('unhandledrejection', (e) => toastError(e.reason));
  if (!location.hash) location.hash = '#/dashboard';
  else route();
}

start();
