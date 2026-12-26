import { DAY, iso } from '../core/clock.js';
import { invalid } from '../core/errors.js';
import { addDays, isDate, localDate, weekdayOf, zonedToUtc } from '../core/timezone.js';

/** Data for the pages Today and Figures. Everything is counted from the stored records. */
export function createDashboard({ db, clock, settings, secrets, schedule, sender, campaigns, tasks, duplicates }) {
  const count = (sql, ...params) => db.get(`SELECT count(*) AS n FROM ${sql}`, ...params).n;

  /** The way from an empty program to the first campaign. Only the first five are really needed. */
  function checklist() {
    const profile = settings.get('profile');
    const ideal = settings.get('ideal');
    const missing = campaigns.missingSettings().map((m) => m.text);
    const own = (table) => count(`${table} WHERE is_sample = 0`) > 0;
    return [
      { key: 'profile', text: 'Describe your company and what customers gain', href: '#/settings/profile', admin: true, done: Boolean(profile.company_name && profile.offer && profile.value_proposition) },
      { key: 'ideal', text: 'Describe the customers you are looking for', href: '#/settings/ideal', admin: true, done: ideal.industries.length > 0 && ideal.places.length > 0 },
      { key: 'research', text: 'Add websites of companies and let them be read', href: '#/research', done: count("research_targets WHERE status = 'done'") > 0 || own('companies') },
      { key: 'legal', text: 'Choose a legal basis for at least one contact', href: '#/contacts?legal_basis=undecided', done: count("contacts WHERE is_sample = 0 AND legal_basis IN ('consent', 'existing_customer', 'legitimate_interest')") > 0 },
      { key: 'mail', text: missing.length ? `Prepare sending. Still missing: ${missing.length > 3 ? `${missing.slice(0, 2).join(', ')} and ${missing.length - 2} more entries` : missing.join(', ')}` : 'Prepare sending', href: '#/settings/mail', admin: true, done: !missing.length },
      { key: 'mailbox', text: 'Connect your mailbox, so that replies are noticed', href: '#/settings/mailbox', admin: true, optional: true, done: settings.get('mailbox').enabled },
      { key: 'campaign', text: 'Write your first campaign', href: '#/campaigns', done: own('campaigns') },
      { key: 'content', text: 'Plan your first post', href: '#/content', optional: true, done: own('posts') },
      { key: 'ai', text: 'Add an Anthropic key for drafts by Claude', href: '#/settings/services', admin: true, optional: true, done: secrets.has('anthropic_key') },
    ];
  }

  /** Things that wait for a person, the most urgent first. */
  function decisions() {
    const list = [];
    const add = (n, one, many, href) => { if (n) list.push({ count: n, text: n === 1 ? one : many.replace('#', n), href }); };
    const sending = sender.status();
    if (sending.problem) list.push({ count: 1, text: `Sending is interrupted: ${sending.problem.detail}`, href: '#/campaigns', urgent: true });
    add(sending.unclear, 'For one message it is not certain whether it was sent', 'For # messages it is not certain whether they were sent', '#/campaigns');
    add(count("posts WHERE status = 'unclear'"), 'For one post it is not certain whether it was published', 'For # posts it is not certain whether they were published', '#/content');
    add(count("replies WHERE kind = 'reply' AND handled_at IS NULL"), 'One reply waits for an answer', '# replies wait for an answer', '#/replies');
    add(db.all("SELECT id FROM campaigns c WHERE is_sample = 0 AND status IN ('draft', 'paused') AND EXISTS (SELECT 1 FROM campaign_steps s WHERE s.campaign_id = c.id) AND EXISTS (SELECT 1 FROM enrollments e WHERE e.campaign_id = c.id AND e.status IN ('selected', 'active'))").length, 'One campaign waits for approval or is paused', '# campaigns wait for approval or are paused', '#/campaigns');
    add(count("posts WHERE status = 'draft' AND is_sample = 0 AND planned_at IS NOT NULL"), 'One planned post waits for approval', '# planned posts wait for approval', '#/content');
    add(count("posts WHERE status = 'ready_to_copy'"), 'One post is ready to be copied', '# posts are ready to be copied', '#/content');
    add(count("posts WHERE status = 'failed'"), 'One post was not published', '# posts were not published', '#/content');
    add(count("contacts WHERE legal_basis = 'undecided' AND email IS NOT NULL AND is_sample = 0"), 'For one contact the legal basis is not decided', 'For # contacts the legal basis is not decided', '#/contacts?legal_basis=undecided');
    add(duplicates.count(), 'Two companies may be the same', '# pairs of companies may be the same', '#/duplicates');
    add(count("research_targets WHERE status = 'failed'"), 'One website could not be read', '# websites could not be read', '#/research?status=failed');
    return list;
  }

  function period(query) {
    const zone = schedule.zone();
    const today = localDate(clock.now(), zone);
    const to = query.to || today;
    const from = query.from || addDays(to, -89);
    if (!isDate(from) || !isDate(to) || from > to) throw invalid('Choose a valid period.');
    if (from < addDays(to, -3700)) throw invalid('The period is longer than ten years.');
    return { from, to, start: iso(zonedToUtc(from, '00:00', zone)), end: iso(zonedToUtc(addDays(to, 1), '00:00', zone)), zone };
  }

  const api = {
    checklist, decisions,
    badges: () => ({ replies: count("replies WHERE kind = 'reply' AND handled_at IS NULL"), tasks: count('tasks WHERE done_at IS NULL AND due_on <= ?', tasks.today()) }),
    today() {
      const week = iso(clock.now() - 7 * DAY);
      return {
        checklist: checklist(), decisions: decisions(), tasks: tasks.list({ view: 'due', pageSize: '10' }), sending: sender.status(), sample: count('companies WHERE is_sample = 1') > 0,
        week: {
          companies: count('companies WHERE is_sample = 0 AND created_at >= ?', week), messages: count("messages WHERE status = 'sent' AND handed_over_at >= ?", week),
          replies: count("replies WHERE is_sample = 0 AND kind = 'reply' AND received_at >= ?", week), open_deals: count("deals WHERE is_sample = 0 AND stage NOT IN ('won', 'lost')"),
        },
        next_posts: db.all("SELECT id, network, topic, text, status, planned_at FROM posts WHERE planned_at >= ? AND status IN ('draft', 'approved') ORDER BY planned_at LIMIT 3", iso(clock.now())),
      };
    },
    figures(query) {
      const { from, to, start, end, zone } = period(query);
      const sample = query.sample === '1';
      const own = (alias) => (sample ? '1 = 1' : `${alias}.is_sample = 0`);
      const n = (sql, ...more) => db.get(sql, start, end, ...more).n;
      const sentWhere = `m.status = 'sent' AND m.handed_over_at >= ? AND m.handed_over_at < ? AND ${own('g')}`;
      const sentFrom = `messages m JOIN enrollments e ON e.id = m.enrollment_id JOIN campaigns g ON g.id = m.campaign_id JOIN contacts k ON k.id = e.contact_id WHERE ${sentWhere}`;
      const written = n(`SELECT count(DISTINCT e.contact_id) AS n FROM ${sentFrom}`);
      const answered = n(`SELECT count(DISTINCT e.contact_id) AS n FROM ${sentFrom} AND EXISTS (SELECT 1 FROM replies r WHERE r.contact_id = e.contact_id AND r.kind = 'reply' AND r.received_at >= m.handed_over_at)`);
      const won = n(`SELECT count(*) AS n FROM deals d WHERE d.stage = 'won' AND d.closed_at >= ? AND d.closed_at < ? AND ${own('d')}`);
      const lost = n(`SELECT count(*) AS n FROM deals d WHERE d.stage = 'lost' AND d.closed_at >= ? AND d.closed_at < ? AND ${own('d')}`);
      const reached = (stage) => n(`SELECT count(DISTINCT d.company_id) AS n FROM deal_history h JOIN deals d ON d.id = h.deal_id WHERE h.at >= ? AND h.at < ? AND h.to_stage = ? AND ${own('d')}`, stage);

      const weeks = [];
      for (let day = addDays(from, 1 - weekdayOf(from)); day <= to; day = addDays(day, 7)) weeks.push({ from: day, start: iso(zonedToUtc(day, '00:00', zone)), end: iso(zonedToUtc(addDays(day, 7), '00:00', zone)), sent: 0, replies: 0 });
      const at = (time) => weeks.find((w) => time >= w.start && time < w.end);
      if (weeks.length <= 160) {
        for (const m of db.all(`SELECT m.handed_over_at AS at FROM ${sentFrom}`, start, end)) at(m.at).sent += 1;
        for (const r of db.all(`SELECT r.received_at AS at FROM replies r WHERE r.kind = 'reply' AND r.received_at >= ? AND r.received_at < ? AND ${own('r')}`, start, end)) at(r.at).replies += 1;
      }
      return {
        from, to, sample_exists: count('companies WHERE is_sample = 1') > 0,
        path: [
          { key: 'researched', label: 'Companies added', count: n(`SELECT count(*) AS n FROM companies c WHERE c.created_at >= ? AND c.created_at < ? AND ${own('c')}`) },
          { key: 'contacted', label: 'Companies written to', count: n(`SELECT count(DISTINCT k.company_id) AS n FROM ${sentFrom}`) },
          { key: 'replied', label: 'Companies that replied', count: n(`SELECT count(DISTINCT k.company_id) AS n FROM replies r JOIN contacts k ON k.id = r.contact_id WHERE r.kind = 'reply' AND r.received_at >= ? AND r.received_at < ? AND ${own('r')}`) },
          { key: 'meeting', label: 'Companies with a meeting', count: reached('meeting') },
          { key: 'proposal', label: 'Companies with a proposal', count: reached('proposal') },
          { key: 'won', label: 'Companies won', count: reached('won') },
        ],
        reply_rate: { part: answered, of: written }, win_rate: { part: won, of: won + lost },
        messages: { sent: n(`SELECT count(*) AS n FROM ${sentFrom}`), bounced: n(`SELECT count(*) AS n FROM replies r WHERE r.kind = 'bounce' AND r.received_at >= ? AND r.received_at < ? AND ${own('r')}`) + n(`SELECT count(*) AS n FROM messages m JOIN campaigns g ON g.id = m.campaign_id WHERE m.status = 'failed' AND m.created_at >= ? AND m.created_at < ? AND ${own('g')}`), unsubscribed: n("SELECT count(*) AS n FROM suppressions s WHERE s.reason = 'unsubscribed' AND s.created_at >= ? AND s.created_at < ?") },
        won_value: db.all(`SELECT d.currency, sum(d.value_minor) AS value_minor FROM deals d WHERE d.stage = 'won' AND d.closed_at >= ? AND d.closed_at < ? AND ${own('d')} GROUP BY d.currency ORDER BY d.currency`, start, end),
        open_value: db.all(`SELECT d.currency, sum(d.value_minor) AS value_minor, count(*) AS count FROM deals d WHERE d.stage NOT IN ('won', 'lost') AND ${own('d')} GROUP BY d.currency ORDER BY d.currency`),
        lost_reasons: db.all(`SELECT d.closed_reason AS reason, count(*) AS count FROM deals d WHERE d.stage = 'lost' AND d.closed_at >= ? AND d.closed_at < ? AND ${own('d')} GROUP BY lower(d.closed_reason) ORDER BY count DESC, reason LIMIT 8`, start, end),
        weeks: weeks.length <= 160 ? weeks.map(({ from: week, sent, replies }) => ({ from: week, sent, replies })) : [],
        campaigns: db.all(`SELECT g.id, g.name, count(*) AS sent, count(DISTINCT e.contact_id) AS written, count(DISTINCT CASE WHEN e.status = 'replied' THEN e.contact_id END) AS replied, count(DISTINCT CASE WHEN e.status = 'unsubscribed' THEN e.contact_id END) AS unsubscribed,
          count(DISTINCT CASE WHEN EXISTS (SELECT 1 FROM replies r WHERE r.contact_id = e.contact_id AND r.mood = 'interested' AND r.kind = 'reply') THEN e.contact_id END) AS interested FROM ${sentFrom} GROUP BY g.id ORDER BY g.id DESC LIMIT 50`, start, end),
        posts: n(`SELECT count(*) AS n FROM posts p WHERE p.status = 'published' AND p.published_at >= ? AND p.published_at < ? AND ${own('p')}`),
      };
    },
  };
  return api;
}
