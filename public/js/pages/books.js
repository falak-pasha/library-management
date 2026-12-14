import { api } from '../api.js';
import {
  $, html, table, badge, fmtDate, toast, toastError, formModal, openModal, confirmDialog, debounce, loading, today,
} from '../ui.js';

const MANAGER = (u) => ['Librarian', 'Administrator'].includes(u.role);

async function lookups() {
  const [publishers, categories, authors] = await Promise.all([api.get('/publishers'), api.get('/categories'), api.get('/authors')]);
  return {
    publishers: publishers.map((p) => ({ value: p.publisher_id, label: p.name })),
    categories: categories.map((c) => ({ value: c.category_id, label: c.name })),
    authors: authors.map((a) => ({ value: a.author_id, label: `${a.last_name}, ${a.first_name}` })),
  };
}

async function bookForm(book, onSaved) {
  const L = await lookups();
  formModal({
    title: book ? `Edit: ${book.title}` : 'Add a new book',
    wide: true,
    values: book ? { ...book, author_ids: (book.author_list || []).map((a) => a.author_id) } : { language: 'English', edition: 1 },
    fields: [
      { name: 'title', label: 'Title', required: true, full: true, attrs: 'maxlength="255"' },
      { name: 'isbn', label: 'ISBN-13', required: true, hint: '13 digits', attrs: 'maxlength="17" inputmode="numeric"' },
      { name: 'publication_year', label: 'Publication year', type: 'number', required: true, attrs: 'min="1450" max="2100"' },
      { name: 'publisher_id', label: 'Publisher', type: 'select', required: true, options: L.publishers },
      { name: 'category_id', label: 'Category', type: 'select', required: true, options: L.categories },
      { name: 'edition', label: 'Edition', type: 'number', attrs: 'min="1" max="255"' },
      { name: 'language', label: 'Language', attrs: 'maxlength="30"' },
      { name: 'pages', label: 'Pages', type: 'number', attrs: 'min="1"' },
      { name: 'author_ids', label: 'Authors', type: 'multiselect', required: true, options: L.authors, full: true,
        hint: 'Hold ⌘ (Mac) / Ctrl to select several. Order follows the list order.' },
    ],
    onSubmit: async (d) => {
      // Keep the existing author order; newly selected authors are appended.
      if (book) {
        const chosen = d.author_ids.map(Number);
        const kept = book.author_list.map((a) => a.author_id).filter((x) => chosen.includes(x));
        d.author_ids = [...kept, ...chosen.filter((x) => !kept.includes(x))];
      }
      const saved = book ? await api.put(`/books/${book.book_id}`, d) : await api.post('/books', d);
      toast(book ? 'Book updated' : 'Book added');
      onSaved(saved);
    },
  });
}

async function showBook(id, ctx, refreshList) {
  const m = openModal({ title: 'Book details', wide: true, body: loading() });
  const load = async () => {
    const b = await api.get(`/books/${id}`);
    m.el.innerHTML = String(html`
      <div class="card-head"><h2>${b.title}</h2><div class="actions">
        <button class="btn btn-outline" data-edit>Edit</button>
        ${MANAGER(ctx.user) ? html`<button class="btn btn-danger" data-delete>Delete</button>` : ''}</div></div>
      <dl class="kv">
        <dt>Authors</dt><dd>${b.authors || '—'}</dd>
        <dt>ISBN</dt><dd>${b.isbn}</dd>
        <dt>Publisher</dt><dd>${b.publisher}</dd>
        <dt>Category</dt><dd>${b.category}</dd>
        <dt>Year / edition</dt><dd>${b.publication_year} · edition ${b.edition}</dd>
        <dt>Language / pages</dt><dd>${b.language} · ${b.pages ?? '—'} pages</dd>
        <dt>Copies</dt><dd><strong>${b.available_copies}</strong> available of ${b.total_copies}</dd>
        <dt>Reservation queue</dt><dd>${b.reservations.length ? b.reservations.map((r, i) => html`${i ? ', ' : ''}${i + 1}. ${r.member_name}`) : 'none'}</dd>
      </dl>
      <div class="card-head mt-20"><h3>Copies</h3><button class="btn btn-primary btn-sm" data-add-copy>+ Add copy</button></div>
      ${table([
        { label: 'Barcode', key: 'barcode' },
        { label: 'Shelf', key: 'shelf_location' },
        { label: 'Condition', render: (c) => badge(c.copy_condition) },
        { label: 'Status', render: (c) => html`${badge(c.status)}${c.due_date ? html` <span class="small muted">due ${fmtDate(c.due_date)}</span>` : ''}` },
        { label: 'Acquired', render: (c) => fmtDate(c.acquisition_date) },
        { label: '', cls: 'right', render: (c) => html`<div class="actions">
            <button class="btn btn-sm btn-outline" data-copy-edit="${c.copy_id}">Edit</button>
            ${MANAGER(ctx.user) ? html`<button class="btn btn-sm btn-ghost" data-copy-del="${c.copy_id}">🗑</button>` : ''}</div>` },
      ], b.copies, { empty: 'No copies yet - add one so the book can be borrowed.' })}`);

    $('[data-edit]', m.el).onclick = () => bookForm(b, () => { load(); refreshList(); });
    const del = $('[data-delete]', m.el);
    if (del) del.onclick = async () => {
      if (!(await confirmDialog(`Delete "${b.title}"? This cannot be undone.`, { danger: true, okText: 'Delete' }))) return;
      try { await api.del(`/books/${id}`); toast('Book deleted'); m.close(); refreshList(); } catch (e) { toastError(e); }
    };
    $('[data-add-copy]', m.el).onclick = () => formModal({
      title: 'Add a copy',
      values: { acquisition_date: today(), copy_condition: 'New', status: 'Available' },
      fields: [
        { name: 'barcode', label: 'Barcode', required: true, hint: 'e.g. LIB-000019', attrs: 'maxlength="20"' },
        { name: 'shelf_location', label: 'Shelf', required: true, hint: 'e.g. C-01', attrs: 'maxlength="10"' },
        { name: 'acquisition_date', label: 'Acquired on', type: 'date' },
        { name: 'copy_condition', label: 'Condition', type: 'select', required: true, options: ['New', 'Good', 'Fair', 'Damaged'].map((x) => ({ value: x, label: x })) },
      ],
      onSubmit: async (d) => { await api.post('/copies', { ...d, book_id: id }); toast('Copy added'); load(); refreshList(); },
    });
    m.el.querySelectorAll('[data-copy-edit]').forEach((btn) => { btn.onclick = () => {
      const c = b.copies.find((x) => x.copy_id === Number(btn.dataset.copyEdit));
      const locked = ['On Loan', 'Reserved'].includes(c.status);
      formModal({
        title: `Edit copy ${c.barcode}`,
        values: c,
        intro: locked ? html`<p class="callout warn">Status "${c.status}" is managed by loans/reservations.</p>` : '',
        fields: [
          { name: 'barcode', label: 'Barcode', required: true, attrs: 'maxlength="20"' },
          { name: 'shelf_location', label: 'Shelf', required: true, attrs: 'maxlength="10"' },
          { name: 'copy_condition', label: 'Condition', type: 'select', required: true, options: ['New', 'Good', 'Fair', 'Damaged'].map((x) => ({ value: x, label: x })) },
          { name: 'status', label: 'Status', type: 'select', required: true,
            options: (locked ? [c.status] : ['Available', 'Maintenance', 'Lost']).map((x) => ({ value: x, label: x })) },
        ],
        onSubmit: async (d) => { await api.put(`/copies/${c.copy_id}`, d); toast('Copy updated'); load(); refreshList(); },
      });
    }; });
    m.el.querySelectorAll('[data-copy-del]').forEach((btn) => { btn.onclick = async () => {
      if (!(await confirmDialog('Delete this copy? Copies with loan history should be marked Lost instead.', { danger: true, okText: 'Delete' }))) return;
      try { await api.del(`/copies/${btn.dataset.copyDel}`); toast('Copy deleted'); load(); refreshList(); } catch (e) { toastError(e); }
    }; });
  };
  load().catch((e) => { m.el.textContent = e.message; });
}

export async function render(view, ctx) {
  const L = await lookups();
  view.innerHTML = String(html`
    <section class="card">
      <div class="toolbar">
        <input class="grow" type="search" id="q" placeholder="Search title, ISBN or author…" aria-label="Search books">
        <select id="cat" class="w-auto"><option value="">All categories</option>
          ${L.categories.map((c) => html`<option value="${c.value}">${c.label}</option>`)}</select>
        <select id="pub" class="w-auto"><option value="">All publishers</option>
          ${L.publishers.map((p) => html`<option value="${p.value}">${p.label}</option>`)}</select>
        <label class="nowrap plain"><input type="checkbox" id="avail" class="w-auto"> Available only</label>
        <button class="btn btn-primary" id="add">+ Add book</button>
      </div>
      <div id="list">${loading()}</div>
    </section>`);

  const list = $('#list', view);
  const refresh = async () => {
    try {
      const rows = await api.get('/books', {
        q: $('#q', view).value.trim(), category_id: $('#cat', view).value, publisher_id: $('#pub', view).value,
        available: $('#avail', view).checked ? 1 : '',
      });
      list.innerHTML = String(table([
        { label: 'Title', render: (b) => html`<strong>${b.title}</strong><br><span class="muted small">${b.authors || ''}</span>` },
        { label: 'ISBN', key: 'isbn' },
        { label: 'Category', key: 'category' },
        { label: 'Publisher', key: 'publisher' },
        { label: 'Year', key: 'publication_year' },
        { label: 'Copies', cls: 'nowrap', render: (b) => html`${badge(b.available_copies ? 'Available' : 'On Loan')} ${b.available_copies} / ${b.total_copies}` },
        { label: '', cls: 'right', render: (b) => html`<button class="btn btn-sm btn-outline" data-view="${b.book_id}">View</button>` },
      ], rows, { empty: 'No books match your search' }));
      list.querySelectorAll('[data-view]').forEach((btn) => { btn.onclick = () => showBook(Number(btn.dataset.view), ctx, refresh); });
    } catch (e) { toastError(e); }
  };
  $('#q', view).addEventListener('input', debounce(refresh));
  ['#cat', '#pub', '#avail'].forEach((s) => $(s, view).addEventListener('change', refresh));
  $('#add', view).onclick = () => bookForm(null, (b) => { refresh(); showBook(b.book_id, ctx, refresh); });
  await refresh();
  if (ctx.params[0]) showBook(Number(ctx.params[0]), ctx, refresh);
}
