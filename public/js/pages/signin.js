import { api, ApiError } from '../api.js';
import { h } from '../dom.js';
import { form } from '../ui.js';

/** The first page: sign in, or create the first administrator. */
export function signIn({ setupRequired, version }, done) {
  const email = { name: 'email', label: 'E-mail address', type: 'email', required: true, autocomplete: 'username', wide: true };
  const f = setupRequired
    ? form({
      track: false, label: 'Create administrator', submit: async ({ again, ...values }) => {
        if (values.password !== again) throw new ApiError(400, { code: 'form', message: 'The two passwords are different.', fields: { again: 'is different' } });
        await api.post('/api/setup', values);
        await done();
      },
      fields: [{ name: 'name', label: 'Your name', required: true, autocomplete: 'name', wide: true }, email, { name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'new-password', help: 'At least 10 characters.' }, { name: 'again', label: 'Password again', type: 'password', required: true, autocomplete: 'new-password' }],
    })
    : form({ track: false, label: 'Sign in', submit: async (values) => { await api.post('/api/login', values); await done(); }, fields: [email, { name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'current-password', wide: true }] });
  return h('main', { class: 'entry' }, h('div', { class: 'cloth', 'aria-hidden': 'true' }), h('div', { class: 'card' }, h('h1', 'Clientloom'),
    h('p', setupRequired ? 'Welcome. Create the first administrator; everything is stored on this PC only.' : 'Win clients thread by thread.'), f.element, h('p', { class: 'muted small' }, `Version ${version}`)));
}
