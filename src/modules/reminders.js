import { DAY, iso } from '../core/clock.js';
import { addDays } from '../core/timezone.js';

/** Creates tasks that nobody should have to remember. Each one is created only once. */
export function createReminders({ db, clock, tasks, settings }) {
  return {
    run() {
      const today = tasks.today();
      let created = 0;
      const add = (key, task) => { if (tasks.create(task, { autoKey: key })) created += 1; };
      db.tx(() => {
        for (const d of db.all("SELECT id, title, company_id, contact_id FROM deals WHERE is_sample = 0 AND stage NOT IN ('won', 'lost') AND next_step = '' AND updated_at < ? AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.deal_id = deals.id AND t.done_at IS NULL)", iso(clock.now() - DAY))) {
          add(`deal without next step:${d.id}`, { title: `Decide the next step: ${d.title}`.slice(0, 300), due_on: today, company_id: d.company_id, contact_id: d.contact_id, deal_id: d.id });
        }
        for (const d of db.all("SELECT id, title, next_step, next_step_on, company_id, contact_id FROM deals WHERE is_sample = 0 AND stage NOT IN ('won', 'lost') AND next_step <> '' AND next_step_on <= ?", today)) {
          add(`next step:${d.id}:${d.next_step_on}`, { title: `${d.next_step} (${d.title})`.slice(0, 300), due_on: d.next_step_on, company_id: d.company_id, contact_id: d.contact_id, deal_id: d.id });
        }
        for (const p of db.all("SELECT p.id, p.number, p.valid_until, d.id AS deal_id, d.company_id, d.contact_id FROM proposals p JOIN deals d ON d.id = p.deal_id WHERE d.is_sample = 0 AND p.status = 'sent' AND p.valid_until <= ? AND p.valid_until >= ?", addDays(today, 3), today)) {
          add(`proposal expires:${p.id}`, { title: `Ask about proposal ${p.number}, valid until ${p.valid_until}`, due_on: today, company_id: p.company_id, contact_id: p.contact_id, deal_id: p.deal_id });
        }
        const networks = settings.get('networks');
        for (const [field, name] of [['linkedin_expires_on', 'LinkedIn'], ['instagram_expires_on', 'Instagram']]) {
          if (networks[field] && networks[field] <= addDays(today, 7)) add(`token:${name}:${networks[field]}`, { title: `Renew the access to ${name}, it ends on ${networks[field]}`, due_on: today });
        }
      });
      return created;
    },
  };
}
