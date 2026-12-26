import http from 'node:http';

/** A server on 127.0.0.1 that records requests. handler(entry, res) answers. */
export async function standIn(t, handler) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const parts = [];
    for await (const p of req) parts.push(p);
    const body = Buffer.concat(parts).toString('utf8');
    const url = new URL(req.url, 'http://stand-in');
    const entry = { method: req.method, host: (req.headers.host ?? '').replace(/:\d+$/, ''), path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body, json: null };
    try { entry.json = JSON.parse(body); } catch { /* no JSON */ }
    requests.push(entry);
    try { await handler(entry, res, req); } catch (error) { res.writeHead(500).end(String(error)); }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { port, url: `http://127.0.0.1:${port}`, requests, server };
}

export const json = (res, status, data, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(data === undefined ? '' : JSON.stringify(data)); };

/**
 * Websites of invented companies. sites: {host: {path: html | (entry, res) => void}}.
 * Returns the map of names for createApp and the list of requests.
 */
export async function websites(t, sites) {
  const server = await standIn(t, (entry, res) => {
    const page = sites[entry.host]?.[entry.path];
    if (typeof page === 'function') return page(entry, res);
    if (page === undefined) return res.writeHead(404, { 'Content-Type': 'text/html' }).end('<h1>Not found</h1>');
    res.writeHead(200, { 'Content-Type': entry.path === '/robots.txt' ? 'text/plain' : 'text/html; charset=utf-8' });
    return res.end(page);
  });
  return { ...server, testHosts: new Map(Object.keys(sites).map((host) => [host, server.port])), paths: (host) => server.requests.filter((r) => r.host === host).map((r) => r.path) };
}

export const WEBER = {
  '/robots.txt': 'User-agent: *\nDisallow: /intern\nCrawl-delay: 1\n',
  '/': `<!doctype html><html lang="de"><head><title>Praxis Dr. Weber | Zahnarzt in Köln</title><meta name="description" content="Ihre Zahnarztpraxis in Köln für Implantologie und Prophylaxe">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Dentist","name":"Zahnarztpraxis Dr. Weber","address":{"@type":"PostalAddress","streetAddress":"Domstraße 5","postalCode":"50667","addressLocality":"Köln","addressCountry":"DE"}}</script></head>
    <body><nav><a href="/team">Unser Team</a><a href="/leistungen">Leistungen</a><a href="/kontakt">Kontakt</a><a href="/karriere">Karriere</a><a href="/intern/team">Intern</a><a href="https://www.linkedin.com/company/weber">LinkedIn</a><a href="/flyer.pdf">About us</a></nav>
    <h1>Willkommen</h1><p>Wir sind Ihre Zahnarztpraxis.</p></body></html>`,
  '/team': `<h1>Unser Team</h1><div class="card"><h3>Dr. Anna Weber</h3><p>Inhaberin, Zahnärztin</p><a href="mailto:a.weber@weber.example">E-Mail</a></div>
    <div class="card"><h3>Tom Kurz</h3><p>Praxismanager</p></div><div class="card"><h3>Eva Lang</h3><p>Auszubildende</p></div>`,
  '/leistungen': '<h1>Leistungen</h1><h2>Implantologie</h2><p>x</p><h2>Prophylaxe</h2><h2>Zahnersatz</h2><h2>Kontakt</h2>',
  '/kontakt': '<h1>Kontakt</h1><p>Telefon: +49 221 1234567</p><p>info@weber.example oder kurz@weber.example</p><p>Webdesign: hallo@agentur.example</p>',
  '/karriere': '<h1>Karriere</h1><p>Wir suchen Verstärkung für unser Team.</p><h2>Zahnmedizinische Fachangestellte (m/w/d)</h2><p>Text</p>',
};
