import { Parser } from 'htmlparser2';

const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'br', 'button', 'caption', 'dd', 'details', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'nav', 'ol', 'option', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul']);
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'object', 'select', 'textarea', 'math']);
const PART = new Set(['a', 'b', 'strong', 'span', 'em', 'i', 'small', 'label']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const MAX_BLOCKS = 15_000;
const MAX_DEPTH = 2000;

const squeeze = (text) => text.replace(/[\s\u00A0\u200B\u00AD]+/g, ' ').trim();
const hidden = (a) => 'hidden' in a || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(a.style ?? '');

/**
 * Turns a page into a flat list of text blocks in reading order. Nothing of the page is run,
 * and no recursion is used, so deeply nested pages are harmless.
 */
export function readHtml(html, baseUrl) {
  const doc = { title: '', meta: {}, language: '', data: [], links: [], blocks: [] };
  let base = baseUrl;
  let text = '';
  let parts = [];
  let links = [];
  let blockTag = 'body';
  let skipDepth = 0;
  let navDepth = 0;
  let inTitle = false;
  let depth = 0;
  let ld = null;
  let link = null;

  const cut = () => { const piece = squeeze(text); if (piece) parts.push(piece); text = ''; };
  const flush = () => {
    cut();
    if ((parts.length || links.length) && doc.blocks.length < MAX_BLOCKS) doc.blocks.push({ tag: blockTag, text: squeeze(parts.join(' ')).slice(0, 5000), parts, links, nav: navDepth > 0 });
    parts = [];
    links = [];
  };
  const absolute = (href) => { try { return new URL(href, base).href; } catch { return ''; } };

  const parser = new Parser({
    onopentag(name, a) {
      depth += 1;
      if (skipDepth) { if (!VOID.has(name)) skipDepth += 1; return; }
      if (name === 'script' && /^application\/ld\+json/i.test(a.type ?? '')) { ld = ''; return; }
      if (SKIP.has(name) || (hidden(a) && !VOID.has(name))) { cut(); skipDepth = 1; return; }
      if (name === 'html') doc.language = String(a.lang ?? '').toLowerCase().slice(0, 10);
      if (name === 'base' && a.href) base = absolute(a.href) || base;
      if (name === 'title' && !doc.title) inTitle = true;
      if (name === 'meta') {
        const key = String(a.name ?? a.property ?? '').toLowerCase();
        if (key && a.content && Object.keys(doc.meta).length < 200) doc.meta[key] ??= squeeze(a.content).slice(0, 1000);
      }
      if (BLOCK.has(name)) { flush(); blockTag = name === 'br' ? blockTag : name; }
      if (name === 'nav') navDepth += 1;
      if (PART.has(name)) cut();
      if (name === 'a' && a.href) link = { href: String(a.href).trim().slice(0, 2000), text: '' };
      if (name === 'img' && a.alt && link) link.text += ` ${a.alt}`;
    },
    ontext(value) {
      if (ld !== null) { if (ld.length < 300_000) ld += value; return; }
      if (skipDepth) return;
      if (inTitle) { if (doc.title.length < 1000) doc.title += value; return; }
      if (text.length < 20_000) text += value;
      if (link) link.text += value;
    },
    onclosetag(name) {
      depth -= 1;
      if (ld !== null && name === 'script') {
        try { doc.data.push(JSON.parse(ld)); } catch { /* damaged data are ignored */ }
        ld = null;
        return;
      }
      if (skipDepth) { if (!VOID.has(name)) skipDepth -= 1; return; }
      if (name === 'title') inTitle = false;
      if (name === 'nav' && navDepth) { flush(); navDepth -= 1; }
      if (PART.has(name)) cut();
      if (name === 'a' && link) {
        const entry = { text: squeeze(link.text).slice(0, 200), href: link.href };
        if (!/^(mailto|tel):/i.test(link.href)) entry.href = absolute(link.href);
        if (entry.href && doc.links.length < 5000) { doc.links.push({ ...entry, nav: navDepth > 0 }); links.push(entry); }
        link = null;
      }
      if (BLOCK.has(name) && name !== 'br') { flush(); blockTag = 'div'; }
    },
  }, { decodeEntities: true, lowerCaseTags: true, lowerCaseAttributeNames: true });
  // The parser becomes slow with thousands of open elements, which only hostile pages have.
  for (let at = 0; at < html.length && depth < MAX_DEPTH; at += 32_768) parser.write(html.slice(at, at + 32_768));
  parser.end();
  flush();
  doc.title = squeeze(doc.title).slice(0, 300);
  doc.data = flattenData(doc.data);
  doc.text = doc.blocks.filter((b) => !b.nav && b.text).map((b) => b.text).join('\n').slice(0, 60_000);
  return doc;
}

/** Structured data may be lists, graphs or nested; the result is a flat list of objects. */
function flattenData(roots) {
  const result = [];
  const queue = [...roots];
  while (queue.length && result.length < 500) {
    const item = queue.shift();
    if (Array.isArray(item)) queue.push(...item.slice(0, 200));
    else if (item && typeof item === 'object') {
      result.push(item);
      for (const value of Object.values(item)) if (value && typeof value === 'object') queue.push(value);
    }
  }
  return result;
}
