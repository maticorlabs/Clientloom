# Database design

SQLite through `node:sqlite`, one file `clientloom.db` in the data folder. All tables are `STRICT`; foreign keys, write-ahead log and `synchronous=FULL` are switched on. Times are ISO 8601 text in UTC, which sorts correctly; days without time are `YYYY-MM-DD`; money is an integer in the smallest unit, quantities in thousandths, tax in hundredths of a percent.

## Relations

```
users ─< sessions, audit_log
companies ─< contacts ─< enrollments >─ campaigns ─< campaign_steps
     │          │              └─< messages ─< replies
     │          └─ facts (also of the company), notes
     ├─< pages, facts, notes, tasks, company_tags >─ tags
     ├─< deals ─< deal_history, proposals ─< proposal_items
     └── research_targets
suppressions, unsubscribe_tokens: independent of contacts, so they survive deletion
posts, jobs, job_runs, settings, secrets, inbox_state, send_log, ai_usage: independent
```

## Important decisions

| Topic | Solution |
|---|---|
| No double sending | `messages` has `UNIQUE (enrollment_id, position)`; the row is stored as `sending` before the transfer |
| Limits survive deletion | `send_log` contains only times; limits are counted there |
| Suppression without readable address | `suppressions.key` is an HMAC-SHA-256 of the normalised address with a random value from the table `internal`. The value is stored in the database on purpose: a backup restored on another PC must still recognise every suppressed address; `label` may show the address and is emptied on deletion of personal data. Domains are stored readable |
| Unsubscribe link after deletion | `unsubscribe_tokens` stores only hashes of token and address |
| Facts edited by people | `edited_fields` lists columns that research must not overwrite |
| Clear origin | `facts.source_url`, `found_at`, `confidence`; `contacts.source`, `source_url`, `source_at`, `legal_basis` |
| One address only once for each company | partial unique index on `company_id, email` |
| Automatic tasks only once | `tasks.auto_key` is unique |
| Encrypted secrets | `secrets.ciphertext`; no other table contains keys or tokens |

## Migrations

`PRAGMA user_version` holds the number of the last migration. `src/db/migrations.js` is an ordered list; at the start missing migrations run one after another, each in a transaction. Before the first change to an existing file, a copy is stored in `backups/`. A database with a higher number than the program knows is refused, so an old program cannot damage it. Migrations are never changed after publication, only added.

## Second start with the same data

The process holds an exclusive transaction on the small file `instance.lock.db`. The operating system releases it even after a crash, so no remains have to be cleaned.

## Schema, version 1

```sql
CREATE TABLE users (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','sales')), password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)), created_at TEXT NOT NULL, last_login_at TEXT
) STRICT;
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token TEXT NOT NULL, created_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, expires_at TEXT NOT NULL
) STRICT;
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL, object_type TEXT, object_id INTEGER, detail TEXT NOT NULL DEFAULT '{}'
) STRICT;
CREATE INDEX idx_audit_at ON audit_log(at);
CREATE TABLE settings (area TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT;
CREATE TABLE secrets (name TEXT PRIMARY KEY, ciphertext TEXT NOT NULL, updated_at TEXT NOT NULL) STRICT;

CREATE TABLE companies (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, domain TEXT UNIQUE, website TEXT,
  industry TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', country TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new','contacted','replied','customer','not_interested')),
  score INTEGER NOT NULL DEFAULT 0 CHECK (score BETWEEN 0 AND 100), score_reasons TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'manual', edited_fields TEXT NOT NULL DEFAULT '[]', name_key TEXT NOT NULL DEFAULT '',
  is_sample INTEGER NOT NULL DEFAULT 0, researched_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_companies_score ON companies(score DESC, id);
CREATE INDEX idx_companies_name_key ON companies(name_key);
CREATE TABLE contacts (
  id INTEGER PRIMARY KEY, company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'person' CHECK (kind IN ('person','general')),
  first_name TEXT NOT NULL DEFAULT '', last_name TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT 'other' CHECK (level IN ('leader','manager','other')),
  email TEXT, email_hash TEXT, phone TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual', source_url TEXT NOT NULL DEFAULT '', source_at TEXT NOT NULL,
  legal_basis TEXT NOT NULL DEFAULT 'undecided'
    CHECK (legal_basis IN ('undecided','consent','existing_customer','legitimate_interest','none')),
  legal_note TEXT NOT NULL DEFAULT '', edited_fields TEXT NOT NULL DEFAULT '[]',
  is_sample INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX idx_contacts_company_email ON contacts(company_id, email) WHERE email IS NOT NULL;
CREATE INDEX idx_contacts_email_hash ON contacts(email_hash);
CREATE INDEX idx_contacts_company ON contacts(company_id);
CREATE TABLE tags (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE) STRICT;
CREATE TABLE company_tags (
  company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE, PRIMARY KEY (company_id, tag_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE distinct_pairs (low_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  high_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE, PRIMARY KEY (low_id, high_id)) STRICT, WITHOUT ROWID;

CREATE TABLE research_targets (
  id INTEGER PRIMARY KEY, url TEXT NOT NULL, domain TEXT NOT NULL UNIQUE,
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','running','done','failed')),
  detail TEXT NOT NULL DEFAULT '', pages_read INTEGER NOT NULL DEFAULT 0, origin TEXT NOT NULL DEFAULT 'typed',
  added_by INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL, finished_at TEXT
) STRICT;
CREATE INDEX idx_targets_status ON research_targets(status, id);
CREATE TABLE pages (
  id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  url TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL, fetched_at TEXT NOT NULL, UNIQUE (company_id, url)
) STRICT;
CREATE TABLE facts (
  id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('name','industry','location','service','email','phone','person','signal','description')),
  value TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', source_url TEXT NOT NULL, found_at TEXT NOT NULL,
  confidence TEXT NOT NULL CHECK (confidence IN ('high','medium','low')), UNIQUE (company_id, kind, value)
) STRICT;

CREATE TABLE notes (
  id INTEGER PRIMARY KEY, company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE, deal_id INTEGER REFERENCES deals(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'note' CHECK (kind IN ('note','call','meeting','email','system')),
  text TEXT NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_notes_company ON notes(company_id, created_at);
CREATE INDEX idx_notes_deal ON notes(deal_id, created_at);
CREATE TABLE deals (
  id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL, title TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new','contacted','meeting','proposal','negotiation','won','lost')),
  value_minor INTEGER NOT NULL DEFAULT 0 CHECK (value_minor >= 0), currency TEXT NOT NULL,
  next_step TEXT NOT NULL DEFAULT '', next_step_on TEXT, closed_reason TEXT NOT NULL DEFAULT '', closed_at TEXT,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL, is_sample INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_deals_stage ON deals(stage, id);
CREATE INDEX idx_deals_company ON deals(company_id);
CREATE TABLE deal_history (
  id INTEGER PRIMARY KEY, deal_id INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  from_stage TEXT, to_stage TEXT NOT NULL, user_id INTEGER REFERENCES users(id) ON DELETE SET NULL, at TEXT NOT NULL
) STRICT;
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, due_on TEXT, done_at TEXT,
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE, contact_id INTEGER REFERENCES contacts(id) ON DELETE SET NULL,
  deal_id INTEGER REFERENCES deals(id) ON DELETE CASCADE, assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  auto_key TEXT UNIQUE, is_sample INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_tasks_due ON tasks(done_at, due_on);
CREATE TABLE proposals (
  id INTEGER PRIMARY KEY, deal_id INTEGER NOT NULL REFERENCES deals(id) ON DELETE CASCADE, number TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','declined')),
  recipient TEXT NOT NULL DEFAULT '', intro TEXT NOT NULL DEFAULT '', closing TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL, issued_on TEXT NOT NULL, valid_until TEXT NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE proposal_items (
  id INTEGER PRIMARY KEY, proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE, position INTEGER NOT NULL,
  text TEXT NOT NULL, quantity_milli INTEGER NOT NULL CHECK (quantity_milli > 0),
  price_minor INTEGER NOT NULL, tax_bp INTEGER NOT NULL CHECK (tax_bp BETWEEN 0 AND 10000)
) STRICT;

CREATE TABLE suppressions (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('address','domain')), key TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL CHECK (reason IN ('unsubscribed','bounced','request','manual')),
  note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, UNIQUE (kind, key)
) STRICT;
CREATE TABLE campaigns (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','running','paused','finished')),
  stop_company_on_reply INTEGER NOT NULL DEFAULT 1, approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_at TEXT, content_hash TEXT NOT NULL DEFAULT '', is_sample INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE TABLE campaign_steps (
  id INTEGER PRIMARY KEY, campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 1 AND 6), wait_days INTEGER NOT NULL CHECK (wait_days BETWEEN 0 AND 60),
  subject TEXT NOT NULL, body TEXT NOT NULL, UNIQUE (campaign_id, position)
) STRICT;
CREATE TABLE enrollments (
  id INTEGER PRIMARY KEY, campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  contact_id INTEGER NOT NULL REFERENCES contacts(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'selected' CHECK (status IN ('selected','excluded','active','finished','replied','unsubscribed','bounced','stopped')),
  detail TEXT NOT NULL DEFAULT '', next_step INTEGER NOT NULL DEFAULT 1, due_at TEXT, updated_at TEXT NOT NULL,
  UNIQUE (campaign_id, contact_id)
) STRICT;
CREATE INDEX idx_enrollments_due ON enrollments(status, due_at);
CREATE INDEX idx_enrollments_contact ON enrollments(contact_id);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY, enrollment_id INTEGER NOT NULL REFERENCES enrollments(id) ON DELETE CASCADE,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE, position INTEGER NOT NULL,
  message_id TEXT NOT NULL UNIQUE, subject TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sending','sent','retry','failed','unclear','skipped')),
  attempts INTEGER NOT NULL DEFAULT 1, detail TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, handed_over_at TEXT,
  UNIQUE (enrollment_id, position)
) STRICT;
CREATE INDEX idx_messages_time ON messages(handed_over_at);
CREATE INDEX idx_messages_status ON messages(status);
CREATE TABLE send_log (id INTEGER PRIMARY KEY, at TEXT NOT NULL) STRICT;
CREATE INDEX idx_send_log_at ON send_log(at);
CREATE TABLE unsubscribe_tokens (token_hash TEXT PRIMARY KEY, email_hash TEXT NOT NULL,
  enrollment_id INTEGER REFERENCES enrollments(id) ON DELETE SET NULL, created_at TEXT NOT NULL) STRICT, WITHOUT ROWID;
CREATE TABLE replies (
  id INTEGER PRIMARY KEY, contact_id INTEGER REFERENCES contacts(id) ON DELETE CASCADE,
  campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL, message_ref INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('reply','absence','bounce','unsubscribe')),
  mood TEXT NOT NULL DEFAULT 'unknown' CHECK (mood IN ('interested','question','not_interested','unknown')),
  subject TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', external_id TEXT UNIQUE,
  handled_at TEXT, received_at TEXT NOT NULL, is_sample INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX idx_replies_contact ON replies(contact_id);
CREATE TABLE inbox_state (mailbox TEXT PRIMARY KEY, uid_validity TEXT NOT NULL, last_uid INTEGER NOT NULL) STRICT;

CREATE TABLE posts (
  id INTEGER PRIMARY KEY, network TEXT NOT NULL CHECK (network IN ('linkedin','instagram')), topic TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', image_url TEXT NOT NULL DEFAULT '', planned_at TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('idea','draft','approved','publishing','published','failed','unclear','ready_to_copy')),
  approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL, approved_at TEXT, external_id TEXT NOT NULL DEFAULT '',
  container_id TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', published_at TEXT, is_sample INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_posts_plan ON posts(status, planned_at);

CREATE TABLE jobs (
  name TEXT PRIMARY KEY, enabled INTEGER NOT NULL, days TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL,
  interval_minutes INTEGER NOT NULL CHECK (interval_minutes BETWEEN 1 AND 1440), last_run_at TEXT
) STRICT;
CREATE TABLE job_runs (
  id INTEGER PRIMARY KEY, job TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('running','ok','error','interrupted')), detail TEXT NOT NULL DEFAULT '', manual INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX idx_job_runs ON job_runs(job, id);
CREATE TABLE ai_usage (day TEXT PRIMARY KEY, requests INTEGER NOT NULL) STRICT, WITHOUT ROWID;
```
