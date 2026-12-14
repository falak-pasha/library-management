// Type-ahead picker: search box + clickable results list. Calls onPick(row).
import { api } from '../api.js';
import { html, esc, debounce } from '../ui.js';

export function picker({ el, placeholder, endpoint, params = {}, label, sub, onPick }) {
  el.innerHTML = String(html`<input type="search" placeholder="${placeholder}" autocomplete="off">
    <div class="pick-results" hidden></div>`);
  const input = el.querySelector('input');
  const box = el.querySelector('.pick-results');
  let rows = [];
  const search = debounce(async () => {
    const q = input.value.trim();
    if (!q) { box.hidden = true; return; }
    try {
      rows = await api.get(endpoint, { ...params, q, limit: 8 });
      box.innerHTML = rows.length
        ? rows.map((r, i) => `<button type="button" class="pick-item" data-i="${i}"><strong>${esc(label(r))}</strong><span>${esc(sub(r))}</span></button>`).join('')
        : '<div class="pick-empty">No matches</div>';
      box.hidden = false;
    } catch { box.hidden = true; }
  }, 250);
  input.addEventListener('input', search);
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    box.hidden = true;
    input.value = label(rows[b.dataset.i]);
    onPick(rows[b.dataset.i]);
  });
  return { focus: () => input.focus(), clear: () => { input.value = ''; box.hidden = true; } };
}
