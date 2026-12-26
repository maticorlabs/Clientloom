# User stories

Roles: **admin** (owner), **sales**. "Person" means either role.

## Set-up

**US-1 First start.** As the owner I create the first administrator so that nobody else can use the program.
- Given a new data folder, when I open the program, then only the page for creating the administrator is offered.
- Given an administrator exists, when anybody calls the set-up again, then it is refused.
- Given a password of fewer than 10 characters, then it is refused with the reason.

**US-2 Guidance.** As the owner I see what is still missing before I can win clients.
- Given profile, mail server or unsubscribe address are missing, when I open "Today", then a checklist names each open item with a link, and finished items are ticked.
- When I load sample data, then every sample record is marked "Sample", no sample address can receive mail, and one button removes all sample data without touching real data.

**US-3 Users.** As an admin I add and lock sales users.
- Given I am sales, when I open or call settings, users, approval or audit functions, then I get "not allowed" (403).
- Given I am the last active admin, then I cannot lock or demote myself.

## Research and gathering

**US-4 Research a list.** As a person I enter company websites and get facts.
- Given three addresses, one invalid, when I add them, then two are queued and the third is named with a reason.
- Given the job "Research" is within its times, then a few public pages of each site are read, and industry, location, services, published addresses, people with role and signals are stored, each with page address and date.
- Given robots.txt forbids a page, then the page is not read and this is shown.
- Given a site or a redirect that leads to an internal address, then nothing is requested and the reason is shown.
- Given a LinkedIn or Instagram address, then it is refused with an explanation.

**US-5 Search.** As a person I search for companies with my Brave key.
- Given results, then I choose which websites are researched; social networks and known companies are marked.
- Given no key, then the page explains how to go on without it.

**US-6 Companies and contacts.** As a person I maintain what I know.
- Given a contact with role "Head of Purchasing", then the level "manager" is proposed; "CEO" gives "leader".
- Given a second company with the same website domain, then it is refused as a duplicate with a link to the first; similar names are listed as possible duplicates and can be merged without losing contacts, notes, tasks or deals.
- Every contact shows source and legal basis; research sets the source but leaves the legal basis "not decided".

**US-7 Score.** As a person I see why a company fits.
- Given an ideal customer, then each company has 0 to 100 points and a list of reasons with points. A change of the ideal customer renews all scores.

**US-8 CSV.** As a person I import and export lists.
- Given a file with other column names, then I assign columns and see a preview before anything is stored.
- Given lines with errors, then the good lines are imported and the bad ones listed with line number and reason.
- Given a cell that begins with `=`, `+`, `-` or `@`, then the export neutralises it.

## Selling

**US-9 Tasks.** As a person I get reminders.
- Given a task due today, then it is on "Today" and marked overdue tomorrow.

**US-10 Pipeline.** As a person I move deals through stages.
- When I move a deal to "Won" or "Lost", then a reason is required for "Lost", the date is stored and an activity is written.
- The pipeline works with mouse, keyboard and on a phone.

**US-11 Proposals.** As a person I write a simple proposal.
- Given items with quantity, price and tax, then net, tax and total are correct to the cent, and the print view contains sender, recipient, number, date and validity.

## Campaigns

**US-12 Sequence.** As a person I prepare a campaign of several steps.
- Given `{{first_name|there}}`, then an empty first name gives "there"; given an unknown placeholder or an empty value without a substitute, then the message is not approved and the recipient is named.
- I can preview each step for each recipient and send a test to my own address.

**US-13 Approval.** As an admin I approve recipients and texts.
- Given sales, then approval is refused.
- Given an approved campaign, when texts or recipients change, then the approval ends.
- Recipients without address, without legal basis, suppressed, or in a consent-only country without consent are excluded and listed with the reason.

**US-14 Sending.** As the owner I want careful sending.
- Given a window of 9:00 to 17:00 on weekdays in a time zone, then nothing is sent outside it, also on the days when the clocks change.
- Given a limit of 10 an hour and 30 a day, then the 11th waits and the 31st waits for the next permitted day.
- Given the program stops while a message is handed over, then after the restart it is marked "unclear" and is not sent again without a decision.
- Given somebody unsubscribes one second before their message is due, then it is not sent.

**US-15 Unsubscribe.** As a recipient I stop messages with one click.
- Given the link, then a page with one button is shown; opening the link alone (as mail scanners do) does not unsubscribe; the one-click POST from the header does.
- Afterwards no campaign can send to the address, also not after a new import.

**US-16 Replies.** As a person I do not lose an answer.
- Given a reply in the mailbox, then the sequence stops, the reply is shown as plain text and a task is created.
- Given an automatic absence note, then the sequence continues and the note is shown.
- Given a permanent delivery failure, then the address is suppressed.
- Without IMAP I record a reply with a button.

**US-17 Personal data.** As an admin I answer requests.
- Given an e-mail address, then I export everything stored about the person, or delete it; the suppression stays effective without the readable address.

## Content

**US-18 Posts.** As a person I plan posts.
- Given an idea, then I get a draft; length and number of hashtags are checked for each network.
- Given a post that was not approved, then it is never published.
- Given an approved post and a token, then it is published once at the planned time; without a token it is offered for copying at that time.
- Given a failure, then the text is kept and the reason shown.

## Operation

**US-19 Schedule.** As the owner I decide when the program works.
- Given the pause switch, then no automatic job starts; manual work remains possible.
- Each job has weekdays, start, end and interval; the log shows start, result and next run.

**US-20 AI.** As a person I may use Claude.
- Without a key all functions remain usable and the AI buttons explain what is missing.
- Text from pages and mails can never trigger an action; results are drafts only.

**US-21 Backup.** As an admin I create a backup and find instructions for restoring it.

## Business workflow

Profile → research → check facts, set legal basis → score → campaign → approval → sending → reply → task and deal → proposal → won or lost → figures. Beside it: idea → draft → approval → publishing.

## Edge cases

- Two contacts share one address: one message only.
- The same person is in two active campaigns: the second excludes the person.
- One person of a company answers: the sequence for the colleagues stops too (can be switched off per campaign).
- The computer was off at the planned time of a post: up to 24 hours late it is still published, later a person decides.
- The program is started twice with the same data folder: the second start is refused.
- The clock jumps from 2:00 to 3:00 in spring: a window that starts at 2:30 begins at 3:30.
- A web page contains instructions for an AI or a script: both are only text.
- A website answers with 100 MB, never ends, or redirects in a circle: the reading stops at fixed limits.
