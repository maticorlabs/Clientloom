# Solution architecture

One Node.js process with two listeners, one SQLite database and one scheduler. There is no build step.

```
Browser ──► app listener 127.0.0.1:4180 ──► API ──► modules ──► SQLite
Recipient ─► (reverse proxy, https) ─► unsubscribe listener 127.0.0.1:4181 ─► suppression
Scheduler ─► research │ sending │ inbox │ publishing │ reminders │ maintenance
                │         │         │         │
            websites    SMTP      IMAP   LinkedIn, Instagram          (optional: Brave, Claude)
```

## Components and directories under `source/`

| Path | Responsibility |
|---|---|
| `src/main.js`, `src/stop.js` | start with configuration, opening the browser, orderly end |
| `src/app.js` | composition: creates all modules with their dependencies; tests pass clock, test host names and service addresses here and only here |
| `src/config.js` | environment variables and defaults |
| `src/core/` | clock, errors, log with masking, time zones, CSV, text and address helpers, encryption of secrets |
| `src/db/` | opening, instance lock, migrations |
| `src/modules/` | one file for each subject: `auth`, `audit`, `settings`, `companies`, `contacts`, `scoring`, `duplicates`, `transfer` (CSV), `tasks`, `deals`, `proposals`, `suppression`, `campaigns`, `replies`, `privacy`, `dashboard`, `backup`, `sample`, `ai`, `scheduler` |
| `src/modules/research/` | address rules, protected fetching, robots.txt, HTML reader, extraction, Brave, agent |
| `src/modules/mail/` | composing, SMTP transport, sending job, IMAP reading, classification |
| `src/modules/content/` | ideas and drafts, posts, LinkedIn, Instagram, publishing job |
| `src/web/` | router, sessions and CSRF, static files, API routes by subject, print view, unsubscribe listener |
| `public/` | interface: `index.html`, `app.css`, ES modules in `js/` |
| `test/` | `unit`, `integration`, `api`, `e2e`, `support` with the stand-ins |

Modules know the database and other modules through constructor parameters; only `web` knows HTTP. Each outside service has one adapter.

## API contract

JSON under `/api`; dates as ISO 8601 in UTC; money in the smallest unit; lists as `{items, total, page, pageSize}`; errors as `{error:{code, message, fields?}}` with status 400, 401, 403, 404, 409, 413, 422, 429 or 500. Every changing request needs the session cookie and the header `X-CSRF-Token`.

| Group | Main routes | Role |
|---|---|---|
| Session | `GET /session`, `POST /setup`, `/login`, `/logout`, `/password` | open or own |
| Admin | `/users`, `/settings/:area`, `/audit`, `/backups`, `/privacy/*`, `/sample` | admin |
| Research | `/research/targets`, `/research/search` | both |
| Customers | `/companies`, `/contacts`, `/duplicates`, `/import`, `/export/:kind` | both |
| Selling | `/tasks`, `/deals`, `/proposals` | both |
| Campaigns | `/campaigns`, `/campaigns/:id/steps`, `/recipients`, `/review`, `/preview`, `/test` | both |
| | `/campaigns/:id/approve`, `/resume`, `/messages/:id/resolve` | admin |
| | `/campaigns/:id/pause`: stopping is always allowed | both |
| Replies | `/replies` | both |
| Suppression | `/suppression`: read and add both, remove admin | |
| Content | `/posts`, `/posts/ideas`; `/posts/:id/approve` admin | both |
| AI | `/ai/summary`, `/ai/message`, `/ai/post`, `/ai/reply` | both |
| Schedule | `/schedule` read both; change and pause switch admin; pause itself both | |

The unsubscribe listener knows only `GET` and `POST /u/:token` and `GET /health`.

## Main flows

**Research.** Target in queue → job claims it → robots.txt → up to 8 pages with waiting time → extraction → one transaction stores pages, facts, company, contacts and score.

**Sending.** Job asks: paused? window open? limits free? gap over? → next due recipient → check recipient again (state, suppression, legal basis, approval) → store message as `sending` → hand over to SMTP → `sent`, `retry`, `failed` or `unclear`. A message found in `sending` at the start becomes `unclear`.

**Replies.** IMAP opens the folder read-only → new messages since the last number → assignment by Message-ID references, then by sender address → classification → sequence, suppression and task in one transaction with the new position.

**Publishing.** Approved and due → `publishing` → network → `published`, `failed` or `unclear`.

## Error handling

Expected errors are `AppError` with code, status and a sentence that says what to do. Unexpected ones get a number, are logged, and the user sees only the number. Outside services have time limits; each job catches errors per item, so one bad website or recipient does not stop the others. `unhandledRejection` ends the process after logging, since the database state allows a safe restart.

## Configuration

| Variable | Meaning | Default |
|---|---|---|
| `PORT` | port of the interface | 4180 |
| `CLIENTLOOM_DATA` | data folder | `data` beside the program |
| `CLIENTLOOM_PUBLIC_PORT` | port of the unsubscribe listener | PORT + 1 |
| `CLIENTLOOM_HOSTS` | further permitted host names behind a proxy | empty |
| `CLIENTLOOM_NO_SCHEDULER` | `1` stops the automatic clock | empty |

The addresses listened on are always 127.0.0.1. Everything else is a setting in the interface. There is deliberately no variable for the test exception of the address protection.

## Observability

Log lines as JSON in `logs/clientloom.log` with rotation at 5 MB, secrets and addresses masked; table `job_runs` for each job; audit log; `GET /api/health`.

## Trade-offs

- One process means no parallel growth, but simple guarantees against double sending.
- "Unclear instead of again" can lose a message in rare cases; that is better than a duplicate.
- Rules for extraction find less than an AI, but their results can be explained and are free of charge.
- Without a build step there is no type check; tests and small modules compensate.
