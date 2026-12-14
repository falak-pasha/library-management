// Generic list + add/edit/delete page, used by Authors, Publishers and Categories.
import { api } from '../api.js';
import { $, html, table, toast, toastError, formModal, confirmDialog, debounce, loading } from '../ui.js';

export function crudPage({ endpoint, idKey, noun, columns, fields, title }) {
  return async function render(view, ctx) {
    const canDelete = ['Librarian', 'Administrator'].includes(ctx.user.role);
    view.innerHTML = String(html`<section class="card">
      <div class="toolbar">
        <input class="grow" type="search" id="q" placeholder="Search ${noun.toLowerCase()}s…" aria-label="Search">
        <button class="btn btn-primary" id="add">+ Add ${noun.toLowerCase()}</button>
      </div>
      <div id="list">${loading()}</div></section>`);
    const list = $('#list', view);

    const edit = (row) => formModal({
      title: row ? `Edit ${noun.toLowerCase()}: ${title(row)}` : `Add ${noun.toLowerCase()}`,
      fields, values: row || {},
      onSubmit: async (d) => {
        if (row) await api.put(`${endpoint}/${row[idKey]}`, d); else await api.post(endpoint, d);
        toast(`${noun} ${row ? 'updated' : 'added'}`);
        refresh();
      },
    });

    async function refresh() {
      try {
        const rows = await api.get(endpoint, { q: $('#q', view).value.trim() });
        list.innerHTML = String(table([
          ...columns,
          { label: 'Books', cls: 'right', render: (r) => html`<a href="#/books">${r.book_count}</a>` },
          { label: '', cls: 'right', render: (r) => html`<div class="actions">
              <button class="btn btn-sm btn-outline" data-edit="${r[idKey]}">Edit</button>
              ${canDelete ? html`<button class="btn btn-sm btn-ghost" data-del="${r[idKey]}" title="Delete">🗑</button>` : ''}</div>` },
        ], rows, { empty: `No ${noun.toLowerCase()}s found` }));
        list.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = () => edit(rows.find((r) => r[idKey] === Number(b.dataset.edit))); });
        list.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
          const row = rows.find((r) => r[idKey] === Number(b.dataset.del));
          if (!(await confirmDialog(`Delete ${noun.toLowerCase()} "${title(row)}"?`, { danger: true, okText: 'Delete' }))) return;
          try { await api.del(`${endpoint}/${row[idKey]}`); toast(`${noun} deleted`); refresh(); } catch (e) { toastError(e); }
        }; });
      } catch (e) { toastError(e); }
    }

    $('#q', view).addEventListener('input', debounce(refresh));
    $('#add', view).onclick = () => edit(null);
    await refresh();
  };
}
