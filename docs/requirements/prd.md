# Product Requirements Document

## Goals

1. Cover the complete path from an unknown company to a signed client.
2. Contact people lawfully and politely, with proof of origin and approval.
3. Run only when the owner wants it to run.
4. Be usable by a non-technical owner on one Windows PC, and work without AI.

## Features

| Id | Feature | Priority |
|---|---|---|
| F1 | Sign-in, users, roles admin and sales, audit log | must |
| F2 | Company profile, ideal customer, first-start checklist, sample data | must |
| F3 | Research by website list, CSV or Brave Search, with source and date per fact, robots.txt, waiting times, SSRF protection | must |
| F4 | Companies and contacts, level of decision maker, duplicates and merging, tags, notes, search and filters | must |
| F5 | Score against the ideal customer with visible reasons | must |
| F6 | CSV import with column mapping and CSV export | must |
| F7 | Tasks and reminders | must |
| F8 | Pipeline: deals, stages, activities, won and lost reasons | must |
| F9 | Proposals as printable documents | must |
| F10 | Campaigns: sequences, templates with placeholders, preview, test message, approval | must |
| F11 | SMTP with presets, limits per hour and day, windows with time zone and weekdays, random gaps | must |
| F12 | Unsubscribe page and one-click header, suppression list, legal basis, consent-only countries | must |
| F13 | Replies, bounces and unsubscribe requests by IMAP or by hand | must |
| F14 | Export and deletion of personal data | must |
| F15 | Content: ideas, drafts, calendar, approval, LinkedIn and Instagram publishing, copying by hand | must |
| F16 | Scheduler with times per job, pause switch, run log, safe restart | must |
| F17 | Dashboard and conversion figures | must |
| F18 | Claude: company summary, message and post drafts, reply suggestion | should |
| F19 | Backup and restore instructions, start.cmd and stop.cmd | should |
| F20 | Repeated research of known companies after a chosen number of days | should |
| F21 | Image upload to LinkedIn | could, not in version 1 |
| F22 | Connection to other customer lists | could, not in version 1 |

## MVP

F1 to F20. Version 1 covers the complete workflow; leaving out one of the must features would break the path.

## Roadmap

- **Version 1**: F1 to F20 on one PC.
- **Version 1.1**: LinkedIn images, more languages for the rules that recognise roles, additional search services.
- **Version 2**: calendar connection, forms for incoming enquiries, connections to other customer lists.

## Dependencies

| Dependency | Needed for | Without it |
|---|---|---|
| Node.js 24 | everything | does not start; start.cmd explains it |
| SMTP account | sending | campaigns can be prepared, not started |
| Public https address for the unsubscribe page | sending | campaigns cannot start |
| IMAP mailbox | automatic detection of replies | "Record reply" button |
| Brave Search key | search | paste websites |
| LinkedIn and Instagram tokens | automatic publishing | text is offered for copying |
| Anthropic API key | AI drafts | templates and rules |

npm packages stay few: `nodemailer`, `imapflow`, `mailparser`, `cheerio`, `ipaddr.js`, `@anthropic-ai/sdk`; for tests `smtp-server` and `playwright-core`. The architecture stage makes the final choice.

## Risks

| Risk | Effect | Countermeasure |
|---|---|---|
| Unlawful advertising in some countries | fines, damaged reputation | approval, legal basis, consent-only list, clear notice that this is no legal advice |
| Sender reputation | mail lands in spam | low limits, gaps, bounce handling, no tracking, hints on SPF, DKIM and DMARC |
| Double sending after a crash | annoyed recipients | state "sending" is stored before the transfer; unclear messages are never sent again automatically |
| Wrong facts from web pages | wrong salutation | confidence and source visible; person approves; rules prefer no result to a wrong one |
| Hostile web pages or mails | stored scripts, manipulated AI | escaped output, strict content policy, page text marked as data, AI has no tools |
| Research misused to reach the internal network | data leak | address check at connection time, also after redirects |
| Changing interfaces of LinkedIn and Instagram | publishing fails | version is a setting; failure keeps the post and offers copying |
| Loss of the PC | loss of data | backup function; the backup states that secrets are not included |

## Release criteria

1. All must features work and have automated tests; the whole suite passes in under about two minutes.
2. No open defect of severity critical or high; `npm audit` reports no high or critical finding in the packages delivered.
3. The success measures of the product definition are met.
4. Every service that was only tested against a stand-in is named in the documentation.
5. A person without technical knowledge can start, set up and stop the program with the instructions.
