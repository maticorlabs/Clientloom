const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const languages = ['en', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'pl'];
const ALIASES = { usa: 'US', 'u.s.a.': 'US', 'u.s.': 'US', america: 'US', 'united states of america': 'US', uk: 'GB', 'u.k.': 'GB', 'great britain': 'GB', england: 'GB', scotland: 'GB', wales: 'GB', holland: 'NL', czechia: 'CZ', uae: 'AE', brd: 'DE' };
const english = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
// Withdrawn codes such as DD or SU are replaced by their successor in the canonical form.
const inUse = (code) => !['ZZ', 'XA', 'XB'].includes(code) && Intl.getCanonicalLocales(`und-${code}`)[0] === `und-${code}`;
let table;

function names() {
  if (table) return table;
  table = new Map(Object.entries(ALIASES));
  for (const language of languages) {
    const display = new Intl.DisplayNames([language], { type: 'region', fallback: 'none' });
    for (const a of letters) {
      for (const b of letters) {
        const code = a + b;
        if (['UK', 'EU', 'UN', 'EZ'].includes(code) || !inUse(code)) continue;
        const name = display.of(code);
        if (name && !table.has(name.toLowerCase())) table.set(name.toLowerCase(), code);
      }
    }
  }
  return table;
}

export const countryName = (code) => (/^[A-Z]{2}$/.test(code) && english.of(code)) || code;

/** Finds the code with two letters for a name in several languages; '' if unknown. */
export function countryCode(text) {
  const value = String(text ?? '').trim();
  if (/^[a-z]{2}$/i.test(value)) {
    const code = value.toUpperCase();
    if (code === 'UK') return 'GB';
    return english.of(code) && inUse(code) ? code : '';
  }
  return names().get(value.toLowerCase()) ?? '';
}
