import { countryCode } from '../../core/countries.js';
import { cleanText, normaliseEmail, readableDomain, shorten } from '../../core/text.js';
import { isRole } from '../roles.js';
import { addressFits, findPeople } from './people.js';

const KINDS = [
  ['team', /\b(team|our-people|people|staff|leadership|management|ansprechpartner|mitarbeiter|ueber-uns\/team|geschaeftsfuehrung|board|equipe|équipe|equipo)\b/i],
  ['contact', /\b(contacts?|contact-us|kontakt|impressum|imprint|legal-notice|contacto|contatti|mentions-legales)\b/i],
  ['about', /\b(about|about-us|company|ueber-uns|über-uns|uber-uns|unternehmen|who-we-are|our-story|a-propos|qui-sommes-nous|wir-ueber-uns|praxis|profil)\b/i],
  ['services', /\b(services?|solutions?|leistungen|angebot|what-we-do|products?|produkte|dienstleistungen|treatments?|behandlungen|prestations|servicios|servizi)\b/i],
  ['careers', /\b(careers?|jobs?|karriere|stellen|stellenangebote|vacancies|join-us|work-with-us|recrutement|empleo)\b/i],
];
const ORDER = { team: 2, about: 1, contact: 2, services: 1, careers: 1 };

/** Chooses the few pages of the same website that are worth reading. */
export function choosePages(doc, siteHost, limit, already = new Set()) {
  const bare = (host) => host.replace(/^www\./, '');
  const chosen = [];
  const used = { ...Object.fromEntries(Object.keys(ORDER).map((k) => [k, 0])) };
  const candidates = [];
  for (const link of doc.links) {
    let url;
    try { url = new URL(link.href); } catch { continue; }
    if (!/^https?:$/.test(url.protocol) || bare(url.hostname) !== bare(siteHost) || /\.(pdf|jpe?g|png|gif|svg|webp|zip|docx?|xlsx?|mp4|ics|vcf)$/i.test(url.pathname)) continue;
    url.hash = '';
    if (already.has(url.href)) continue;
    let path = url.pathname;
    try { path = decodeURIComponent(path); } catch { /* used as it is */ }
    const byPath = KINDS.findIndex(([, p]) => p.test(path.replace(/[_/.]+/g, ' ').replace(/([a-z])-(?=[a-z])/gi, '$1-')));
    const byText = KINDS.findIndex(([, p]) => link.text.length <= 40 && p.test(link.text));
    const index = byPath >= 0 ? byPath : byText;
    if (index >= 0) candidates.push({ url: url.href, kind: KINDS[index][0], depth: path.split('/').filter(Boolean).length + (byPath < 0 ? 1 : 0) + (url.search ? 2 : 0) });
  }
  candidates.sort((a, b) => a.depth - b.depth);
  for (const kind of ['team', 'contact', 'about', 'services', 'careers']) {
    for (const c of candidates) {
      if (c.kind !== kind || used[kind] >= ORDER[kind] || chosen.some((x) => x.url === c.url)) continue;
      used[kind] += 1;
      chosen.push(c);
    }
  }
  // First one page of each kind, then the second ones.
  const first = chosen.filter((c, i) => chosen.findIndex((x) => x.kind === c.kind) === i);
  return [...first, ...chosen.filter((c) => !first.includes(c))].slice(0, limit).map(({ url, kind }) => ({ url, kind }));
}

const INDUSTRIES = {
  'Dental practice': ['dentist', 'dental', 'zahnarzt', 'zahnarztpraxis', 'orthodont', 'implantology', 'prophylaxe'],
  'Medical practice': ['clinic', 'physician', 'arztpraxis', 'medical practice', 'patients', 'patienten', 'therapy', 'physiotherapie', 'physiotherapy'],
  'Law firm': ['law firm', 'lawyers', 'attorneys', 'solicitors', 'rechtsanwalt', 'rechtsanwälte', 'kanzlei', 'legal advice', 'litigation'],
  'Tax and accounting': ['accounting', 'bookkeeping', 'tax advice', 'steuerberater', 'steuerberatung', 'audit', 'payroll'],
  'Software and IT': ['software', 'saas', 'cloud', 'web development', 'app development', 'it services', 'it-dienstleister', 'cybersecurity', 'softwareentwicklung', 'managed services'],
  'Marketing and design': ['marketing agency', 'branding', 'advertising', 'web design', 'webdesign', 'seo', 'werbeagentur', 'campaigns', 'social media'],
  'Management consulting': ['consulting', 'consultancy', 'management consultants', 'unternehmensberatung', 'strategy consulting'],
  Construction: ['construction', 'builders', 'bauunternehmen', 'roofing', 'renovation', 'hochbau', 'tiefbau', 'contractor', 'dachdecker'],
  'Electrical and building services': ['electrician', 'elektroinstallation', 'plumbing', 'heating', 'heizung', 'sanitär', 'hvac', 'air conditioning'],
  Manufacturing: ['manufacturing', 'manufacturer', 'machining', 'production plant', 'hersteller', 'fertigung', 'maschinenbau', 'mechanical engineering', 'factory'],
  'Logistics and transport': ['logistics', 'freight', 'shipping', 'spedition', 'transport', 'warehousing', 'logistik', 'courier'],
  'Restaurant and catering': ['restaurant', 'catering', 'menu', 'speisekarte', 'bistro', 'café', 'cuisine'],
  'Hotel and tourism': ['hotel', 'guesthouse', 'pension', 'travel agency', 'reisebüro', 'tourism', 'holiday apartments', 'ferienwohnung'],
  Retail: ['online shop', 'retail', 'store', 'boutique', 'einzelhandel', 'our shop'],
  'Real estate': ['real estate', 'property management', 'immobilien', 'hausverwaltung', 'estate agent', 'realtor'],
  'Education and training': ['school', 'training courses', 'academy', 'seminars', 'schulung', 'weiterbildung', 'university', 'tutoring'],
  'Insurance and finance': ['insurance', 'versicherung', 'financial advice', 'finanzberatung', 'mortgage', 'asset management', 'wealth management'],
  'Automotive trade': ['car dealer', 'autohaus', 'car repair', 'garage', 'kfz-werkstatt', 'autowerkstatt', 'vehicles'],
  'Fitness and wellness': ['fitness', 'gym', 'yoga', 'spa', 'wellness', 'massage', 'personal training'],
  'Food production': ['bakery', 'bäckerei', 'butcher', 'metzgerei', 'brewery', 'brauerei', 'winery', 'weingut'],
  'Non-profit organisation': ['non-profit', 'nonprofit', 'charity', 'donate', 'gemeinnützig', 'verein', 'foundation'],
};
const WORDS = Object.entries(INDUSTRIES).map(([name, words]) => [name, words.map((w) => new RegExp(`(?<![\\p{L}])${w.replaceAll('.', '\\.')}`, 'gu'))]);
const DATA_TYPES = { Dentist: 'Dental practice', MedicalClinic: 'Medical practice', Physician: 'Medical practice', LegalService: 'Law firm', Attorney: 'Law firm', AccountingService: 'Tax and accounting', Restaurant: 'Restaurant and catering', CafeOrCoffeeShop: 'Restaurant and catering', Hotel: 'Hotel and tourism', LodgingBusiness: 'Hotel and tourism', RealEstateAgent: 'Real estate', Electrician: 'Electrical and building services', Plumber: 'Electrical and building services', HVACBusiness: 'Electrical and building services', GeneralContractor: 'Construction', RoofingContractor: 'Construction', AutoDealer: 'Automotive trade', AutoRepair: 'Automotive trade', Bakery: 'Food production', InsuranceAgency: 'Insurance and finance', Store: 'Retail', EducationalOrganization: 'Education and training', School: 'Education and training', NGO: 'Non-profit organisation', HealthClub: 'Fitness and wellness', TravelAgency: 'Hotel and tourism', SoftwareApplication: 'Software and IT' };
const ORG = /(Organization|Corporation|Business|LocalBusiness|Company|NGO)$/;
const COUNTRY_ENDINGS = { de: 'DE', at: 'AT', ch: 'CH', fr: 'FR', it: 'IT', es: 'ES', nl: 'NL', be: 'BE', pl: 'PL', cz: 'CZ', dk: 'DK', se: 'SE', no: 'NO', fi: 'FI', uk: 'GB', ie: 'IE', pt: 'PT', in: 'IN', au: 'AU', nz: 'NZ', ca: 'CA', za: 'ZA', jp: 'JP', sg: 'SG', us: 'US', hu: 'HU', gr: 'GR', ro: 'RO' };
const PLACEHOLDER = /^(name|your|you|email|mail|user|username|john\.?doe|jane\.?doe|max\.?mustermann|mustermann|test|someone|abc|xyz)@|@(email|domain|yourdomain|yourcompany|company|sentry|sentry\.io|wixpress|example)\.(com|net|org|de)$|\.(png|jpe?g|gif|svg|webp|css|js|avif)$|noreply|no-reply|donotreply/i;
const FREE_MAIL = /^(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|gmx|web|t-online|posteo|freenet|aol)\.[a-z.]+$/;
// Many companies have their website below the domain of such a provider.
const PROVIDERS = /^(jimdo(site|free)?|wix(site)?|wordpress|blogspot|weebly|squarespace|myshopify|strikingly|godaddysites|webnode|webador|hpage|ueniweb|github|netlify|webflow|framer|carrd|notion|business|beepworld|homepage)\.[a-z.]+$/;
const NEEDS = /\b(we are hiring|we're hiring|now hiring|join our team|wir stellen ein|wir suchen|we are looking for|we're looking for|we are expanding|we are growing|wir wachsen|new (?:location|branch|office|site) (?:opens|opening|in)|opening (?:a|our) new|neuer standort|neueröffnung|request for proposals?|call for tenders?|tender|ausschreibung|we are relocating|umzug in|looking for (?:partners|suppliers|a partner|an agency)|partner gesucht|digitali[sz]ation project)\b/i;
const GENERIC = /^(our |unsere? )?(services?|solutions?|leistungen|products?|what we do|contact( us)?|kontakt|about( us)?|home|learn more|read more|mehr( erfahren)?|overview|faq|get in touch|testimonials?|why us|why choose us.*|our (team|process|clients|approach|story)|opening hours|öffnungszeiten|follow us|newsletter|menu|search|book (now|online|an appointment)|request .*|cookie.*|privacy.*|datenschutz.*|impressum|imprint|legal.*|sitemap|copyright.*)$/i;

const first = (value) => (Array.isArray(value) ? value[0] : value);
const string = (value) => (typeof value === 'string' || typeof value === 'number' ? cleanText(value) : '');
const typesOf = (item) => [].concat(item['@type'] ?? []).map((t) => String(t).replace(/^https?:\/\/schema\.org\//, ''));

function companyName(pages, domain) {
  for (const { doc, url } of pages) {
    const item = doc.data.find((d) => typesOf(d).some((t) => ORG.test(t) || t in DATA_TYPES) && string(d.name));
    if (item) return { value: shorten(string(item.legalName) || string(item.name), 200), url, confidence: 'high' };
  }
  const [{ doc, url }] = pages;
  if (doc.meta['og:site_name']) return { value: shorten(cleanText(doc.meta['og:site_name']), 200), url, confidence: 'medium' };
  const core = domain.split('.')[0].replace(/[^\p{L}\p{N}]/gu, '');
  const pieces = doc.title.split(/\s+[|–—·:»-]\s+|\s*\|\s*/).map((p) => p.trim()).filter((p) => p.length > 1 && !GENERIC.test(p));
  const key = (p) => p.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');
  const fitting = pieces.find((p) => key(p).includes(core) || (key(p).length > 3 && core.includes(key(p))));
  if (fitting) return { value: shorten(cleanText(fitting), 200), url, confidence: 'medium' };
  return { value: domain, url, confidence: 'low' };
}

function location(pages, domain) {
  const result = { city: '', country: '', address: '', url: '', confidence: 'low' };
  for (const { doc, url } of pages) {
    const item = doc.data.find((d) => typesOf(d).includes('PostalAddress') && (string(d.addressLocality) || string(d.streetAddress)));
    if (!item) continue;
    const countryValue = first(item.addressCountry);
    const country = countryCode(string(countryValue) || string(countryValue?.name));
    const city = shorten(string(item.addressLocality), 120);
    const address = shorten([string(item.streetAddress), [string(item.postalCode), city].filter(Boolean).join(' ')].filter(Boolean).join(', '), 400);
    return { city, address, country: country || COUNTRY_ENDINGS[domain.split('.').at(-1)] || '', url, confidence: 'high' };
  }
  const patterns = [
    { re: /(?:^|[\s,])(?:D-|A-|CH-)?(\d{4,5})\s+(\p{Lu}[\p{L}.-]+(?:\s(?:am|an der|im|bei|ob der|a\.\s?d\.)\s\p{Lu}\p{L}+|\s\p{Lu}[\p{L}-]+)?)(?=$|[\s,;.])/u, city: 2 },
    { re: /(?:^|[\s,])(\p{Lu}[\p{L}.-]+(?:\s\p{Lu}[\p{L}.-]+){0,2}),?\s+([A-Z]{2})\s+(\d{5})(?:-\d{4})?(?=$|[\s,;.])/u, city: 1, country: 'US' },
    { re: /(?:^|[\s,])(\p{Lu}[\p{L}-]+(?:\s\p{Lu}[\p{L}-]+)?),?\s+([A-Z]{1,2}\d[A-Z\d]?\s\d[A-Z]{2})(?=$|[\s,;.])/u, city: 1, country: 'GB' },
  ];
  for (const { doc, url } of [...pages].sort((a, b) => Number(b.kind === 'contact') - Number(a.kind === 'contact'))) {
    const blocks = doc.blocks.filter((b) => !b.nav && b.text.length < 300);
    for (let i = 0; i < blocks.length; i += 1) {
      const tail = blocks[i].text;
      for (const p of [patterns[1], patterns[2], patterns[0]]) {
        const m = p.re.exec(tail);
        if (!m) continue;
        const before = tail.slice(0, m.index).trim() || (/\d/.test(blocks[i - 1]?.text ?? '') && blocks[i - 1].text.length < 80 ? blocks[i - 1].text : '');
        if (!/\d/.test(before) && p === patterns[0]) continue;
        const street = before.split(/\n|·|\|/).at(-1).replace(/[,;\s]+$/, '');
        return { ...result, city: shorten(m[p.city], 120), address: shorten([street, m[0].replace(/^[\s,]+/, '')].filter(Boolean).join(', '), 400), country: p.country ?? COUNTRY_ENDINGS[domain.split('.').at(-1)] ?? '', url, confidence: 'medium' };
      }
    }
  }
  const country = COUNTRY_ENDINGS[domain.split('.').at(-1)];
  return country ? { ...result, country, url: pages[0].url } : null;
}

function industry(pages) {
  for (const { doc, url } of pages) {
    for (const item of doc.data) for (const type of typesOf(item)) if (DATA_TYPES[type]) return { value: DATA_TYPES[type], url, confidence: 'high' };
  }
  let best = null;
  const texts = pages.map((page) => ({ url: page.url, head: ` ${page.doc.title} ${page.doc.meta.description ?? ''} `.toLowerCase(), body: page.doc.text.slice(0, 20_000).toLowerCase() }));
  for (const [name, words] of WORDS) {
    let points = 0;
    let url = '';
    for (const { url: address, head, body } of texts) {
      for (const re of words) {
        const hits = (head.match(re)?.length ? 3 : 0) + Math.min(3, body.match(re)?.length ?? 0);
        if (hits && !url) url = address;
        points += hits;
      }
    }
    if (points >= 3 && (!best || points > best.points)) best = { value: name, url, points };
  }
  return best ? { value: best.value, url: best.url, confidence: best.points >= 8 ? 'medium' : 'low' } : null;
}

function services(pages) {
  const found = new Map();
  const add = (text, url, confidence) => {
    const value = cleanText(text).replace(/[.:]+$/, '');
    if (value.length < 3 || value.length > 80 || value.split(' ').length > 9 || GENERIC.test(value) || /@|https?:|\d{4,}|[?!]$/.test(value) || !/\p{L}{3}/u.test(value)) return;
    if (found.size < 20 && !found.has(value.toLowerCase())) found.set(value.toLowerCase(), { value, url, confidence });
  };
  for (const { doc, url, kind } of pages) {
    for (const item of doc.data) if (typesOf(item).includes('Service')) add(string(item.name) || string(item.serviceType), url, 'high');
    if (kind !== 'services') continue;
    const headings = doc.blocks.filter((b) => !b.nav && /^h[2-4]$/.test(b.tag));
    for (const b of headings) add(b.text, url, 'medium');
    if (headings.length < 3) for (const b of doc.blocks) if (!b.nav && b.tag === 'li') add(b.text, url, 'low');
  }
  return [...found.values()];
}

function emails(pages, domain) {
  const found = new Map();
  const site = readableDomain(domain);
  for (const { doc, url } of pages) {
    const add = (raw) => {
      const email = normaliseEmail(raw);
      if (!email || PLACEHOLDER.test(email) || found.has(email) || found.size >= 60) return;
      const own = email.split('@')[1];
      const belongs = own === site || own.endsWith(`.${site}`) || (site.endsWith(`.${own}`) && !PROVIDERS.test(own));
      found.set(email, { value: email, url, belongs, free: FREE_MAIL.test(own), confidence: belongs ? 'high' : 'low' });
    };
    for (const { href } of doc.links) {
      const m = /^mailto:([^?]+)/i.exec(href);
      if (!m) continue;
      let text = m[1];
      try { text = decodeURIComponent(text); } catch { /* used as it is */ }
      for (const one of text.split(/[,;]/)) add(one);
    }
    for (const block of doc.blocks) for (const m of block.text.matchAll(/[\p{L}\p{N}._%+'-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,4}/gu)) add(m[0].replace(/^[.'-]+/, ''));
  }
  return [...found.values()];
}

function phones(pages) {
  const found = new Map();
  const add = (text, url, confidence) => {
    const value = cleanText(text).replace(/[^\d+()/\s.-]/g, '').replace(/\s+/g, ' ').trim();
    const digits = value.replace(/\D/g, '');
    if (digits.length >= 7 && digits.length <= 15 && !found.has(digits) && found.size < 10) found.set(digits, { value, url, confidence });
  };
  for (const { doc, url } of pages) {
    for (const { href } of doc.links) {
      const m = /^tel:([^;?]+)/i.exec(href);
      if (m) { let t = m[1]; try { t = decodeURIComponent(t); } catch { /* used as it is */ } add(t, url, 'high'); }
    }
    for (const block of doc.blocks) {
      const m = /(?:^|\s)(?:tel(?:efon|ephone)?|phone|fon|call us|call)\b[.:]?\s*(\+?[\d(][\d\s()/.-]{6,24}\d)/i.exec(block.text);
      if (m) add(m[1], url, 'medium');
    }
  }
  return [...found.values()];
}

const JOB_MARK = /\((?:m|w|f|d|x|gn|all genders)(?:\s*[/|]\s*(?:m|w|f|d|x|gn))*\)|\b(full[- ]time|part[- ]time|vollzeit|teilzeit)\b/i;
function signals(pages) {
  const found = new Map();
  const add = (value, url, confidence) => { if (found.size < 15 && !found.has(value.toLowerCase())) found.set(value.toLowerCase(), { value, url, confidence }); };
  for (const { doc, url, kind } of pages) {
    for (const item of doc.data) if (typesOf(item).includes('JobPosting') && string(item.title)) add(`Job opening: ${shorten(string(item.title), 120)}`, url, 'high');
    for (const block of doc.blocks) {
      if (block.nav || !block.text) continue;
      if (kind === 'careers' && block.text.length <= 110 && (/^h[2-5]$|^li$|^td$|^dt$/.test(block.tag) || block.links.length) && (JOB_MARK.test(block.text) || isRole(block.text)) && !GENERIC.test(block.text)) {
        const title = block.text.replace(JOB_MARK, '').replace(/\s*[-–|,(]\s*$/, '').replace(/\s+/g, ' ').trim();
        if (title.length > 2) add(`Job opening: ${title}`, url, 'medium');
      } else if (block.text.length > 12) {
        const m = NEEDS.exec(block.text);
        if (m) {
          const from = Math.max(block.text.lastIndexOf('. ', m.index) + 1, 0);
          add(shorten(block.text.slice(from).split(/(?<=[.!?])\s/)[0].trim(), 180), url, 'low');
        }
      }
    }
  }
  return [...found.values()];
}

/** All facts of a website from its pages [{url, kind, doc}]. The first page is the start page. */
export function extractSite(pages, domain) {
  const site = { name: companyName(pages, domain), industry: industry(pages), location: location(pages, domain), services: services(pages), phones: phones(pages), signals: signals(pages), emails: emails(pages, domain), people: [] };
  const [{ doc, url }] = pages;
  const text = doc.meta.description ?? doc.meta['og:description'];
  site.description = text ? { value: shorten(cleanText(text), 1000), url, confidence: 'medium' } : null;

  const published = new Map(site.emails.map((e) => [e.value, e]));
  const taken = new Set();
  const seen = new Set();
  for (const page of pages) {
    if (page.kind === 'careers' || page.kind === 'services') continue;
    for (const person of findPeople(page.doc)) {
      const key = `${person.first_name} ${person.last_name}`.toLowerCase();
      if (seen.has(key) || site.people.length >= 40) continue;
      seen.add(key);
      // Only an address that stands on the website is used, never a constructed one.
      const email = normaliseEmail(person.email ?? '');
      const own = email && published.has(email) && !taken.has(email) ? email : null;
      if (own) taken.add(own);
      site.people.push({ ...person, email: own, phone: person.phone ?? '', url: page.url, confidence: page.kind === 'team' || own ? 'high' : 'medium' });
    }
  }
  for (const person of site.people) {
    if (person.email) continue;
    const fitting = site.emails.filter((e) => !taken.has(e.value) && e.belongs && addressFits(e.value, person));
    const rivals = fitting.length === 1 ? site.people.filter((p) => p !== person && addressFits(fitting[0].value, p)) : [];
    if (fitting.length === 1 && !rivals.length) { person.email = fitting[0].value; taken.add(person.email); }
  }
  // Addresses of other companies (web agency, authority) are facts, but no contacts.
  site.general = site.emails.filter((e) => !taken.has(e.value) && (e.belongs || (e.free && site.emails.length <= 2)));
  return site;
}
