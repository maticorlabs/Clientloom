# Interface design

## Idea

The name gives the picture: contacts are threads, steps are knots. Wherever something runs in steps (a campaign, the state of a contact, the way to a client) a line with knots shows it: filled knot = done, ring = next, broken line = stopped. At the edge of the navigation runs a woven band; it is coloured while the program works and grey while it is paused, so the most important state is visible on every page. Everything else is quiet: flat areas, thin lines, no shadows on cards, no decorative pictures.

## Journeys

1. **First day (owner):** create administrator → Today with checklist → profile → mail server with test → unsubscribe address → ideal customer → paste websites.
2. **Every morning:** Today → decisions (approvals, unclear messages, replies) → tasks → done.
3. **Winning a client:** Research → company with reasons → legal basis → campaign → approval by the owner → reply → deal → proposal → won.
4. **Posting:** Content → idea → edit → approval → calendar.
5. **Emergency:** pause switch in the header of every page, one click, no question.

## Screens

| Screen | Main content |
|---|---|
| Sign-in, first administrator | one form, explanation in one sentence |
| Today | checklist until finished; "Needs your decision"; tasks; next runs; the week's figures |
| Research | field for many addresses, search, queue with results |
| Companies, company | list with filters; page with facts and their origin, people, reasons for the score, history, tasks, deals |
| Contacts | list with level, legal basis, state; choice of several |
| Pipeline, deal | board or list by stage; deal with next step, history, proposals |
| Campaigns, campaign | list with threads; steps, recipients, review, progress |
| Replies | list and message as text, suggestion, "Create deal", "Done" |
| Content | calendar by week and list, editor with counter |
| Tasks | overdue, today, later, done |
| Figures | path from researched to won, by period |
| Do not contact | suppression list, personal data requests |
| Schedule | pause, table of jobs, log |
| Settings | profile, ideal customer, mail, mailbox, networks, search and AI, users, backup, audit |
| Help | short instructions and legal hints |

## Wireframes

Large (from 1000 px):

```
┌┬───────────────┬──────────────────────────────────────────────┐
││ Clientloom    │ Today                    [Working ● Pause]   │
││ Today         ├──────────────────────────────────────────────┤
││ WIN           │ Needs your decision                      3   │
││ Research      │ ─ Approve "Spring dentists"   42 people  [→] │
││ Companies     │ ─ Message unclear: a@…        decide     [→] │
││ Contacts      ├──────────────────────┬───────────────────────┤
││ Campaigns     │ Tasks today          │ Next runs             │
││ Replies  2    │ □ Call Mrs Weber     │ Sending     10:42     │
││ SELL          │ □ Offer for Acme     │ Replies     10:45     │
││ Pipeline …    ├──────────────────────┴───────────────────────┤
││ SHOW          │ This week  researched 24 · written 60 · …    │
└┴───────────────┴──────────────────────────────────────────────┘
```

Campaign:

```
Spring dentists                          Draft   [Review and approve]
●────────────○────────────○       1 now · 2 after 4 days · 3 after 7
Steps | Recipients 42 (5 excluded) | Progress
Step 1  Subject [ Question about {{company}}          ]
        Text    [ ...                                  ]  Preview for
                                                          [Anna Weber ▾]
```

Phone (360 px):

```
┌──────────────────────┐
│ ☰ Today    [● Pause] │
├──────────────────────┤
│ Needs your decision 3│
│ Approve "Spring d…" →│
└──────────────────────┘
```

## Design system

Colours carry the names of old dyes. Contrasts were calculated: text at least 5.4 to 1 in light and 6.3 to 1 in dark on all areas.

| Token | Light | Dark | Use |
|---|---|---|---|
| bg / surface / raised | #eef0ea / #fbfcf9 / #ffffff | #141917 / #1c2320 / #242c28 | page, areas, fields |
| ink / muted / line | #1b2320 / #55605a / #cfd5cb | #e8ede8 / #a3afa7 / #3a4640 | text, secondary text, lines |
| indigo | #2c3e90 | #a9b8ff | actions, links, focus |
| madder | #a83226 | #ff9f91 | errors, stop, deletion |
| weld | #7d5700 | #ecc05c | attention, decision |
| woad | #23654a | #86d3ad | success, running |

Each colour has a soft background version for labels. Colour is never the only sign; a word always stands beside it.

- **Type:** headings and figures in Bahnschrift or the next narrow system font, text in Segoe UI or the system font. Sizes 13, 15, 18, 24, 32 px; line height 1.5; figures with equal width in tables. No fonts from the internet.
- **Spacing:** 4, 8, 12, 16, 24, 40 px. Corners 3 px, round only for knots and switches.
- **Components:** button (main, normal, quiet, danger), field with label above and help or error below, label, table that becomes a list of blocks on narrow screens, tabs, dialog (`<dialog>`), message at the lower edge, thread with knots, empty state, board, calendar.

## States

| State | Behaviour |
|---|---|
| Loading | text "Loading…" after 300 ms, no jumping |
| Empty | one sentence why it is empty and the button for the first step |
| Error | what happened and what to do; entries remain in the form |
| No permission | the function is absent; if called by address, an explanation |
| Unsaved | question before leaving |
| Destructive action | dialog names the object and what is lost; the button says "Delete company", not "OK" |
| Sample | label "Sample" beside the name |

## Responsive behaviour

- From 1000 px: navigation at the left, two columns where useful.
- 640 to 999 px (for example 800 px in a remote window): narrow navigation behind the menu button, one main column, tables keep the important columns.
- Below 640 px: tables become blocks, the board becomes one stage at a time with a selector, buttons at least 44 px high.

## Accessibility

Real buttons, links, tables and labels; visible focus of 3 px; skip link; moving a deal by a selection field as well as by dragging; messages in a live region; `prefers-reduced-motion` and `prefers-color-scheme` respected, with a manual choice light, dark or automatic.

## Wording

Plain and active: "Stop sending", "Approve and start". Errors say what helps. No technical terms where a simple one exists: "unclear" is explained as "It is not certain whether this message left the computer."
