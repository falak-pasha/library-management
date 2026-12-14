import { crudPage } from './_crud.js';

export const render = crudPage({
  endpoint: '/authors', idKey: 'author_id', noun: 'Author',
  title: (a) => `${a.first_name} ${a.last_name}`,
  columns: [
    { label: 'Name', render: (a) => `${a.last_name}, ${a.first_name}` },
    { label: 'Nationality', key: 'nationality' },
    { label: 'Born', key: 'birth_year' },
  ],
  fields: [
    { name: 'first_name', label: 'First name', required: true, attrs: 'maxlength="60"' },
    { name: 'last_name', label: 'Last name', required: true, attrs: 'maxlength="60"' },
    { name: 'nationality', label: 'Nationality', attrs: 'maxlength="60"' },
    { name: 'birth_year', label: 'Birth year', type: 'number', attrs: 'min="1000" max="2100"' },
  ],
});
