import net from 'node:net';

/**
 * A small IMAP server on 127.0.0.1 with one folder. It knows only reading commands and records
 * every line, so tests can prove that nothing in the mailbox is changed.
 */
export async function imapServer(t, { user = 'olivia', pass = 'right', folder = 'INBOX' } = {}) {
  const state = { mails: [], uidValidity: 7, uidNext: 1, lines: [] };
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    let buffer = '';
    let selected = false;
    const send = (text) => socket.write(text, 'latin1');
    send('* OK stand-in ready\r\n');
    const unquote = (text) => text.replace(/^"|"$/g, '').replace(/\\(.)/g, '$1');
    const inSet = (set, uid) => set.split(',').some((part) => {
      const [a, b] = part.split(':');
      const max = Math.max(0, ...state.mails.map((m) => m.uid));
      const from = a === '*' ? max : Number(a);
      const to = b === undefined ? from : b === '*' ? max : Number(b);
      return uid >= Math.min(from, to) && uid <= Math.max(from, to);
    });
    function answer(line) {
      state.lines.push(line);
      const [, tag, command, rest = ''] = /^(\S+) (UID \w+|\w+) ?(.*)$/i.exec(line) ?? [null, '*', 'BAD'];
      const ok = (text = 'done') => send(`${tag} OK ${text}\r\n`);
      switch (command.toUpperCase()) {
        case 'CAPABILITY': send('* CAPABILITY IMAP4rev1\r\n'); return ok();
        case 'LOGIN': {
          const [u, p] = rest.match(/"(?:[^"\\]|\\.)*"|\S+/g).map(unquote);
          return u === user && p === pass ? ok() : send(`${tag} NO [AUTHENTICATIONFAILED] wrong\r\n`);
        }
        case 'LIST': case 'LSUB': send(`* ${command.toUpperCase()} (\\HasNoChildren) "/" "${folder}"\r\n`); return ok();
        case 'NOOP': case 'NAMESPACE': return ok();
        case 'EXAMINE':
          if (unquote(rest) !== folder) return send(`${tag} NO [NONEXISTENT] unknown mailbox\r\n`);
          selected = true;
          send(`* FLAGS (\\Seen)\r\n* ${state.mails.length} EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY ${state.uidValidity}] x\r\n* OK [UIDNEXT ${state.uidNext}] x\r\n`);
          return ok('[READ-ONLY] opened');
        case 'UID SEARCH': {
          if (!selected) return send(`${tag} BAD no mailbox\r\n`);
          const since = /SINCE "?(\d{1,2}-\w{3}-\d{4})"?/i.exec(rest)?.[1];
          const set = /UID ([\d:*,]+)/i.exec(rest)?.[1];
          const hits = state.mails.filter((m) => (!since || m.at >= Date.parse(`${since} 00:00:00 UTC`)) && (!set || inSet(set, m.uid)));
          send(`* SEARCH${hits.map((m) => ` ${m.uid}`).join('')}\r\n`);
          return ok();
        }
        case 'UID FETCH': {
          const [, set, items] = /^(\S+) \(?(.*?)\)?$/.exec(rest);
          state.mails.forEach((m, i) => {
            if (!inSet(set, m.uid)) return;
            const parts = [`UID ${m.uid}`];
            if (/RFC822\.SIZE/i.test(items)) parts.push(`RFC822.SIZE ${m.raw.length}`);
            for (const s of items.matchAll(/BODY\.PEEK\[([^\]]*)\](?:<(\d+)\.(\d+)>)?/gi)) {
              const head = m.raw.slice(0, m.raw.indexOf('\r\n\r\n') + 4);
              const names = /HEADER\.FIELDS \(([^)]*)\)/i.exec(s[1])?.[1].toLowerCase().split(/\s+/).map(unquote);
              const data = names ? `${head.trimEnd().split(/\r\n(?![ \t])/).filter((l) => names.includes(l.split(':')[0].toLowerCase())).join('\r\n')}\r\n\r\n` : m.raw.slice(0, s[3] ? Number(s[3]) : undefined);
              parts.push(`BODY[${s[1]}]${s[2] ? `<${s[2]}>` : ''} {${data.length}}\r\n${data}`);
            }
            send(`* ${i + 1} FETCH (${parts.join(' ')})\r\n`);
          });
          return ok();
        }
        case 'LOGOUT': send('* BYE\r\n'); ok(); return socket.end();
        case 'CLOSE': case 'UNSELECT': selected = false; return ok();
        default: return send(`${tag} BAD not allowed: ${command}\r\n`);
      }
    }
    socket.on('data', (data) => {
      buffer += data.toString('latin1');
      for (let end = buffer.indexOf('\r\n'); end >= 0; end = buffer.indexOf('\r\n')) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        answer(line);
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { for (const s of sockets) s.destroy(); server.close(); });
  return {
    port: server.address().port, state,
    /** Puts a mail into the folder. headers: object, body: text. */
    deliver(headers, body, at) {
      const raw = Buffer.from(`${Object.entries({ Date: new Date(at).toUTCString().replace('GMT', '+0000'), 'Message-ID': `<m${state.uidNext}@mail.example>`, ...headers }).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n${body.replace(/\r?\n/g, '\r\n')}`, 'utf8').toString('latin1');
      state.mails.push({ uid: state.uidNext, raw, at });
      state.uidNext += 1;
    },
  };
}
