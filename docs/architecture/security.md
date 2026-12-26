# Threat model and coding standards

## What is protected

Contact data, access to the mail account, tokens of LinkedIn and Instagram, the AI key, and the good name of the sender: nobody may receive unwanted, wrong or repeated messages.

## Who could attack

| Attacker | Way | Protection |
|---|---|---|
| Researched website | redirect or name that leads to an internal address, name that changes between check and connection | the address is checked at the moment of connecting; every redirect is checked again; ports 80 and 443 only |
| Researched website | huge, endless, circular or nested answers | limits for size, time, redirects, depth; streaming reader |
| Researched website or mail | script, formula, instructions for an AI | text is only inserted as text; CSV cells are neutralised; model gets delimited data, no tools, results are drafts |
| Other website in the same browser | forged requests, framing, name rebinding | SameSite=Strict cookie, token header, Origin and Host check, `frame-ancestors 'none'` |
| Sales user | administrator functions | role is checked on the server for each route |
| Stranger on the internet | unsubscribe listener | separate listener with two paths, random tokens of 256 bits, stored as hashes, no redirects, equal answer for unknown tokens |
| Sender of a mail | false reply that stops a sequence or suppresses somebody | reference to a real Message-ID or address of the contact needed; effect is limited to stopping, never sending |
| Thief of the database file | reading keys and passwords | scrypt; AES-256-GCM with a key protected by DPAPI or in a separate file |
| Person at the PC | first set-up by a stranger | only from this computer and only while no user exists |

Not covered: malicious software under the same Windows account, and an administrator who misuses the rights. The audit log makes the latter visible.

## Failures without attacker

Crash during sending, second start, change of the clock, sleep of the PC, slow or failing services. Rule: store the intention first, then act, then store the result; if the result is unknown, do not repeat.

## Coding standards

1. SQL only with parameters; names of columns for sorting only from fixed lists.
2. Every route declares its role; without declaration the router refuses to start.
3. Validate input at the edge with the common functions; refuse unknown fields; limit every text length.
4. No `innerHTML`, no inline scripts or styles with foreign content; links from foreign data only with `http` or `https` and `rel="noopener noreferrer"`.
5. Fetch foreign addresses only through `research/fetch.js`. Fixed services have fixed base addresses, which only a test may replace through `createApp`.
6. Never log or return secrets, message texts or complete addresses. The log masks known patterns in addition.
7. Mail headers only through nodemailer objects after removing control characters; one recipient for each message.
8. `suppression.check` immediately before each transfer, in the same step that stores `sending`.
9. Time only through the injected clock; days and windows only through `core/timezone.js`.
10. Errors for users say what helps and contain no stack.
11. Each correction of a defect gets a test that failed before.
12. No test uses the internet; all stand-ins listen on 127.0.0.1.
