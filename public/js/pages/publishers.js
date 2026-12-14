import { crudPage } from './_crud.js';
import { html } from '../ui.js';

export const render = crudPage({
  endpoint: '/publishers', idKey: 'publisher_id', noun: 'Publisher',
  title: (p) => p.name,
  columns: [
    { label: 'Name', render: (p) => html`<strong>${p.name}</strong>` },
    { label: 'City', key: 'city' },
    { label: 'Country', key: 'country' },
    { label: 'Website', render: (p) => (p.website && /^https?:\/\//i.test(p.website)
      ? html`<a href="${p.website}" target="_blank" rel="noopener noreferrer">${p.website.replace(/^https?:\/\//, '')}</a>` : '—') },
  ],
  fields: [
    { name: 'name', label: 'Name', required: true, full: true, attrs: 'maxlength="120"' },
    { name: 'city', label: 'City', attrs: 'maxlength="80"' },
    { name: 'country', label: 'Country', attrs: 'maxlength="80"' },
    { name: 'website', label: 'Website', type: 'url', full: true, placeholder: 'https://…', attrs: 'maxlength="200"' },
  ],
});
