import { api, setToken, whenSignedOut } from './api.js';
import { h, replace } from './dom.js';
import { general, number } from './format.js';
import { button, confirm, empty, fail, link, message, unsaved } from './ui.js';
import { signIn } from './pages/signin.js';
import { GROUPS, ROUTES } from './pages/index.js';

const root = document.getElementById('app');
let session = null;
let state = { paused: false, working: [], replies: 0, tasks: 0 };
let shownHash = '';
let round = 0;
let leave = [];
let frame = null;

const parse = (hash) => {
  const [path, search = ''] = (hash.replace(/^#/, '') || '/today').split('?');
  return { path: path.startsWith('/') ? path : `/${path}`, query: Object.fromEntries(new URLSearchParams(search)) };
};
function find(path) {
  for (const route of ROUTES) {
    const names = [];
    const match = new RegExp(`^${route.path.replace(/:(\w+)/g, (_, name) => { names.push(name); return '([^/]+)'; })}/?$`).exec(path);
    if (match) return { route, params: Object.fromEntries(names.map((name, i) => [name, decodeURIComponent(match[i + 1])])) };
  }
  return null;
}
export const go = (hash) => { location.hash = hash; };

// Frame ----------------------------------------------------------------------------------------
function buildFrame() {
  const admin = session.user.role === 'admin';
  const links = new Map();
  const nav = h('nav', { id: 'nav', 'aria-label': 'Main menu' }, h('p', { class: 'brand' }, 'Clientloom'),
    GROUPS.map((group) => [group.title && h('p', { class: 'group' }, group.title), h('ul', group.items.filter((i) => !i.admin || admin).map((item) => {
      const count = h('span', { class: 'count', hidden: true });
      const a = h('a', { href: `#/${item.key}` }, item.title, count);
      links.set(item.key, { a, count });
      return h('li', a);
    }))]),
    h('div', { class: 'who' }, h('a', { href: '#/settings/account' }, session.user.name), button('Sign out', async () => { if (await mayLeave()) { await api.post('/api/logout'); location.reload(); } }, { kind: 'quiet' })));
  const menu = h('button', { type: 'button', class: 'menu', 'aria-expanded': 'false', 'aria-controls': 'nav', on: { click: () => open(!root.classList.contains('open')) } }, 'Menu');
  const open = (yes) => { root.classList.toggle('open', yes); menu.setAttribute('aria-expanded', String(yes)); };
  const title = h('h1', { tabindex: '-1' });
  const work = h('div', { class: 'work', role: 'group', 'aria-label': 'Automatic work' });
  const view = h('main', { id: 'main', tabindex: '-1' });
  replace(root, h('a', { class: 'skip', href: '#main', on: { click: (event) => { event.preventDefault(); view.focus(); } } }, 'Skip the menu'), nav,
    h('div', { class: 'shade', on: { click: () => open(false) } }), h('div', { class: 'page' }, h('header', { class: 'top' }, menu, title, work), view));
  root.className = 'framed';
  document.onkeydown = (event) => { if (event.key === 'Escape') open(false); };
  frame = { links, title, work, view, open };
  drawState();
}

function drawState() {
  if (!frame) return;
  root.classList.toggle('paused', state.paused);
  for (const [key, n] of [['replies', state.replies], ['tasks', state.tasks]]) {
    const entry = frame.links.get(key);
    if (!entry) continue;
    entry.count.hidden = !n;
    entry.count.textContent = number(n);
    entry.count.title = key === 'replies' ? 'open replies' : 'tasks for today or overdue';
  }
  const key = `${state.paused}`;
  if (frame.work.dataset.key === key) return;
  frame.work.dataset.key = key;
  const change = (path) => async () => { await api.post(path); await refreshState(); message(state.paused ? 'All automatic work is paused. Nothing is sent or published.' : 'The automatic work continues.'); window.dispatchEvent(new Event('clientloom:state')); };
  replace(frame.work, h('span', { class: 'lamp' }, state.paused ? 'Paused' : 'Working'),
    !state.paused ? button('Pause', change('/api/schedule/pause'), { name: 'Pause all automatic work' }) : session.user.role === 'admin' ? button('Continue', change('/api/schedule/resume'), { kind: 'main', name: 'Continue the automatic work' }) : h('span', { class: 'muted hint' }, 'An administrator can continue.'));
}
async function refreshState(background = false) {
  state = await api.get('/api/state', { background });
  drawState();
}

// Pages ----------------------------------------------------------------------------------------
async function mayLeave() {
  if (!unsaved.size) return true;
  const yes = await confirm('Leave without saving?', 'Your changes on this page are not saved yet.', 'Leave without saving', { kind: 'danger' });
  if (yes) unsaved.clear();
  return yes;
}

async function draw() {
  const mine = (round += 1);
  const hash = location.hash;
  const samePage = parse(hash).path === parse(shownHash).path && shownHash !== '';
  const field = document.activeElement?.closest?.('.filters') ? { name: document.activeElement.name, at: document.activeElement.selectionStart } : null;
  shownHash = hash;
  for (const stop of leave) stop();
  leave = [];
  unsaved.clear();
  const { path, query } = parse(hash);
  const found = find(path);
  const cleaners = leave;
  const ctx = {
    user: session.user, admin: session.user.role === 'admin', session, params: found?.params ?? {}, query, path, go,
    /** Draws the page again with fresh data. */
    refresh: async () => { if (mine === round) await draw(); refreshState().catch(() => {}); },
    /** Changes the filters in the address. */
    filter: (values) => { const params = new URLSearchParams(); for (const [k, v] of Object.entries(values)) if (v !== '' && v !== null && v !== undefined && v !== false) params.set(k, v === true ? '1' : v); const text = params.toString(); location.hash = `${path}${text ? `?${text}` : ''}`; },
    every(ms, work) {
      const timer = setInterval(async () => { if (document.hidden) return; try { await work(); } catch { /* the next round tries again */ } }, ms);
      cleaners.push(() => clearInterval(timer));
    },
    onLeave: (work) => cleaners.push(work),
    isCurrent: () => mine === round,
  };
  const waiting = setTimeout(() => { if (mine === round && !samePage) replace(frame.view, h('p', { class: 'muted' }, 'Loading…')); }, 300);
  let result;
  try {
    if (!found) result = { title: 'Page not found', node: empty('There is no page under this address.', link('Go to Today', '#/today')) };
    else if (found.route.admin && !ctx.admin) result = { title: 'Not for your role', node: empty('Only an administrator can open this page.', link('Go to Today', '#/today')) };
    else result = await found.route.render(ctx);
  } catch (error) {
    if (error.status === 401) return;
    if (!error.status && error.code !== 'network') console.error(error);
    result = { title: error.status === 404 ? 'Not found' : 'This page could not be loaded', node: empty(error.code ? error.message : 'Something went wrong in this page. Please load it again.', button('Try again', () => draw())) };
  } finally { clearTimeout(waiting); }
  if (mine !== round) return;
  const scroll = window.scrollY;
  replace(frame.view, result.node);
  frame.view.dataset.shown = hash;
  frame.title.textContent = result.title;
  document.title = `${result.title} · Clientloom`;
  frame.open(false);
  for (const [key, { a }] of frame.links) { if (key === found?.route.nav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  if (field) {
    const input = frame.view.querySelector(`.filters [name="${field.name}"]`);
    input?.focus();
    if (input?.type === 'search') input.setSelectionRange(field.at, field.at);
  } else if (!samePage) { window.scrollTo(0, 0); frame.title.focus({ preventScroll: true }); }
  if (samePage) window.scrollTo(0, scroll);
}


window.addEventListener('hashchange', async () => {
  if (!session) return;
  if (unsaved.size) {
    const wanted = location.hash;
    history.replaceState(null, '', shownHash || '#/today');
    if (!(await mayLeave())) return;
    if (wanted !== location.hash) history.replaceState(null, '', wanted);
  }
  draw().catch(fail);
});
window.addEventListener('beforeunload', (event) => { if (unsaved.size) event.preventDefault(); });

async function begin() {
  const data = await api.get('/api/session');
  if (!data.user) {
    session = null;
    frame = null;
    root.className = '';
    document.title = 'Clientloom';
    replace(root, signIn(data, begin));
    root.querySelector('input')?.focus();
    return;
  }
  setToken(data.csrf);
  Object.assign(general, data.general);
  session = data;
  buildFrame();
  await Promise.all([refreshState().catch(() => {}), draw()]);
}

let ending = false;
whenSignedOut(async () => {
  if (ending) return;
  ending = true;
  unsaved.clear();
  for (const d of document.querySelectorAll('dialog')) d.close();
  message('Please sign in again.');
  try { await begin(); } finally { ending = false; }
});
setInterval(() => { if (session && !document.hidden) refreshState(true).catch(() => {}); }, 20_000);

begin().catch((error) => { replace(root, h('div', { class: 'starting' }, h('p', error.message), button('Try again', () => location.reload()))); });
