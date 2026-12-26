# Clientloom

Self-hosted program for winning clients: research, contacts, campaigns, pipeline and posts in one place. It runs on your own PC, and nobody else can reach it.

The first page, Today, leads through the first steps; the page Help explains the way from a website to a customer.

## Start on Windows

1. Install Node.js 24 or newer from <https://nodejs.org/>.
2. Double-click `start.cmd`. The first start loads some packages from the internet. Then the browser opens.
3. `stop.cmd` ends the program.

On other systems: `npm ci --omit=dev`, then `npm start`; end with `npm run stop`.

## First steps

Create the administrator, then follow the steps on the page Today. They lead to your company profile, your ideal customer, the mail server and the first websites. With "Load sample data" you see a filled program without entering anything; sample data are marked, nothing is sent to them, and they can be removed.

Clientloom works only while it is running and the PC is awake.

## Sending mail

Any SMTP server works, for example the one of your mail provider, Mailgun, Amazon SES, Brevo or Postmark; the page Settings, Mail server offers their usual values. Replies go to your normal address. If you connect this mailbox (IMAP, reading only), Clientloom recognises replies, absence notes and failed deliveries; otherwise you record replies by hand.

A campaign cannot start before the address for unsubscribing is public, because every message contains it:

1. Clientloom offers the unsubscribe page on a second port, `127.0.0.1:4181`. This port has nothing except this page.
2. Make only this port reachable from the internet with https, through a reverse proxy or a tunnel. With Caddy, for example:
   ```
   mail.example.com {
     reverse_proxy 127.0.0.1:4181
   }
   ```
3. Enter `https://mail.example.com/` under Settings, Mail server. Send a test message to yourself and check that the page `https://mail.example.com/health` answers "ok" from another device.

Never make the first port (4180) public. Clicks on "unsubscribe" work only while the program and the proxy are running, so let them run as long as you send.

## Optional services

| Service | Purpose | What you need |
|---|---|---|
| Brave Search | finding company websites by words | a key; every search costs money there |
| Claude (Anthropic) | drafts and summaries, always as a proposal | a key; the model used requires that Anthropic keeps requests for 30 days |
| LinkedIn, Instagram | publishing approved posts | access tokens of your own developer app; without them posts are offered for copying |

## Settings for the start

| Variable | Meaning | Default |
|---|---|---|
| `PORT` | port of the interface on 127.0.0.1 | 4180 |
| `CLIENTLOOM_DATA` | folder for all data, created at the first start | `data` in the program folder |
| `CLIENTLOOM_PUBLIC_PORT` | port of the unsubscribe pages on 127.0.0.1 | `PORT` + 1 |
| `CLIENTLOOM_HOSTS` | additional host names, separated by commas, if a reverse proxy stands in front | none |
| `CLIENTLOOM_NO_SCHEDULER` | `1` switches the automatic jobs off | none |

Stored passwords and keys are encrypted. On Windows the key is protected for your Windows account (`secret.dpapi`), on other systems it is the file `secret.key` in the data folder. If the data are moved to another PC, everything stays usable except these passwords, which have to be entered again.

The data folder has the same rights as the folder around it. If other people use this PC with their own Windows accounts, put the program into a folder of your account, for example below `Documents`, or let `CLIENTLOOM_DATA` lead there; otherwise they could read the contacts and messages.

Browsers give the cookie of a program on 127.0.0.1 to every other program on the same PC, whatever its port. Therefore do not open other local web programs that you do not trust in the same browser while you are signed in. The first administrator can be created only at this PC, not through a proxy.

## Backup and restore

Every day the program puts a checked copy of its database into the folder `backups` of the data folder and keeps the last ten. An administrator can also create one at any time. Copy this folder to another disk regularly: a copy on the same disk does not help if the disk fails.

To restore a backup: end the program with `stop.cmd`, rename `clientloom.db` in the data folder (and delete `clientloom.db-wal` and `clientloom.db-shm` if they exist), copy the chosen file from `backups` to `clientloom.db`, and start again.

If personal data were deleted on request, older backups still contain them. Replace the backups afterwards (the page offers this) and delete your external copies.

## Forgotten password

An administrator can set a new password for every user. If no administrator can sign in: end the program with `stop.cmd`, open a command window in the program folder and run `node src/reset-password.js name@example.com`.

## Development

```
npm ci                      install including test tools
npm run build               checks all source files
npm test                    all tests
npm run test:unit           one group: also test:integration, test:performance, test:api, test:e2e
npm run migrate:check       creates a new database and checks it
```

There is no build step for the interface; `src/` and `public/` are used as they are. No test contacts a real service: websites, mail servers, networks, search and Claude are replaced by stand-ins on 127.0.0.1. The live services themselves were therefore never tested; use the buttons "Test connection" and a test message before the first campaign. The browser tests (`test:e2e`) use the installed Microsoft Edge and download nothing.

In the repository `.github/workflows/checks.yml` runs the same checks on Windows with every change.

The folders: `src/core` (time, text, money, keys), `src/db`, `src/modules` (one file for each subject), `src/web` (server and interfaces), `public` (pages), `test`.

## Licence

No licence has been chosen yet, so all rights are reserved.
