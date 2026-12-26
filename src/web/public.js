import crypto from 'node:crypto';
import http from 'node:http';
import { sha256 } from '../core/text.js';
import { readBody } from './server.js';

const CSP = "default-src 'none'; style-src 'sha256-STYLE'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";
const STYLE = 'body{margin:0;padding:12vh 20px;background:#f4f1ea;color:#1c1f24;font:18px/1.55 "Segoe UI",system-ui,sans-serif}main{max-width:32em;margin:auto}h1{font-size:1.5em;line-height:1.25}button{min-height:48px;padding:10px 24px;border:0;border-radius:3px;background:#22303f;color:#fff;font:600 18px "Segoe UI",system-ui,sans-serif;cursor:pointer}button:focus-visible{outline:3px solid #b5541c;outline-offset:3px}@media (prefers-color-scheme:dark){body{background:#171b20;color:#ece8df}button{background:#ece8df;color:#171b20}}';
const WORDS = {
  en: { title: 'Unsubscribe', ask: 'Do you want to receive no more messages from us?', button: 'Yes, unsubscribe', done: 'You are unsubscribed', thanks: 'We will not write to this address again. You can close this page.', unknown: 'This link is not valid', help: 'Please open the link from the message completely, or answer the message with the word "unsubscribe".' },
  de: { title: 'Abmelden', ask: 'Möchten Sie keine Nachrichten mehr von uns erhalten?', button: 'Ja, abmelden', done: 'Sie sind abgemeldet', thanks: 'Wir schreiben nicht mehr an diese Adresse. Sie können diese Seite schließen.', unknown: 'Dieser Link ist nicht gültig', help: 'Bitte öffnen Sie den Link aus der Nachricht vollständig oder antworten Sie mit dem Wort „Abmelden“.' },
};

/** The only part that strangers can reach: showing the page changes nothing, POST unsubscribes. */
export function createPublicServer({ db, settings, suppression, log }) {
  const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex', 'Content-Security-Policy': CSP.replace('STYLE', crypto.createHash('sha256').update(STYLE).digest('base64')) };
  const page = (language, title, content) => `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${STYLE}</style></head><body><main><h1>${title}</h1>${content}</main></body></html>`;

  async function handle(req) {
    const path = req.url.split('?')[0];
    if (path === '/health') return [200, 'ok'];
    const language = settings.get('mail').footer_language === 'de' ? 'de' : 'en';
    const words = WORDS[language];
    const token = /(?:^|\/)u\/([A-Za-z0-9_-]{43})$/.exec(path)?.[1];
    const row = token && db.get('SELECT email_hash FROM unsubscribe_tokens WHERE token_hash = ?', sha256(token));
    if (!row) return [404, page(language, words.unknown, `<p>${words.help}</p>`)];
    if (req.method === 'GET' || req.method === 'HEAD') return [200, page(language, words.title, `<p>${words.ask}</p><form method="post"><button>${words.button}</button></form>`)];
    if (req.method !== 'POST') return [405, page(language, words.unknown, '')];
    await readBody(req, 16 * 1024);
    suppression.addByHash(row.email_hash, 'unsubscribed');
    return [200, page(language, words.done, `<p>${words.thanks}</p>`)];
  }

  const server = http.createServer(async (req, res) => {
    let status = 500;
    let body = '';
    try {
      [status, body] = await handle(req);
    } catch (error) {
      if (error.status) ({ status } = error);
      else log.error('The unsubscribe page failed', { error });
    }
    if (res.destroyed) return;
    if (!req.complete) res.setHeader('Connection', 'close');
    res.writeHead(status, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  });
  server.requestTimeout = 20_000;
  server.headersTimeout = 10_000;
  server.maxConnections = 200;
  return server;
}
