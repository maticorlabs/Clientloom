import { nameKey } from '../../core/text.js';
import { isRole } from '../roles.js';

const TITLES = /^(?:(?:dr|prof|dipl|ing|med|dent|rer|nat|phil|jur|mag|mr|mrs|ms|miss|sir|herrn?|frau|ph\.?d|b\.?sc|m\.?sc|m\.?a|b\.?a|mba|ll\.?m|h\.?c|univ|pd|m)\.?(?:-ing\.?|-kff\.?|-kfm\.?)?\s+)+/iu;
const SUFFIX = /\s*,?\s*(?:ph\.?\s?d\.?|mba|m\.?sc\.?|b\.?sc\.?|m\.?a\.?|b\.?a\.?|ll\.?m\.?|cpa|jr\.?|sr\.?|dds|dmd|md|esq\.?)$/iu;
const PARTICLES = new Set(['von', 'van', 'de', 'der', 'den', 'da', 'di', 'la', 'le', 'el', 'bin', 'al', 'zu', 'zum', 'zur', 'dos', 'du', 'ten', 'ter', 'und', 'del', 'della', 'af', 'av', 'y', 'e', 'st']);
const NOT_NAMES = new Set(`a about academy address after agency all allgemeine an and angebot ansprechpartner arbeiten at automation awards back become blog book business by call care career careers case cases center centre city clients cloud code community company concept contact contacts consulting cookie cookies copyright customer customers data datenschutz design development dental die digital discover download downloads e-mail email engineering english events experience expert experts facts faq features finance find first follow for free from get germany group health hello help home hours how impressum imprint industries industry information insights international jobs join kontakt latest learn leadership legal leistungen let location locations main make management marketing media meet mission more münchen new news newsletter next notice office online open opening our over partner partners people phone planning policy portfolio postal practice press pricing privacy process product products project projects quality questions read references research resources review reviews rights sales schedule school science search send service services shop show site social software solution solutions start stories story strategy street studio success support sustainability team teams technology telefon telephone terms testimonials the this time today together tools training treatment trust unser unsere über us values vision visit vorstand we web website welcome what who why willkommen with work working world you your`.split(' '));

/** Takes titles away and divides a name, or returns null if the text is not the name of a person. */
export function personName(value) {
  let text = String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').replace(/[,;:]+$/, '').trim();
  if (text.length < 4 || text.length > 70 || /[\d@/|•©®™()!?"“”„]/.test(text)) return null;
  text = text.replace(TITLES, '').replace(SUFFIX, '').replace(SUFFIX, '').trim();
  if (text.includes(',')) return null;
  let words = text.split(' ');
  if (words.length < 2 || words.length > 5) return null;
  // Names in capitals are written normally.
  if (words.every((w) => w === w.toUpperCase()) && words.every((w) => w.replace(/\P{L}/gu, '').length > 1)) words = words.map((w) => w.toLowerCase().replace(/(^|[-'’])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()));
  let proper = 0;
  for (const [i, word] of words.entries()) {
    const low = word.toLowerCase().replace(/\.$/, '');
    if (i > 0 && i < words.length - 1 && PARTICLES.has(low)) continue;
    if (NOT_NAMES.has(low)) return null;
    if (!/^\p{Lu}[\p{L}'’-]*\.?$/u.test(word)) return null;
    // A short form such as "J." is allowed, but not as the last word.
    if (word.endsWith('.') && (word.length > 3 || i === words.length - 1)) return null;
    if (word.replace(/\P{L}/gu, '').length > 1) proper += 1;
  }
  if (proper < (words.length > 2 || /^\p{Lu}\.$/u.test(words[0]) ? 1 : 2) || isRole(text)) return null;
  let split = words.length - 1;
  while (split > 1 && PARTICLES.has(words[split - 1].toLowerCase())) split -= 1;
  return { first_name: words.slice(0, split).join(' '), last_name: words.slice(split).join(' ') };
}

const trimRole = (text) => text.replace(/^[\s,;:–—|·•-]+|[\s,;:–—|·•-]+$/g, '').replace(/\s+/g, ' ');

/** "Anna Weber, CEO", "Anna Weber – CEO" and "Managing Director: Anna Weber, Tom Kurz". */
function fromOneText(text) {
  if (text.length > 200) return [];
  const colon = /^([^:]{3,90}):\s*(.+)$/.exec(text);
  if (colon) {
    const role = trimRole(colon[1].replace(/^(vertreten durch( den| die)?|represented by( the)?|vertretungsberechtigte[r]?)\s*/i, '')) || 'Managing Director';
    if (isRole(role)) {
      const names = colon[2].split(/\s*(?:,|;|&|\bund\b|\band\b)\s*/).map(personName);
      return names.filter(Boolean).slice(0, 6).map((name) => ({ ...name, role }));
    }
  }
  const pair = /^(.{4,70}?)\s*(?:,|\||\s[–—-]|\s·)\s+(.{2,90})$/u.exec(text) ?? /^(.{4,70}?)\s*\(([^)]{2,90})\)$/u.exec(text);
  if (pair) {
    const name = personName(pair[1]);
    if (name && isRole(trimRole(pair[2]))) return [{ ...name, role: trimRole(pair[2]) }];
    const reverse = personName(pair[2]);
    if (reverse && isRole(trimRole(pair[1]))) return [{ ...reverse, role: trimRole(pair[1]) }];
  }
  return [];
}

const mailOf = (links) => links.map((l) => /^mailto:([^?]+)/i.exec(l.href)?.[1]).find(Boolean);
const phoneOf = (links) => links.map((l) => /^tel:([^;?]+)/i.exec(l.href)?.[1]).find(Boolean);
const decoded = (text) => { try { return decodeURIComponent(text); } catch { return text; } };

/** Finds people with their role in the text blocks of a page. A name without a role is not used. */
export function findPeople(doc) {
  const found = [];
  const blocks = doc.blocks.filter((b) => !b.nav);
  for (let i = 0; i < blocks.length && found.length < 60; i += 1) {
    const { text, parts, links } = blocks[i];
    let people = fromOneText(text);
    let end = i;
    if (!people.length && parts.length >= 2) {
      const name = personName(parts[0]);
      if (name && isRole(trimRole(parts[1]))) people = [{ ...name, role: trimRole(parts[1]) }];
    }
    if (!people.length) {
      const name = personName(text);
      if (name) {
        for (let j = i + 1; j <= i + 2 && j < blocks.length; j += 1) {
          const candidate = trimRole(blocks[j].text);
          if (personName(candidate)) break;
          if (isRole(candidate)) { people = [{ ...name, role: candidate }]; end = j; break; }
        }
      }
    }
    if (!people.length) continue;
    if (people.length === 1) {
      // Address and number only from the same card, that is before the next name begins.
      const card = [...links];
      for (let j = i + 1; j <= end + 4 && j < blocks.length; j += 1) {
        if (j > end && (personName(blocks[j].text) || fromOneText(blocks[j].text).length || /^h[1-6]$/.test(blocks[j].tag))) break;
        card.push(...blocks[j].links);
        const written = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(blocks[j].text)?.[0];
        if (written) card.push({ href: `mailto:${written}` });
      }
      const email = mailOf(card);
      if (email) people[0].email = decoded(email).trim().toLowerCase();
      const phone = phoneOf(card);
      if (phone) people[0].phone = decoded(phone).trim().slice(0, 60);
    }
    found.push(...people);
    i = end;
  }
  const unique = new Map();
  for (const person of found) {
    const key = nameKey(`${person.first_name} ${person.last_name}`);
    const known = unique.get(key);
    if (!known) unique.set(key, person);
    else { known.email ??= person.email; known.phone ??= person.phone; }
  }
  return [...unique.values()];
}

const plain = (text) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss').replace(/[^a-z]/g, '');
const german = (text) => plain(text.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue'));

/** True if a published address clearly belongs to the name, for example a.weber@ for Anna Weber. */
export function addressFits(email, { first_name: first, last_name: last }) {
  const local = email.split('@')[0].toLowerCase().replace(/[^a-z]/g, '');
  return [plain, german].some((form) => {
    const f = form(first.split(' ')[0]);
    const l = form(last);
    if (!f || l.length < 2) return false;
    return [f + l, l + f, f[0] + l, l + f[0]].includes(local) || (l.length >= 4 && local === l);
  });
}
