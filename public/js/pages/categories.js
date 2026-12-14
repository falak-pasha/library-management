import { crudPage } from './_crud.js';
import { html } from '../ui.js';

export const render = crudPage({
  endpoint: '/categories', idKey: 'category_id', noun: 'Category',
  title: (c) => c.name,
  columns: [
    { label: 'Name', render: (c) => html`<strong>${c.name}</strong>` },
    { label: 'Description', key: 'description' },
  ],
  fields: [
    { name: 'name', label: 'Name', required: true, full: true, attrs: 'maxlength="60"' },
    { name: 'description', label: 'Description', type: 'textarea', full: true, attrs: 'maxlength="255"' },
  ],
});
