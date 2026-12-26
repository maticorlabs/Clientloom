import { nowIso } from '../core/clock.js';
import { conflict, invalid, notFound } from '../core/errors.js';
import { digitsOf, lineTotal, totals } from '../core/money.js';
import { addDays, localDate } from '../core/timezone.js';
import { check, date, int, list, object, oneOf, optional, str } from '../core/validate.js';
import { countryName } from '../core/countries.js';

const NEXT = { draft: ['sent'], sent: ['accepted', 'declined'], accepted: ['sent'], declined: ['sent'] };

/** Proposals belong to a deal. After sending, the content stays as the customer received it. */
export function createProposals({ db, clock, settings, deals, audit }) {
  const row = (id) => db.get('SELECT * FROM proposals WHERE id = ?', id) ?? (() => { throw notFound('This proposal'); })();
  const today = () => localDate(clock.now(), settings.get('general').time_zone);
  const itemRule = object({ text: str(1000, { required: true, lines: true }), quantity_milli: int(1, 1_000_000_000), price_minor: int(-10_000_000_000, 10_000_000_000), tax_bp: int(0, 10_000) });
  const rules = { recipient: str(500, { lines: true, required: true }), intro: str(5000, { lines: true }), closing: str(5000, { lines: true }), issued_on: date({ required: true }), valid_until: date({ required: true }), items: list(itemRule, 100, { min: 1, unique: false }) };

  function verify(p) {
    if (p.valid_until < p.issued_on) throw invalid('The proposal must be valid at least until the day of its date.', { valid_until: 'is before the date of the proposal' });
    const sum = p.items && totals(p.items);
    if (sum && (sum.net < 0 || !Number.isSafeInteger(sum.total))) throw invalid('The total of the proposal must not be negative or extremely large.', { items: 'give no valid total' });
  }
  function saveItems(id, items) {
    db.run('DELETE FROM proposal_items WHERE proposal_id = ?', id);
    items.forEach((item, i) => db.run('INSERT INTO proposal_items (proposal_id, position, text, quantity_milli, price_minor, tax_bp) VALUES (?, ?, ?, ?, ?, ?)', id, i + 1, item.text, item.quantity_milli, item.price_minor, item.tax_bp));
  }
  /** The counter is kept separately, so a number is never given twice, even after a deletion. */
  function nextNumber(day) {
    const year = day.slice(0, 4);
    const name = `proposals ${year}`;
    db.run("INSERT INTO internal (name, value) VALUES (?, '1') ON CONFLICT (name) DO UPDATE SET value = CAST(value AS INTEGER) + 1", name);
    return `${year}-${String(db.get('SELECT value FROM internal WHERE name = ?', name).value).padStart(4, '0')}`;
  }
  function suggestedRecipient(deal) {
    const company = db.get('SELECT name, address, city, country FROM companies WHERE id = ?', deal.company_id);
    const contact = deal.contact_id ? db.get('SELECT first_name, last_name FROM contacts WHERE id = ?', deal.contact_id) : null;
    const place = company.address ? company.address.split(/,\s*/) : [company.city];
    return [company.name, [contact?.first_name, contact?.last_name].filter(Boolean).join(' '), ...place, countryName(company.country)].filter(Boolean).join('\n').slice(0, 500);
  }

  const api = {
    /** Creates a draft with sensible content: one line with the value of the deal. */
    create(dealId, input = {}, { sample = false } = {}) {
      const deal = deals.row(dealId);
      const general = settings.get('general');
      const issued = input.issued_on ?? today();
      const data = check({
        recipient: optional(rules.recipient, suggestedRecipient(deal)), intro: optional(rules.intro, ''), closing: optional(rules.closing, ''), issued_on: optional(rules.issued_on, issued), valid_until: optional(rules.valid_until, null),
        items: optional(rules.items, [{ text: deal.title, quantity_milli: 1000, price_minor: deal.value_minor, tax_bp: general.tax_bp }]),
      }, input);
      data.valid_until ??= addDays(data.issued_on, general.proposal_days);
      verify(data);
      return db.tx(() => {
        const now = nowIso(clock);
        const number = sample ? `SAMPLE-${dealId}-${db.get('SELECT count(*) AS n FROM proposals WHERE deal_id = ?', dealId).n + 1}` : nextNumber(today());
        const { id } = db.run('INSERT INTO proposals (deal_id, number, recipient, intro, closing, currency, issued_on, valid_until, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', dealId, number, data.recipient, data.intro, data.closing, deal.currency, data.issued_on, data.valid_until, now, now);
        saveItems(id, data.items);
        return api.get(id);
      });
    },
    get(id) {
      const p = row(id);
      const items = db.all('SELECT position, text, quantity_milli, price_minor, tax_bp FROM proposal_items WHERE proposal_id = ? ORDER BY position', id).map((i) => ({ ...i, total_minor: lineTotal(i.quantity_milli, i.price_minor) }));
      const deal = deals.row(p.deal_id);
      return { ...p, items, ...totals(items), digits: digitsOf(p.currency), deal_title: deal.title, company_id: deal.company_id, expired: p.status === 'sent' && p.valid_until < today() };
    },
    update(id, input) {
      const old = row(id);
      if (old.status !== 'draft') throw conflict('This proposal was already sent and stays as the customer received it. Create a copy to change it.');
      const { items, ...data } = check(rules, input, { partial: true });
      const next = { ...old, ...data };
      verify({ ...next, items });
      return db.tx(() => {
        db.run('UPDATE proposals SET recipient = ?, intro = ?, closing = ?, issued_on = ?, valid_until = ?, updated_at = ? WHERE id = ?', next.recipient, next.intro, next.closing, next.issued_on, next.valid_until, nowIso(clock), id);
        if (items) saveItems(id, items);
        return api.get(id);
      });
    },
    copy(id) {
      const old = api.get(id);
      return api.create(old.deal_id, { recipient: old.recipient, intro: old.intro, closing: old.closing, items: old.items.map(({ text, quantity_milli, price_minor, tax_bp }) => ({ text, quantity_milli, price_minor, tax_bp })) });
    },
    /** Clientloom does not send proposals itself; a person records what happened. */
    setStatus(user, id, input) {
      const { status } = check({ status: oneOf('sent', 'accepted', 'declined') }, input);
      const old = row(id);
      if (old.status === status) return api.get(id);
      if (!NEXT[old.status].includes(status)) throw conflict(`A proposal with the state "${old.status}" cannot become "${status}".`);
      return db.tx(() => {
        db.run('UPDATE proposals SET status = ?, updated_at = ? WHERE id = ?', status, nowIso(clock), id);
        const deal = deals.row(old.deal_id);
        if (status === 'sent' && ['new', 'contacted', 'meeting'].includes(deal.stage)) deals.move(user, deal.id, { stage: 'proposal' });
        audit.record(user, `proposal ${status}`, { type: 'proposal', id, detail: { number: old.number } });
        return api.get(id);
      });
    },
  };
  return api;
}
