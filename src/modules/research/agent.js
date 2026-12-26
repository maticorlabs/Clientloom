import { DAY, iso, nowIso } from '../../core/clock.js';
import { AppError, conflict, notFound } from '../../core/errors.js';
import { nameKey, shorten } from '../../core/text.js';
import { list, pageOf, check, optional, str } from '../../core/validate.js';
import { VERSION } from '../../config.js';
import { domainOf, websiteOf } from '../companies.js';
import { checkUrl, Refused } from './address.js';
import { choosePages, extractSite } from './extract.js';
import { readHtml } from './html.js';
import { ALLOW_ALL, FORBID_ALL, parseRobots } from './robots.js';

const MAX_REDIRECTS = 5;
const LONGEST_DELAY = 60;

const explain = (error) => {
  if (error instanceof AppError || error.code === 'TIMEOUT') return error.message;
  return { ENOTFOUND: 'There is no website under this name.', EAI_AGAIN: 'The name service does not answer. Is this PC connected to the internet?', ECONNREFUSED: 'The website refuses the connection.', ECONNRESET: 'The website ended the connection.', CERT_HAS_EXPIRED: 'The certificate of the website has expired.', DEPTH_ZERO_SELF_SIGNED_CERT: 'The certificate of the website is not valid.', ERR_TLS_CERT_ALTNAME_INVALID: 'The certificate belongs to another website.', UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'The certificate of the website is not complete.' }[error.code] ?? `The website could not be read (${error.code ?? 'damaged answer'}).`;
};

export function createResearch({ db, clock, settings, companies, contacts, scoring, identity, log, fetchOnce, sleep }) {
  let stopping = new AbortController();
  // After a crash an interrupted target simply starts again; reading twice does no harm.
  db.run("UPDATE research_targets SET status = 'waiting' WHERE status = 'running'");

  function userAgent() {
    const contact = settings.get('research').contact || settings.get('profile').website;
    const ascii = contact.normalize('NFKD').replace(/[^\x20-\x7E]/g, '').replace(/[()\\]/g, '').trim();
    return `Clientloom/${VERSION}${ascii ? ` (+${ascii})` : ' (company research)'}`;
  }

  /** Reads pages of one website politely: robots.txt for each host, one request at a time, with pauses. */
  function createReader(limits) {
    const robots = new Map();
    const lastRequest = new Map();
    const agent = userAgent();

    async function pause(host, seconds) {
      const last = lastRequest.get(host);
      const wait = last === undefined ? 0 : last + seconds * 1000 - clock.now();
      if (wait > 0) await sleep(wait, stopping.signal);
      lastRequest.set(host, clock.now());
    }
    async function robotsOf(url) {
      const known = robots.get(url.origin);
      if (known) return known;
      let rules;
      try {
        let address = `${url.protocol}//${url.host}/robots.txt`;
        let answer;
        for (let i = 0; i <= MAX_REDIRECTS; i += 1) {
          await pause(new URL(address).host, limits.delay_seconds);
          answer = await fetchOnce(address, { userAgent: agent, accept: 'text/plain,*/*;q=0.1', maxBytes: 512 * 1024, timeoutMs: 10_000, signal: stopping.signal });
          if (![301, 302, 303, 307, 308].includes(answer.status) || !answer.headers.location) break;
          address = checkUrl(new URL(answer.headers.location, address).href).href;
        }
        if (answer.status === 200) rules = parseRobots(answer.text);
        else rules = answer.status >= 500 || answer.status === 429 ? FORBID_ALL : ALLOW_ALL;
      } catch (error) {
        // If the rules cannot be read, nothing is read (RFC 9309, 2.3.1.4).
        rules = { ...FORBID_ALL, error };
      }
      robots.set(url.origin, rules);
      return rules;
    }

    return {
      delayOf: (origin) => robots.get(origin)?.delay ?? 0,
      async read(address) {
        let url = checkUrl(address);
        for (let i = 0; i <= MAX_REDIRECTS; i += 1) {
          const rules = await robotsOf(url);
          if (rules.unreachable) throw rules.error ?? new Refused('The website does not give its rules for programs (robots.txt), so nothing is read.');
          if (!rules.allows(url.pathname + url.search)) return { outcome: 'forbidden by robots.txt', url: url.href };
          await pause(url.host, Math.max(limits.delay_seconds, Math.min(rules.delay, LONGEST_DELAY)));
          const answer = await fetchOnce(url.href, { userAgent: agent, signal: stopping.signal });
          if ([301, 302, 303, 307, 308].includes(answer.status) && answer.headers.location) {
            url = checkUrl(new URL(answer.headers.location, url).href);
            url.hash = '';
            continue;
          }
          if (answer.status !== 200) return { outcome: `answer ${answer.status}`, url: url.href };
          if (answer.type && !/html|xml/i.test(answer.type)) return { outcome: 'not a page with text', url: url.href };
          return { outcome: 'read', url: url.href, doc: readHtml(answer.text, url.href) };
        }
        return { outcome: 'too many redirects', url: address };
      },
    };
  }

  /** Some small companies have a website only without https or only with www. A bad certificate is not avoided. */
  function otherAddress(address, code) {
    const url = new URL(address);
    if (code === 'ENOTFOUND' && !url.hostname.startsWith('www.')) url.hostname = `www.${url.hostname}`;
    else if (['ECONNREFUSED', 'ETIMEDOUT', 'TIMEOUT', 'EHOSTUNREACH'].includes(code) && url.protocol === 'https:') url.protocol = 'http:';
    else return null;
    return url.href;
  }

  async function readSite(target) {
    const limits = settings.get('research');
    const reader = createReader(limits);
    let home;
    let first;
    for (let address = target.url; !home;) {
      try {
        home = await reader.read(address);
      } catch (error) {
        first ??= error;
        address = error.aborted || stopping.signal.aborted ? null : otherAddress(address, error.code);
        if (!address) throw first;
      }
    }
    if (home.outcome !== 'read') throw new Refused(`The start page was not read: ${home.outcome}.`);
    const host = new URL(home.url).hostname;
    const pages = [{ ...home, kind: 'home' }];
    const seen = new Set([home.url, target.url]);
    // Whoever asks for very long pauses gets only one visit.
    const max = reader.delayOf(new URL(home.url).origin) > LONGEST_DELAY ? 1 : limits.max_pages;
    let queue = choosePages(home.doc, host, max - 1, seen);
    let attempts = 1;
    while (queue.length && attempts < max) {
      const next = queue.shift();
      if (seen.has(next.url)) continue;
      seen.add(next.url);
      attempts += 1;
      let page;
      try {
        page = await reader.read(next.url);
      } catch (error) {
        if (error.aborted || stopping.signal.aborted) throw error;
        page = { outcome: explain(error), url: next.url };
      }
      if (page.outcome === 'read' && pages.some((p) => p.url === page.url)) continue;
      if (page.outcome === 'read' && domainOf(page.url) !== domainOf(home.url)) page = { outcome: 'leads to another website', url: page.url };
      pages.push({ ...page, kind: next.kind });
      if (page.doc) queue = [...queue, ...choosePages(page.doc, host, max, seen).filter((c) => !queue.some((q) => q.url === c.url) && !pages.some((p) => p.kind === c.kind && p.doc))];
    }
    return { pages, domain: domainOf(home.url) };
  }

  /** People who asked for deletion are not collected again. */
  const forgotten = (key) => Boolean(db.get("SELECT 1 AS x FROM suppressions WHERE kind = 'address' AND key = ? AND reason = 'request'", key));

  function store(target, { pages, domain }) {
    const read = pages.filter((p) => p.doc);
    const site = extractSite(read, domain);
    return db.tx(() => {
      const now = nowIso(clock);
      let id = (target.company_id && db.get('SELECT id FROM companies WHERE id = ?', target.company_id)?.id) ?? companies.byDomain(domain)?.id ?? companies.byDomain(target.domain)?.id;
      const place = site.location;
      const values = { industry: site.industry?.value ?? '', city: place?.city ?? '', country: place?.country ?? '', address: place?.address ?? '', phone: site.phones[0]?.value ?? '', description: site.description?.value ?? '' };
      if (id) companies.fillEmpty(id, { ...values, website: read[0].url });
      else ({ id } = companies.create({ name: site.name.value, website: new URL(read[0].url).origin, ...values }, { source: 'research', rescore: false }));

      const fact = (kind, item, { contactId = null, detail = '' } = {}) => {
        if (!item?.value) return;
        db.run(`INSERT INTO facts (company_id, contact_id, kind, value, detail, source_url, found_at, confidence) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (company_id, kind, value) DO UPDATE SET contact_id = COALESCE(excluded.contact_id, contact_id), detail = excluded.detail, source_url = excluded.source_url, found_at = excluded.found_at, confidence = excluded.confidence`,
        id, contactId, kind, shorten(item.value, 1000), shorten(detail, 500), item.url, now, item.confidence);
      };
      fact('name', site.name);
      fact('industry', site.industry);
      fact('description', site.description);
      if (place) fact('location', { value: [place.address || place.city, place.country].filter(Boolean).join(', '), url: place.url, confidence: place.confidence });
      for (const item of site.services) fact('service', item);
      for (const item of site.phones) fact('phone', item);
      for (const item of site.signals) fact('signal', item);

      let people = 0;
      const emailFact = new Map(site.emails.map((e) => [e.value, e]));
      for (const person of site.people) {
        const name = `${person.first_name} ${person.last_name}`;
        if (forgotten(identity.hashPerson(name, domain)) || (person.email && forgotten(identity.hashEmail(person.email)))) { emailFact.delete(person.email); continue; }
        const known = (person.email && db.get('SELECT * FROM contacts WHERE company_id = ? AND email = ?', id, person.email))
          || db.all('SELECT * FROM contacts WHERE company_id = ?', id).find((c) => nameKey(`${c.first_name} ${c.last_name}`) === nameKey(name));
        let contactId = known?.id;
        if (known) {
          const edited = new Set(JSON.parse(known.edited_fields));
          const next = { ...known };
          for (const field of ['first_name', 'last_name', 'role', 'email', 'phone']) if (!known[field] && person[field] && !edited.has(field)) next[field] = person[field];
          if (next.email !== known.email && db.get('SELECT 1 AS x FROM contacts WHERE company_id = ? AND email = ? AND id <> ?', id, next.email, known.id)) next.email = known.email;
          db.run('UPDATE contacts SET first_name = ?, last_name = ?, role = ?, email = ?, email_hash = ?, phone = ?, kind = ?, updated_at = ? WHERE id = ?', next.first_name, next.last_name, next.role, next.email, next.email ? identity.hashEmail(next.email) : null, next.phone, next.first_name || next.last_name ? 'person' : known.kind, now, known.id);
        } else {
          contactId = contacts.create({ company_id: id, first_name: person.first_name, last_name: person.last_name, role: shorten(person.role, 150), email: person.email, phone: person.phone }, { source: 'research', sourceUrl: person.url, rescore: false }).id;
        }
        people += 1;
        fact('person', { value: name, url: person.url, confidence: person.confidence }, { contactId, detail: person.role });
        if (person.email) { fact('email', { ...emailFact.get(person.email), url: emailFact.get(person.email)?.url ?? person.url }, { contactId }); emailFact.delete(person.email); }
      }
      for (const item of site.general) {
        if (forgotten(identity.hashEmail(item.value))) { emailFact.delete(item.value); continue; }
        const known = db.get('SELECT id FROM contacts WHERE company_id = ? AND email = ?', id, item.value);
        const contactId = known?.id ?? contacts.create({ company_id: id, kind: 'general', email: item.value }, { source: 'research', sourceUrl: item.url, rescore: false }).id;
        fact('email', item, { contactId });
        emailFact.delete(item.value);
      }
      for (const item of emailFact.values()) if (!forgotten(identity.hashEmail(item.value))) fact('email', item);

      // What a page no longer says is removed; pages that could not be read this time keep their facts.
      for (const page of pages) if (page.doc || /^answer (404|410)$/.test(page.outcome)) db.run('DELETE FROM facts WHERE company_id = ? AND source_url = ? AND found_at < ?', id, page.url, now);
      db.run('DELETE FROM pages WHERE company_id = ?', id);
      for (const page of pages) db.run('INSERT INTO pages (company_id, url, kind, title, text, outcome, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', id, page.url, page.kind, page.doc?.title ?? '', page.doc?.text.slice(0, 20_000) ?? '', page.outcome, now);
      db.run('UPDATE companies SET researched_at = ? WHERE id = ?', now, id);
      scoring.rescore(id);
      const detail = `${read.length} page${read.length === 1 ? '' : 's'} read, ${people} ${people === 1 ? 'person' : 'people'} with role, ${site.emails.length} address${site.emails.length === 1 ? '' : 'es'}`;
      db.run("UPDATE research_targets SET status = 'done', company_id = ?, detail = ?, pages_read = ?, finished_at = ? WHERE id = ?", id, detail, read.length, now, target.id);
      return id;
    });
  }

  const shape = (t) => ({ ...t });
  const api = {
    /** Adds websites. The answer names what was added, known or refused. */
    add(user, input, { origin = 'typed' } = {}) {
      const { text, urls } = check({ text: optional(str(100_000, { lines: true }), ''), urls: optional(list(str(500), 500), []) }, input);
      const entries = [...urls, ...text.split(/[\s,;]+/)].map((x) => x.trim().replace(/^["'<]+|["'>]+$/g, '')).filter(Boolean);
      if (entries.length > 500) throw new AppError(400, 'invalid', 'Please add at most 500 websites at once.');
      const result = { added: [], known: [], refused: [] };
      db.tx(() => {
        for (const entry of entries) {
          try {
            const url = websiteOf(entry);
            if (!url) throw new Refused('This is not a web address.');
            checkUrl(url);
            const domain = domainOf(url);
            const existing = db.get('SELECT id, status FROM research_targets WHERE domain = ?', domain);
            if (existing) { result.known.push({ input: shorten(entry, 200), domain, status: existing.status, id: existing.id }); continue; }
            const { id } = db.run('INSERT INTO research_targets (url, domain, company_id, origin, added_by, created_at) VALUES (?, ?, ?, ?, ?, ?)', url, domain, companies.byDomain(domain)?.id ?? null, origin, user?.id ?? null, nowIso(clock));
            result.added.push({ id, domain });
          } catch (error) {
            if (!(error instanceof AppError)) throw error;
            result.refused.push({ input: shorten(entry, 200), reason: error.message });
          }
        }
      });
      return result;
    },
    list(query) {
      const page = pageOf(query);
      const status = ['waiting', 'running', 'done', 'failed'].includes(query.status) ? query.status : null;
      const filter = status ? 'WHERE r.status = ?' : '';
      const params = status ? [status] : [];
      return {
        items: db.all(`SELECT r.id, r.url, r.domain, r.status, r.detail, r.pages_read, r.origin, r.created_at, r.finished_at, r.company_id, c.name AS company_name, c.score FROM research_targets r LEFT JOIN companies c ON c.id = r.company_id ${filter}
          ORDER BY CASE r.status WHEN 'running' THEN 0 WHEN 'waiting' THEN 1 ELSE 2 END, COALESCE(r.finished_at, '') DESC, r.id LIMIT ? OFFSET ?`, ...params, page.pageSize, page.offset).map(shape),
        total: db.get(`SELECT count(*) AS n FROM research_targets r ${filter}`, ...params).n, page: page.page, pageSize: page.pageSize,
        counts: Object.fromEntries(db.all('SELECT status, count(*) AS n FROM research_targets GROUP BY status').map((r) => [r.status, r.n])),
      };
    },
    again(id) {
      const target = db.get('SELECT status FROM research_targets WHERE id = ?', id);
      if (!target) throw notFound('This website');
      if (target.status === 'running') throw conflict('This website is being read at the moment.');
      db.run("UPDATE research_targets SET status = 'waiting', detail = '', finished_at = NULL WHERE id = ?", id);
    },
    remove(id) {
      const target = db.get('SELECT status FROM research_targets WHERE id = ?', id);
      if (!target) throw notFound('This website');
      if (target.status === 'running') throw conflict('This website is being read at the moment.');
      db.run('DELETE FROM research_targets WHERE id = ?', id);
    },
    waiting: () => db.get("SELECT count(*) AS n FROM research_targets WHERE status = 'waiting'").n,

    /** Reads the next website of the queue. Returns null if nothing is waiting. */
    async runNext() {
      if (stopping.signal.aborted) stopping = new AbortController();
      const target = db.tx(() => {
        const next = db.get("SELECT * FROM research_targets WHERE status = 'waiting' ORDER BY id LIMIT 1");
        if (next) db.run("UPDATE research_targets SET status = 'running' WHERE id = ?", next.id);
        return next;
      });
      if (!target) return null;
      try {
        const site = await readSite(target);
        store(target, site);
        return { ok: true, domain: target.domain };
      } catch (error) {
        if (stopping.signal.aborted) {
          db.run("UPDATE research_targets SET status = 'waiting' WHERE id = ?", target.id);
          return null;
        }
        if (!(error instanceof AppError) && !error.code) log.error('A website could not be evaluated', { domain: target.domain, error });
        db.run("UPDATE research_targets SET status = 'failed', detail = ?, finished_at = ? WHERE id = ?", shorten(explain(error), 500), nowIso(clock), target.id);
        return { ok: false, domain: target.domain };
      }
    },
    /** Puts companies whose last visit is too long ago into the queue again. */
    queueRepeats() {
      const days = settings.get('research').again_days;
      if (!days) return 0;
      const before = iso(clock.now() - days * DAY);
      let count = 0;
      db.tx(() => {
        for (const c of db.all('SELECT id, website, domain FROM companies WHERE is_sample = 0 AND domain IS NOT NULL AND researched_at IS NOT NULL AND researched_at < ? LIMIT 200', before)) {
          const target = db.get('SELECT id, status FROM research_targets WHERE domain = ? OR company_id = ? ORDER BY domain = ? DESC', c.domain, c.id, c.domain);
          if (target && target.status !== 'done') continue;
          if (target) db.run("UPDATE research_targets SET status = 'waiting', origin = 'repeat' WHERE id = ?", target.id);
          else db.run("INSERT INTO research_targets (url, domain, company_id, origin, created_at) VALUES (?, ?, ?, 'repeat', ?)", c.website, c.domain, c.id, nowIso(clock));
          count += 1;
        }
      });
      return count;
    },
    /** Ends the visit that is going on; the website stays in the queue. */
    interrupt() { stopping.abort(); },
  };
  return api;
}

