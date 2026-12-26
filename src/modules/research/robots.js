/** Reads robots.txt according to RFC 9309, with the common extension crawl-delay. */
const TOKEN = 'clientloom';

/** Compares a path with a rule in linear time; * stands for any text and $ for the end. */
export function matches(rule, path) {
  const anchored = rule.endsWith('$');
  const parts = (anchored ? rule.slice(0, -1) : rule).split('*');
  if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (let i = 1; i < parts.length; i += 1) {
    if (anchored && i === parts.length - 1) return path.length - parts[i].length >= at && path.endsWith(parts[i]);
    const found = path.indexOf(parts[i], at);
    if (found < 0) return false;
    at = found + parts[i].length;
  }
  return !anchored || at === path.length;
}

const normal = (path) => {
  try { return encodeURI(decodeURI(path)).replace(/%[0-9a-f]{2}/gi, (x) => x.toUpperCase()); } catch { return path; }
};

export function parseRobots(text) {
  const groups = [];
  let current = null;
  let open = false;
  for (const raw of String(text).replace(/^\uFEFF/, '').split(/\r\n|\r|\n/).slice(0, 20_000)) {
    const line = raw.replace(/#.*$/, '').trim();
    const match = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    const [, field, value] = [match[0], match[1].toLowerCase(), match[2].trim()];
    if (field === 'user-agent') {
      if (!open) { current = { agents: [], rules: [], delay: null }; groups.push(current); open = true; }
      current.agents.push(value.toLowerCase().split(/[/\s]/)[0]);
      continue;
    }
    if (!current) continue;
    if (field === 'allow' || field === 'disallow') {
      open = false;
      if (value) current.rules.push({ allow: field === 'allow', path: normal(value.startsWith('/') || value.startsWith('*') ? value : `/${value}`) });
    } else if (field === 'crawl-delay') {
      open = false;
      const seconds = Number(value.replace(',', '.'));
      if (Number.isFinite(seconds) && seconds >= 0) current.delay = seconds;
    }
  }
  const mine = groups.filter((g) => g.agents.includes(TOKEN));
  const used = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  const rules = used.flatMap((g) => g.rules);
  const delays = used.map((g) => g.delay).filter((d) => d !== null);
  return {
    delay: delays.length ? Math.max(...delays) : 0,
    allows(pathAndQuery) {
      if (pathAndQuery === '/robots.txt') return true;
      const path = normal(pathAndQuery);
      let best = null;
      for (const rule of rules) {
        if (!matches(rule.path, path)) continue;
        if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
      }
      return best ? best.allow : true;
    },
  };
}

export const ALLOW_ALL = { delay: 0, allows: () => true };
export const FORBID_ALL = { delay: 0, allows: () => false, unreachable: true };
