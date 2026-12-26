import { DAY, MINUTE, nowIso } from '../../core/clock.js';
import { AppError, conflict, invalid, notFound, notReady } from '../../core/errors.js';
import { check, instant, oneOf, optional, pageOf, str, url } from '../../core/validate.js';
import { ideasFor } from './ideas.js';
import { LIMITS, problemsOf } from './networks.js';

const LATE = DAY;

/** Planned posts: draft, approval by an administrator, publishing exactly once. */
export function createPosts({ db, clock, settings, networks, schedule, audit, log }) {
  let closed = false;
  const notBefore = new Map();
  db.run("UPDATE posts SET status = 'unclear', detail = 'The program ended while publishing. Please look at the network whether the post is visible.' WHERE status = 'publishing'");

  const row = (id) => db.get('SELECT * FROM posts WHERE id = ?', id) ?? (() => { throw notFound('This post'); })();
  const shape = ({ container_id, approved_by, created_by, is_sample, external_id: externalId, ...p }) => {
    const link = p.status === 'published' && /^https:\/\/www\.(linkedin|instagram)\.com\//.test(p.detail) ? p.detail : '';
    return { ...p, detail: link ? '' : p.detail, public_url: link, external_id: externalId, is_sample: Boolean(is_sample), problems: ['published', 'publishing'].includes(p.status) ? [] : problemsOf(p), connected: networks.isConnected(p.network) };
  };
  const rules = { network: oneOf('linkedin', 'instagram'), topic: str(300), text: str(6000, { lines: true }), link: url(), image_url: url({ httpsOnly: true }), planned_at: instant() };
  const set = (id, status, detail = '', more = {}) => db.run('UPDATE posts SET status = ?, detail = ?, external_id = COALESCE(?, external_id), published_at = COALESCE(?, published_at), updated_at = ? WHERE id = ?', status, detail, more.externalId ?? null, more.publishedAt ?? null, nowIso(clock), id);

  const api = {
    limits: () => LIMITS,
    ideas: () => ({ items: ideasFor({ profile: settings.get('profile'), ideal: settings.get('ideal') }) }),
    create(user, input, { sample = false } = {}) {
      const data = check({ network: rules.network, topic: optional(rules.topic, ''), text: optional(rules.text, ''), link: optional(rules.link, ''), image_url: optional(rules.image_url, ''), planned_at: optional(rules.planned_at, null) }, input);
      if (!data.topic && !data.text) throw invalid('A post needs a topic or a text.', { topic: 'or a text is required' });
      const now = nowIso(clock);
      const { id } = db.run('INSERT INTO posts (network, topic, text, link, image_url, planned_at, status, is_sample, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', data.network, data.topic, data.text, data.link, data.image_url, data.planned_at, data.text ? 'draft' : 'idea', Number(sample), user?.id ?? null, now, now);
      return api.get(id);
    },
    get: (id) => ({ ...shape(row(id)), approved_by_name: db.get('SELECT u.name FROM posts p JOIN users u ON u.id = p.approved_by WHERE p.id = ?', id)?.name ?? '' }),
    /** Any change ends the approval, because somebody approved the earlier version. */
    update(id, input) {
      const old = row(id);
      if (['publishing', 'published', 'unclear'].includes(old.status)) throw conflict(old.status === 'unclear' ? 'First decide whether this post was published.' : 'A published post cannot be changed here.');
      const next = { ...old, ...check(rules, input, { partial: true }) };
      if (!next.topic && !next.text) throw invalid('A post needs a topic or a text.', { topic: 'or a text is required' });
      if (Object.keys(rules).every((k) => next[k] === old[k])) return api.get(id);
      db.run("UPDATE posts SET network = ?, topic = ?, text = ?, link = ?, image_url = ?, planned_at = ?, status = ?, approved_by = NULL, approved_at = NULL, detail = '', updated_at = ? WHERE id = ?", next.network, next.topic, next.text, next.link, next.image_url, next.planned_at, next.text ? 'draft' : 'idea', nowIso(clock), id);
      return api.get(id);
    },
    copy(user, id, input) {
      const { network } = check({ network: rules.network }, input);
      const old = row(id);
      return api.create(user, { network, topic: old.topic, text: old.text, link: LIMITS[network].link ? old.link : '', image_url: LIMITS[network].image ? old.image_url : '' });
    },
    remove(user, id) {
      if (row(id).status === 'publishing') throw conflict('This post is being published at the moment.');
      db.run('DELETE FROM posts WHERE id = ?', id);
      audit.record(user, 'post deleted', { type: 'post', id });
    },
    list(query) {
      const page = pageOf(query);
      const where = ['1 = 1'];
      const params = [];
      const day = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
      if (day(query.from)) { where.push('COALESCE(published_at, planned_at) >= ?'); params.push(day(query.from)); }
      if (day(query.to)) { where.push('COALESCE(published_at, planned_at) < ?'); params.push(day(query.to)); }
      if (query.unplanned === '1') where.push("planned_at IS NULL AND status <> 'published'");
      if (LIMITS[query.network]) { where.push('network = ?'); params.push(query.network); }
      const filter = where.join(' AND ');
      return { items: db.all(`SELECT * FROM posts WHERE ${filter} ORDER BY COALESCE(published_at, planned_at) IS NULL, COALESCE(published_at, planned_at), id LIMIT ? OFFSET ?`, ...params, page.pageSize, page.offset).map(shape), total: db.get(`SELECT count(*) AS n FROM posts WHERE ${filter}`, ...params).n, page: page.page, pageSize: page.pageSize };
    },
    /** `version` is the time of the last change that the approving person has seen. */
    approve(user, id, input) {
      const { version } = check({ version: str(40, { required: true }) }, input);
      const post = row(id);
      if (!['draft', 'failed'].includes(post.status)) throw conflict('Only a draft can be approved.');
      if (post.updated_at !== version) throw conflict('The post was changed since you looked at it. Please read it again.');
      if (post.is_sample) throw notReady('This is sample data and is never published.');
      const problems = problemsOf(post);
      if (problems.length) throw notReady(problems.join(' '));
      if (!post.planned_at) throw notReady('Choose day and time first.');
      if (Date.parse(post.planned_at) < clock.now() - LATE) throw notReady('The planned time is more than a day ago. Choose a new one.');
      db.run("UPDATE posts SET status = 'approved', approved_by = ?, approved_at = ?, detail = '', updated_at = ? WHERE id = ?", user.id, nowIso(clock), nowIso(clock), id);
      audit.record(user, 'post approved', { type: 'post', id });
      return api.get(id);
    },
    withdraw(user, id) {
      if (!['approved', 'ready_to_copy'].includes(row(id).status)) throw conflict('This post is not approved.');
      db.run("UPDATE posts SET status = 'draft', approved_by = NULL, approved_at = NULL, updated_at = ? WHERE id = ?", nowIso(clock), id);
      audit.record(user, 'approval of a post withdrawn', { type: 'post', id });
      return api.get(id);
    },
    /** For posts that a person has published by hand. */
    markPublished(user, id, input) {
      const { public_url: link } = check({ public_url: optional(url({ httpsOnly: true }), '') }, input);
      const post = row(id);
      if (!['ready_to_copy', 'approved'].includes(post.status)) throw conflict('Only an approved post can be marked as published.');
      set(id, 'published', link, { publishedAt: nowIso(clock) });
      audit.record(user, 'post published by hand', { type: 'post', id });
      return api.get(id);
    },
    resolve(user, id, input) {
      const { decision } = check({ decision: oneOf('published', 'not_published') }, input);
      const post = row(id);
      if (post.status !== 'unclear') throw conflict('This post is not unclear.');
      if (decision === 'published') set(id, 'published', '', { publishedAt: post.planned_at ?? nowIso(clock) });
      else db.run("UPDATE posts SET status = 'draft', approved_by = NULL, approved_at = NULL, detail = '', updated_at = ? WHERE id = ?", nowIso(clock), id);
      audit.record(user, 'unclear post decided', { type: 'post', id, detail: { decision } });
      return api.get(id);
    },

    /** The publishing job: every approved post whose time has come, one after the other. */
    async publishDue() {
      const counts = { published: 0, copy: 0, failed: 0, unclear: 0 };
      const mayContinue = () => !closed && !schedule.paused();
      const tried = new Set();
      while (mayContinue()) {
        const post = db.all("SELECT * FROM posts WHERE status = 'approved' AND is_sample = 0 AND planned_at <= ? ORDER BY planned_at, id", nowIso(clock)).find((p) => !tried.has(p.id) && !((notBefore.get(p.network) ?? 0) > clock.now()));
        if (!post) break;
        tried.add(post.id);
        if (Date.parse(post.planned_at) < clock.now() - LATE) {
          set(post.id, 'failed', 'The planned time passed more than a day ago while the program was not running. Choose a new time and approve again.');
          counts.failed += 1;
          continue;
        }
        if (!networks.isConnected(post.network)) {
          set(post.id, 'ready_to_copy', `No access to ${LIMITS[post.network].name} is stored. Copy the text, publish it yourself and mark it as published.`);
          counts.copy += 1;
          continue;
        }
        set(post.id, 'publishing');
        try {
          const result = await networks.publish(post, { mayContinue });
          set(post.id, 'published', result.url, { externalId: result.id, publishedAt: nowIso(clock) });
          counts.published += 1;
        } catch (error) {
          const known = error instanceof AppError;
          if (!known) log.error('Publishing failed', { error });
          if (!known || error.certain === false) {
            set(post.id, 'unclear', `${known ? error.message : 'An unexpected error occurred.'} Please look at the network whether the post is visible.`);
            counts.unclear += 1;
          } else if (error.later) {
            set(post.id, 'approved', `${error.message} It will be tried again.`);
            notBefore.set(post.network, clock.now() + error.later * MINUTE);
          } else {
            set(post.id, 'failed', error.message);
            counts.failed += 1;
          }
        }
      }
      const parts = [['published', 'published'], ['copy', 'ready to copy'], ['failed', 'failed'], ['unclear', 'unclear']].filter(([k]) => counts[k]).map(([k, text]) => `${counts[k]} ${text}`);
      return parts.length ? `Posts: ${parts.join(', ')}` : null;
    },
    stop() { closed = true; },
  };
  return api;
}
