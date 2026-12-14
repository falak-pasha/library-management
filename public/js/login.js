import { api } from './api.js';

const form = document.getElementById('login-form');
const errEl = document.getElementById('login-error');

// Already logged in? Go straight to the app.
api.get('/auth/me').then(() => { location.href = '/'; }).catch(() => {});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  errEl.hidden = true;
  const btn = form.querySelector('button');
  btn.disabled = true;
  btn.textContent = 'Signing in…';
  try {
    await api.post('/auth/login', { email: form.email.value.trim(), password: form.password.value });
    location.href = '/';
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
    form.password.value = '';
    form.password.focus();
  } finally {
    btn.disabled = false;
    btn.textContent = 'Sign in';
  }
});
