import { nowIso } from '../core/clock.js';

/** Records who did what. Details hold only short facts, never texts, addresses or secrets. */
export function createAudit({ db, clock }) {
  return {
    record(user, action, { type = null, id = null, detail = {} } = {}) {
      db.run('INSERT INTO audit_log (at, user_id, action, object_type, object_id, detail) VALUES (?, ?, ?, ?, ?, ?)', nowIso(clock), user?.id ?? null, action, type, id, JSON.stringify(detail));
    },
    list({ offset, pageSize }) {
      return {
        total: db.get('SELECT count(*) AS n FROM audit_log').n,
        items: db.all('SELECT a.id, a.at, a.action, a.object_type, a.object_id, a.detail, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT ? OFFSET ?', pageSize, offset).map((r) => ({ ...r, detail: JSON.parse(r.detail) })),
      };
    },
  };
}
