import { nowIso } from '../core/clock.js';
import { invalid, notFound } from '../core/errors.js';
import { localDate } from '../core/timezone.js';
import { bool, check, date, id as idRule, pageOf, str } from '../core/validate.js';

export function createTasks({ db, clock, settings }) {
  const row = (id) => db.get('SELECT * FROM tasks WHERE id = ?', id) ?? (() => { throw notFound('This task'); })();
  const today = () => localDate(clock.now(), settings.get('general').time_zone);
  const rules = { title: str(300, { required: true }), due_on: date(), company_id: idRule(), contact_id: idRule(), deal_id: idRule(), assignee_id: idRule() };
  const VIEWS = {
    overdue: 'x.done_at IS NULL AND x.due_on < ?', today: 'x.done_at IS NULL AND x.due_on = ?', later: 'x.done_at IS NULL AND (x.due_on > ? OR x.due_on IS NULL)',
    due: 'x.done_at IS NULL AND x.due_on <= ?', open: 'x.done_at IS NULL AND ? IS NOT NULL', done: 'x.done_at IS NOT NULL AND ? IS NOT NULL',
  };

  function complete(data, old = {}) {
    const deal = data.deal_id && (db.get('SELECT company_id FROM deals WHERE id = ?', data.deal_id) ?? (() => { throw notFound('This deal'); })());
    const contact = data.contact_id && (db.get('SELECT company_id FROM contacts WHERE id = ?', data.contact_id) ?? (() => { throw notFound('This contact'); })());
    data.company_id ??= deal?.company_id ?? contact?.company_id ?? null;
    if (data.company_id && !db.get('SELECT 1 AS x FROM companies WHERE id = ?', data.company_id)) throw notFound('This company');
    if ([deal, contact].some((x) => x && x.company_id !== data.company_id)) throw invalid('The contact or the deal belongs to another company.');
    if (data.assignee_id && data.assignee_id !== old.assignee_id && !db.get('SELECT 1 AS x FROM users WHERE id = ? AND active = 1', data.assignee_id)) throw notFound('This user');
    return data;
  }

  return {
    today,
    create(input, { autoKey = null, sample = false } = {}) {
      const data = complete(check(rules, input));
      const { id, changes } = db.run('INSERT INTO tasks (title, due_on, company_id, contact_id, deal_id, assignee_id, auto_key, is_sample, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (auto_key) DO NOTHING',
        data.title, data.due_on, data.company_id, data.contact_id, data.deal_id, data.assignee_id, autoKey, Number(sample), nowIso(clock));
      return changes ? row(id) : null;
    },
    update(id, input) {
      const old = row(id);
      const { done, ...fields } = check({ ...rules, done: bool() }, input, { partial: true });
      const next = complete({ ...old, ...fields }, old);
      const doneAt = done === undefined ? old.done_at : done ? old.done_at ?? nowIso(clock) : null;
      db.run('UPDATE tasks SET title = ?, due_on = ?, company_id = ?, contact_id = ?, deal_id = ?, assignee_id = ?, done_at = ? WHERE id = ?', next.title, next.due_on, next.company_id, next.contact_id, next.deal_id, next.assignee_id, doneAt, id);
      return row(id);
    },
    remove(id) {
      row(id);
      db.run('DELETE FROM tasks WHERE id = ?', id);
    },
    list(query) {
      const page = pageOf(query);
      const view = Object.hasOwn(VIEWS, query.view ?? '') ? query.view : 'open';
      const where = [VIEWS[view]];
      const params = [today()];
      if (query.assignee_id) { where.push('x.assignee_id = ?'); params.push(Number(query.assignee_id) || 0); }
      const items = db.all(`SELECT x.*, c.name AS company_name, d.title AS deal_title, u.name AS assignee_name, k.first_name, k.last_name FROM tasks x
        LEFT JOIN companies c ON c.id = x.company_id LEFT JOIN deals d ON d.id = x.deal_id LEFT JOIN users u ON u.id = x.assignee_id LEFT JOIN contacts k ON k.id = x.contact_id
        WHERE ${where.join(' AND ')} ORDER BY ${view === 'done' ? 'x.done_at DESC' : 'x.due_on IS NULL, x.due_on'}, x.id LIMIT ? OFFSET ?`, ...params, page.pageSize, page.offset);
      return {
        items: items.map(({ first_name, last_name, auto_key, is_sample, ...x }) => ({ ...x, is_sample: Boolean(is_sample), contact_name: [first_name, last_name].filter(Boolean).join(' '), overdue: !x.done_at && Boolean(x.due_on) && x.due_on < params[0] })),
        total: db.get(`SELECT count(*) AS n FROM tasks x WHERE ${where.join(' AND ')}`, ...params).n, page: page.page, pageSize: page.pageSize, today: params[0],
      };
    },
  };
}
