# Technology evaluation

Versions, licences and `npm audit` were checked against the npm registry on 26 December 2026.

## Backend

| Option | Advantages | Disadvantages |
|---|---|---|
| **Node.js 24, own small router on `node:http`** | on the machine; one language for everything; no web framework to keep up to date | some own code for routing, body limits and static files |
| Node.js with Express or Fastify | known, many extensions | dozens of further packages for little gain here |
| Python with FastAPI | good for text work | not on the machine, separate installation for the owner |

**Choice: Node.js 24 with `node:http`.** ES modules, no build step.

## Database

| Option | Advantages | Disadvantages |
|---|---|---|
| **`node:sqlite`** | built in; one file; transactions; simple backup | one writing process; that is exactly what is wanted |
| PostgreSQL | many users, large amounts | separate server to install and maintain |
| JSON files | simplest | no transactions, risk of double sending |

**Choice: `node:sqlite`** with foreign keys, write-ahead log and full synchronisation, because the state of each message must survive a crash. 10,000 contacts are far below its limits.

## Frontend

| Option | Advantages | Disadvantages |
|---|---|---|
| **Plain ES modules, own CSS** | no build, no packages, strict content policy possible; text is set as text, never as HTML | own small helper functions needed |
| React with Vite | large ecosystem | build tools, about a hundred packages |
| Pages rendered by the server | simple | awkward for board, calendar and preview |

**Choice: plain ES modules** with a small function that creates elements.

## Packages

| Purpose | Choice (version seen) | Licence | Alternative and reason against it |
|---|---|---|---|
| Sending | nodemailer 11.2.0 | MIT-0 | own SMTP code: risky encoding and header rules |
| Reading a mailbox | imapflow 2.15.2 | MIT | node-imap: old |
| Understanding mails | mailparser 3.15.12 | MIT | own MIME code: risky |
| Reading HTML | htmlparser2 12.0.0 (only the event parser) | MIT | cheerio 1.2.0: `npm audit` reports high findings in the packages it depends on; browser: heavy |
| Claude | @anthropic-ai/sdk 1.25.0 | MIT or Apache-2.0 according to the package | own HTTP calls: the SDK repeats and classifies errors |
| Test SMTP server | smtp-server 3.23.2 | MIT-0 | only for development |
| Browser tests | playwright-core 1.66.1 with installed Edge | Apache-2.0 | puppeteer: similar; playwright waits better |

Addresses for the protection against internal requests are checked with `net.BlockList` from Node.js, not with a package. Encryption, password hashing and test runner are parts of Node.js too.

## Testing

`node --test` for unit, integration, interface and end-to-end tests; own stand-ins for websites, IMAP, Brave, LinkedIn, Instagram and Claude on 127.0.0.1. Jest and Vitest would add many packages without benefit.

## Packaging

| Option | Assessment |
|---|---|
| **Folder with `start.cmd` and `stop.cmd`** | understandable, no administrator rights, easy to update |
| Docker | not on the machine, too technical for the owner; possible later |
| Installer or single executable | signing and updating are work without need in version 1 |

**Choice: folder with start and stop files.**

## Assessment

- **Cost:** no paid service is necessary to build, test and run. Mail service, search key and AI key are optional and belong to the owner.
- **Licences:** all packages have permissive licences.
- **Security:** few packages, a lock file, `npm audit` as a fixed check.
- **Maintainability:** one language, no build step, small modules.
- **Scalability:** one company, a few users, tens of thousands of contacts. Growth beyond that needs another database; database access is therefore kept in repositories.
