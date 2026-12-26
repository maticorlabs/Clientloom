import { DAY, iso } from '../core/clock.js';
import { conflict, notFound } from '../core/errors.js';
import { addDays } from '../core/timezone.js';

/** Invented companies with addresses under .example, which can never belong to anybody. */
const FIRMS = [
  { name: 'Lindenhof Dental Practice', city: 'York', country: 'GB', industry: 'Dental practice', services: ['Implantology', 'Prophylaxis'], signal: 'Job opening: Receptionist', people: [['Clara', 'Lindenhof', 'Owner'], ['Ben', 'Hart', 'Practice manager']] },
  { name: 'Northgate Physiotherapy', city: 'Leeds', country: 'GB', industry: 'Medical practice', services: ['Back training', 'Sports injuries'], signal: 'New location opens in spring', people: [['Priya', 'Nair', 'Managing Director']] },
  { name: 'Atelier Bruno', city: 'Lyon', country: 'FR', industry: 'Marketing and design', services: ['Shop design'], signal: '', people: [['Bruno', 'Petit', 'Fondateur']] },
  { name: 'Hansen Joinery', city: 'Aarhus', country: 'DK', industry: 'Construction', services: ['Stairs', 'Kitchens'], signal: 'We are looking for partners', people: [['Freja', 'Hansen', 'CEO'], ['Olaf', 'Berg', 'Head of Purchasing']] },
  { name: 'Quayside Logistics', city: 'Hull', country: 'GB', industry: 'Logistics and transport', services: ['Freight', 'Warehousing'], signal: 'Digitalisation project started', people: [['Mei', 'Lin', 'Operations Manager']] },
  { name: 'Bäckerei Sonnenkorn', city: 'Köln', country: 'DE', industry: 'Food production', services: ['Bread', 'Catering'], signal: '', people: [['Jonas', 'Müller', 'Inhaber']] },
];
const slug = (name) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');

/** Sample records are marked, are never written to and can be removed without a trace. */
export function createSample({ db, clock, companies, contacts, deals, proposals, tasks, campaigns, replies, posts, scoring, audit }) {
  const exists = () => Boolean(db.get('SELECT 1 AS x FROM companies WHERE is_sample = 1 LIMIT 1') ?? db.get('SELECT 1 AS x FROM campaigns WHERE is_sample = 1 LIMIT 1') ?? db.get('SELECT 1 AS x FROM posts WHERE is_sample = 1 LIMIT 1'));
  const ago = (days) => iso(clock.now() - days * DAY);
  const sample = true;

  return {
    status: () => ({ loaded: exists() }),
    load(user) {
      if (exists()) throw conflict('The sample data are already loaded.');
      return db.tx(() => {
        const made = FIRMS.map((f, i) => {
          const domain = `${slug(f.name)}.example`;
          const site = `https://${domain}/`;
          const company = companies.create({ name: f.name, website: site, industry: f.industry, city: f.city, country: f.country, description: `Invented company for trying out Clientloom.`, tags: ['Sample'] }, { source: 'sample', sample, rescore: false });
          db.run('UPDATE companies SET created_at = ?, researched_at = ? WHERE id = ?', ago(30 - i), ago(30 - i), company.id);
          for (const [kind, value, page] of [...f.services.map((s) => ['service', s, 'services']), ...(f.signal ? [['signal', f.signal, 'jobs']] : [])]) db.run("INSERT INTO facts (company_id, kind, value, source_url, found_at, confidence) VALUES (?, ?, ?, ?, ?, 'medium')", company.id, kind, value, site + page, ago(30 - i));
          const people = f.people.map(([first, last, role]) => contacts.create({ company_id: company.id, first_name: first, last_name: last, role, email: `${slug(first)}.${slug(last)}@${domain}`, legal_basis: i % 3 === 0 ? 'legitimate_interest' : i % 3 === 1 ? 'consent' : 'undecided', legal_note: i % 3 === 1 ? 'Invented: talk at a trade fair' : '' }, { source: 'sample', sourceUrl: `${site}team`, sample, rescore: false }));
          return { company, people };
        });
        const campaign = campaigns.create(user, { name: 'Sample: first contact in spring' }, { sample });
        campaigns.setSteps(campaign.id, { steps: [
          { wait_days: 0, subject: 'An idea for {{company}}', body: 'Hello {{first_name|there}},\n\nI looked at the website of {{company}} and wondered how your customers book an appointment today.\n\nWe offer {{offer|websites with online booking}}. Would a short call next week suit you?' },
          { wait_days: 5, subject: 'A short question', body: 'Hello {{first_name|there}},\n\ndid my message reach you? A "yes", "no" or "later" is enough.' }] });
        campaigns.addRecipients(campaign.id, { contact_ids: made.map((m) => m.people[0].id) });
        const sent = made.slice(0, 4).map((m, i) => {
          const e = db.get('SELECT id FROM enrollments WHERE campaign_id = ? AND contact_id = ?', campaign.id, m.people[0].id);
          const { id } = db.run("INSERT INTO messages (enrollment_id, campaign_id, position, message_id, subject, body, status, created_at, handed_over_at) VALUES (?, ?, 1, ?, ?, ?, 'sent', ?, ?)", e.id, campaign.id, `<sample-${campaign.id}-${i}@sample.example>`, `An idea for ${m.company.name}`, 'Invented message.', ago(20 - 3 * i), ago(20 - 3 * i));
          db.run("UPDATE enrollments SET status = 'finished', next_step = 2 WHERE id = ?", e.id);
          companies.advance(m.company.id, 'contacted');
          return id;
        });
        const rowOf = (c) => contacts.row(c.id);
        replies.receive({ contact: rowOf(made[0].people[0]), kind: 'reply', mood: 'interested', subject: 'Re: An idea for Lindenhof', text: 'That sounds good. Please call me on Thursday.', messageRef: sent[0], campaignId: campaign.id, receivedAt: ago(18), sample });
        replies.receive({ contact: rowOf(made[1].people[0]), kind: 'reply', mood: 'question', subject: 'Re: An idea for Northgate', text: 'What would this cost for two locations?', messageRef: sent[1], campaignId: campaign.id, receivedAt: ago(2), sample });
        db.run("UPDATE enrollments SET status = 'stopped', detail = 'Sample data goes no further.' WHERE campaign_id = ? AND status = 'finished'", campaign.id);
        db.run("UPDATE campaigns SET status = 'draft' WHERE id = ?", campaign.id);

        const today = tasks.today();
        const deal = (m, title, value, stages, more = {}) => {
          const d = deals.create(user, { company_id: m.company.id, contact_id: m.people[0].id, title, value_minor: value, ...more }, { sample });
          for (const [stage, reason] of stages) deals.move(user, d.id, { stage, ...(reason && { reason }) });
          return d;
        };
        const first = deal(made[0], 'Website with online booking', 480000, [['meeting'], ['proposal']], { next_step: 'Ask about the proposal', next_step_on: addDays(today, 2) });
        deal(made[1], 'Booking for two locations', 320000, [['contacted']], { next_step: 'Send prices', next_step_on: today });
        deal(made[3], 'Catalogue of kitchens', 650000, [['meeting'], ['negotiation'], ['won']]);
        deal(made[2], 'Shop design', 210000, [['contacted'], ['lost', 'No budget this year']]);
        const p = proposals.create(first.id, { intro: 'Thank you for the friendly talk. We propose:', closing: 'We look forward to working with you.', items: [{ text: 'Design and set-up', quantity_milli: 1000, price_minor: 360000, tax_bp: 1900 }, { text: 'Training, hours', quantity_milli: 8000, price_minor: 15000, tax_bp: 1900 }] }, { sample });
        proposals.setStatus(user, p.id, { status: 'sent' });
        tasks.create({ title: 'Call Clara Lindenhof', due_on: today, company_id: made[0].company.id, contact_id: made[0].people[0].id }, { sample });
        posts.create(user, { network: 'linkedin', topic: 'Three questions before a new website', text: 'Before you plan a new website, answer three questions:\n\n1. What should visitors do there?\n2. What keeps them from doing it today?\n3. Who looks after it afterwards?\n\n#Websites', planned_at: iso(clock.now() + 3 * DAY) }, { sample });
        posts.create(user, { network: 'instagram', topic: 'Behind the scenes: a morning in the workshop', planned_at: iso(clock.now() + 5 * DAY) }, { sample });
        for (const m of made) scoring.rescore(m.company.id);
        audit.record(user, 'sample data loaded');
        return { loaded: true };
      });
    },
    /** Own records at a sample company are kept; the company then becomes a normal one. */
    remove(user) {
      if (!exists()) throw notFound('Sample data');
      return db.tx(() => {
        const kept = db.run(`UPDATE companies SET is_sample = 0 WHERE is_sample = 1 AND (EXISTS (SELECT 1 FROM contacts x WHERE x.company_id = companies.id AND x.is_sample = 0) OR EXISTS (SELECT 1 FROM deals x WHERE x.company_id = companies.id AND x.is_sample = 0)
          OR EXISTS (SELECT 1 FROM tasks x WHERE x.company_id = companies.id AND x.is_sample = 0) OR EXISTS (SELECT 1 FROM notes x WHERE x.company_id = companies.id AND x.user_id IS NOT NULL))`).changes;
        // An own deal, task or note may refer to a sample contact or deal, which then has to stay too.
        db.run("UPDATE deals SET is_sample = 0 WHERE is_sample = 1 AND (EXISTS (SELECT 1 FROM tasks x WHERE x.deal_id = deals.id AND x.is_sample = 0) OR EXISTS (SELECT 1 FROM notes x WHERE x.deal_id = deals.id AND x.user_id IS NOT NULL) OR EXISTS (SELECT 1 FROM proposals p WHERE p.deal_id = deals.id AND p.number NOT LIKE 'SAMPLE-%'))");
        db.run('UPDATE companies SET is_sample = 0 WHERE is_sample = 1 AND EXISTS (SELECT 1 FROM deals x WHERE x.company_id = companies.id AND x.is_sample = 0)');
        db.run('UPDATE contacts SET is_sample = 0 WHERE is_sample = 1 AND EXISTS (SELECT 1 FROM notes x WHERE x.contact_id = contacts.id AND x.user_id IS NOT NULL)');
        for (const table of ['tasks', 'replies', 'posts', 'campaigns', 'deals', 'contacts', 'companies']) db.run(`DELETE FROM ${table} WHERE is_sample = 1`);
        db.run("DELETE FROM tags WHERE name = 'Sample' AND NOT EXISTS (SELECT 1 FROM company_tags x WHERE x.tag_id = tags.id)");
        for (const { id } of db.all("SELECT id FROM companies WHERE source = 'sample'")) scoring.rescore(id);
        audit.record(user, 'sample data removed');
        return { loaded: false, kept };
      });
    },
  };
}
