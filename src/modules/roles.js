// Word limits that also work beside letters such as ä or é.
const words = (choices) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${choices})(?![\\p{L}\\p{N}])`, 'iu');

// Order matters: exceptions first, then managers whose title contains a word of the leaders, then leaders.
const NOT_DECIDING = words(String.raw`assistant|assistenz|assistentin|assistent|secretary|sekretariat|sekretärin|intern|praktikant(in)?|trainee|apprentice|auszubildende[rn]?|azubi|product owner|process owner|student|(hr |people )?business partner|principal (engineer|consultant|architect|scientist|designer)`);
const DEPUTY = words(String.raw`vice president|vice-president|deputy|stellvertreten\p{L}*|s?e?vp|avp`);
const LEADER = words(String.raw`c[efotmipr]o|chro|ciso|chief(?: \p{L}+){1,3} officer|chief executive|(co-?)?founder|(co-?|business |shop )?owner|president|managing director|managing partner|managing member|general manager|partner|proprietor|principal|chair(man|woman|person)?|geschäftsführ\p{L}*|geschäftsleitung|geschäftsleiter(in)?|inhaber(in)?|vorständ\p{L}*|vorstand\p{L}*|(mit)?gründer(in)?|gesellschafter(in)?|pdg|gérante?|directeur général|directrice générale|fondateur|fondatrice|director general|directora general|fundador(a)?|gerente general|amministrat(ore|rice) delegat[oa]|fondat(ore|rice)|titolare|zaakvoerder|eigenaar|directeur-eigenaar`);
const MANAGER = words(String.raw`head|director|direktor(in)?|manager(in)?|\p{L}+manager(in)?|management|lead|leader|leiter(in)?|leitung|supervisor|superintendent|controller|prokurist(in)?|responsable|chef(fe)? de|directeur|directrice|director(a)?|jefe|jefa|gerente|direttore|direttrice|hoofd|buyer|einkäufer(in)?|teamleiter(in)?|\p{L}+leiter(in)?`);
const OCCUPATION = words(String.raw`engineer|developer|consultant|designer|accountant|advisor|adviser|analyst|architect|attorney|lawyer|dentist|doctor|nurse|specialist|coordinator|representative|technician|scientist|researcher|editor|writer|therapist|agent|officer|administrator|associate|expert|recruiter|receptionist|chef|cook|teacher|coach|trainer|berater(in)?|entwickler(in)?|ingenieur(in)?|zahn(arzt|ärztin)|arzt|ärztin|rechtsanw(alt|ältin)|steuerberater(in)?|sachbearbeiter(in)?|techniker(in)?|meister(in)?|fachangestellte[rn]?|mitarbeiter(in)?|verkäufer(in)?|koch|köchin|architekt(in)?|sales|vertrieb|marketing|einkauf|purchasing|procurement|finance|buchhaltung|personal|kundenservice|customer service|operations`);

/** Proposes how much a person decides, from the title of the role. */
export function levelOf(role) {
  const text = String(role ?? '').normalize('NFC');
  if (!text || NOT_DECIDING.test(text)) return 'other';
  if (DEPUTY.test(text)) return 'manager';
  if (LEADER.test(text)) return 'leader';
  if (MANAGER.test(text)) return 'manager';
  return 'other';
}

/** True if a text looks like the title of a role. Used when reading web pages. */
export function isRole(text) {
  const value = String(text ?? '').normalize('NFC').trim();
  if (value.length < 2 || value.length > 90 || /[.!?]\s|@|https?:|\d{3}/.test(value) || value.split(/\s+/).length > 10) return false;
  return DEPUTY.test(value) || LEADER.test(value) || MANAGER.test(value) || NOT_DECIDING.test(value) || OCCUPATION.test(value);
}
