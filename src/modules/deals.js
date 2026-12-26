import { nowIso } from '../core/clock.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { check, date, id as idRule, int, oneOf, optional, str } from '../core/validate.js';
import { displayName } from './contacts.js';

export const STAGES = ['new', 'contacted', 'meeting', 'proposal', 'negotiation', 'won', 'lost'];
const CLOSED = ['won', 'lost'];
const currency = (value) => (/^[A-Z]{3}$/.test(value) ? value : oneOf('a currency code such as EUR')(value));

/** Chances of business. A deal moves through the stages; every change is kept. */
export function createDeals({ db, clock, settings, companies, audit }) {
  const row = (id) => db.get('SELECT * FROM deals WHERE id = ?', id) ?? (() => { throw notFound('This deal'); })();
  const rules = { title: str(200, { required: true }), contact_id: idRule(), value_minor: int(0, 100_000_000_000), currency, next_step: str(300), next_step_on: date(), owner_id: idRule() };

  function references(data, companyId, old = {}) {
    if (data.contact_id && db.get('SELECT company_id FROM contacts WHERE id = ?', data.contact_id)?.company_id !== companyId) throw invalid('The contact belongs to another company.', { contact_id: 'belongs to another company' });
    if (data.owner_id && data.owner_id !== old.owner_id && !db.get('SELECT 1 AS x FROM users WHERE id = ? AND active = 1', data.owner_id)) throw notFound('This user');
  }
  const note = (user, dealId, from, to) => db.run('INSERT INTO deal_history (deal_id, from_stage, to_stage, user_id, at) VALUES (?, ?, ?, ?, ?)', dealId, from, to, user?.id ?? null, nowIso(clock));
  const SELECT = `SELECT d.*, c.name AS company_name, k.first_name, k.last_name, k.email AS contact_email, u.name AS owner_name FROM deals d JOIN companies c ON c.id = d.company_id
    LEFT JOIN contacts k ON k.id = d.contact_id LEFT JOIN users u ON u.id = d.owner_id`;
  const shape = ({ first_name, last_name, contact_email, is_sample, ...d }) => ({ ...d, is_sample: Boolean(is_sample), contact_name: d.contact_id ? displayName({ first_name, last_name, email: contact_email }) : '' });

  const api = {
    row,
    create(user, input, { sample = false } = {}) {
      const { company_id: companyId, stage, ...data } = check({
        ...rules, company_id: idRule({ required: true }), stage: optional(oneOf(...STAGES.filter((s) => !CLOSED.includes(s))), 'new'),
        value_minor: optional(rules.value_minor, 0), currency: optional(currency, settings.get('general').currency), owner_id: optional(rules.owner_id, user?.id ?? null),
      }, input);
      if (!db.get('SELECT 1 AS x FROM companies WHERE id = ?', companyId)) throw notFound('This company');
      references(data, companyId);
      return db.tx(() => {
        const now = nowIso(clock);
        const { id } = db.run('INSERT INTO deals (company_id, contact_id, title, stage, value_minor, currency, next_step, next_step_on, owner_id, is_sample, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          companyId, data.contact_id, data.title, stage, data.value_minor, data.currency, data.next_step, data.next_step_on, data.owner_id, Number(sample), now, now);
        note(user, id, null, stage);
        return api.get(id);
      });
    },
    update(id, input) {
      const old = row(id);
      const data = check(rules, input, { partial: true });
      references(data, old.company_id, old);
      if (data.currency && data.currency !== old.currency && db.get('SELECT 1 AS x FROM proposals WHERE deal_id = ?', id)) throw conflict('The currency cannot change any more, because a proposal exists.');
      const next = { ...old, ...data };
      db.run('UPDATE deals SET title = ?, contact_id = ?, value_minor = ?, currency = ?, next_step = ?, next_step_on = ?, owner_id = ?, updated_at = ? WHERE id = ?', next.title, next.contact_id, next.value_minor, next.currency, next.next_step, next.next_step_on, next.owner_id, nowIso(clock), id);
      return api.get(id);
    },
    move(user, id, input) {
      const { stage, reason } = check({ stage: oneOf(...STAGES), reason: str(500) }, input);
      const old = row(id);
      if (stage === 'lost' && !reason) throw invalid('Please say why the deal was lost. This helps with the next ones.', { reason: 'is required' });
      return db.tx(() => {
        const now = nowIso(clock);
        const closed = CLOSED.includes(stage);
        db.run('UPDATE deals SET stage = ?, closed_reason = ?, closed_at = ?, updated_at = ? WHERE id = ?', stage, closed ? reason : '', closed ? (old.stage === stage ? old.closed_at : now) : null, now, id);
        if (old.stage !== stage) {
          note(user, id, old.stage, stage);
          if (closed) db.run('UPDATE tasks SET done_at = ? WHERE deal_id = ? AND auto_key IS NOT NULL AND done_at IS NULL', now, id);
          if (stage === 'won') companies.advance(old.company_id, 'customer');
        }
        return api.get(id);
      });
    },
    get(id) {
      const deal = db.get(`${SELECT} WHERE d.id = ?`, id) ?? (() => { throw notFound('This deal'); })();
      return {
        ...shape(deal),
        history: db.all('SELECT h.from_stage, h.to_stage, h.at, u.name AS user_name FROM deal_history h LEFT JOIN users u ON u.id = h.user_id WHERE h.deal_id = ? ORDER BY h.id DESC', id),
        proposals: db.all('SELECT id, number, status, issued_on, valid_until FROM proposals WHERE deal_id = ? ORDER BY id DESC', id),
        tasks: db.all('SELECT id, title, due_on, done_at FROM tasks WHERE deal_id = ? ORDER BY done_at IS NOT NULL, due_on IS NULL, due_on', id),
      };
    },
    /** The board: open deals completely, closed ones only the newest of each stage. */
    board(query) {
      const where = ['1 = 1'];
      const params = [];
      if (query.company_id) { where.push('d.company_id = ?'); params.push(Number(query.company_id) || 0); }
      if (query.owner_id) { where.push('d.owner_id = ?'); params.push(Number(query.owner_id) || 0); }
      const filter = where.join(' AND ');
      return {
        stages: STAGES.map((stage) => ({
          stage,
          count: db.get(`SELECT count(*) AS n FROM deals d WHERE ${filter} AND d.stage = ?`, ...params, stage).n,
          sums: db.all(`SELECT d.currency, sum(d.value_minor) AS value_minor FROM deals d WHERE ${filter} AND d.stage = ? GROUP BY d.currency ORDER BY d.currency`, ...params, stage),
          items: db.all(`${SELECT} WHERE ${filter} AND d.stage = ? ORDER BY ${CLOSED.includes(stage) ? 'd.closed_at DESC LIMIT 30' : 'd.next_step_on IS NULL, d.next_step_on, d.id LIMIT 500'}`, ...params, stage).map(shape),
        })),
      };
    },
    remove(user, id) {
      row(id);
      if (db.get('SELECT 1 AS x FROM proposals WHERE deal_id = ?', id)) throw conflict('A deal with proposals cannot be deleted, because their numbers would be missing. Move it to "lost" instead.');
      db.tx(() => {
        db.run('DELETE FROM deals WHERE id = ?', id);
        audit.record(user, 'deal deleted', { type: 'deal', id });
      });
    },
  };
  return api;
}
