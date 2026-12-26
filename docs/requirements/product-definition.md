# Product definition

## Vision

A small company wins clients in a steady, decent way without hiring a sales department and without renting five tools. Clientloom does the repetitive work at chosen times; people decide who is contacted and what is said.

## Personas

| Persona | Situation | Wants |
|---|---|---|
| Owner, not technical | runs the company, looks in once a day | a start by double click, clear guidance, one page that says what needs a decision |
| Sales person | works with the program all day | quick capture, reasons why a company fits, a list of today's tasks, no lost answers |
| Marketing helper (role sales) | posts now and then | ideas and drafts, a calendar, no accidental publishing |
| Recipient | gets a message from a stranger | knows who writes and why, one click to stop |

## Value proposition

"From a list of websites to signed clients in one program on your own computer, with every fact traceable and every message approved."

## MVP scope

1. **Profile and guidance**: company profile, ideal customer, first-start checklist, clearly marked sample data that can be removed.
2. **Research agent**: websites typed, pasted, from CSV or from Brave Search; facts with source and date; robots.txt; protection against internal addresses.
3. **Client gathering**: companies, contacts with level, duplicates and merging, tags, notes, tasks, scores with reasons, CSV in and out.
4. **Pipeline**: deals by stage, activities, reminders, proposals for printing, won and lost reasons, dashboard.
5. **Campaigns**: sequences, templates, preview, test message, approval, SMTP with presets, limits, windows, gaps, replies by IMAP or by hand, bounces, unsubscribes.
6. **Lawful use**: suppression list, legal basis, consent-only countries, export and deletion of personal data.
7. **Content agent**: ideas, drafts, calendar, approval, publishing through LinkedIn and Instagram interfaces or copying by hand.
8. **Optional AI** by Claude: summaries, drafts, reply suggestions; rules and templates otherwise.
9. **Scheduler** with times per job, a pause switch, a log, and safety against double sending.
10. **Security**: sign-in, roles, encrypted secrets, audit log, backup.

## Success measures

| Measure | Target |
|---|---|
| Time from first start to first researched company | under 10 minutes with the checklist |
| Messages sent to suppressed addresses | 0, proven by tests |
| Messages sent twice after a crash | 0; an unclear case is stopped and shown to a person |
| Facts without source | 0 |
| Automated actions while paused | 0 |
| Functions that need AI to work | 0 |

Each measure is checked by an automated test, except the first, which is checked in the acceptance stage by walking the path.

## Deliberately excluded

Mail client, reading social networks, address purchase or guessing, tracking of opens and clicks, telephone and messenger channels, advertisements, invoices, several companies per installation, hosted service. The reasons are in the normalised brief and the competitor analysis.

## Decisions

- Default limits are low (30 messages a day, 10 an hour, gaps of 2 to 6 minutes) because quality counts more than volume.
- When it is uncertain whether a message left the computer, Clientloom does not send again; a person decides.
- Only an administrator can approve campaigns, change settings and manage users; both roles can approve nothing by accident because approval is a separate, confirmed step.
