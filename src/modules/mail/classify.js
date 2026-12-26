import { cleanText } from '../../core/text.js';

const ABSENCE = /\b(out of (the )?office|automatic reply|auto(matic)?[- ]?reply|autoreply|abwesenheit\w*|abwesend|nicht im (büro|haus)|automatische (antwort|abwesenheits\w*)|on (vacation|holiday|annual leave)|im urlaub|absence du bureau|réponse automatique|respuesta automática|fuera de la oficina)\b/iu;
const STOP_WORD = /^\W*(please\s+|bitte\s+)?(unsubscribe( me)?|abmelden|abmeldung|austragen|stop|stopp|remove me|opt[- ]?out|désabonner|cancelar suscripción)\W*(?:(please|bitte)\W*)?$/iu;
// A longer line is no command; the limit also keeps the comparison fast.
const isStopWord = (line) => line.length <= 200 && STOP_WORD.test(line);
/** In an answer the subject is our own, so it says nothing about the person. */
const ANSWER = /^\s*(re|aw|antw|antwort|sv|vs|tr|r|rif|odp)(\[\d+\])?\s*:/iu;
const STOP_PHRASE = /\b(remove me from (your|this|the)|take me off|do not (contact|write to|e-?mail) (me|us) (again|any ?more)|don'?t (contact|email|write to) (me|us) (again|any ?more)|stop (e-?mailing|contacting|writing to) (me|us)|unsubscribe me|keine weiteren? (e-?mails?|nachrichten|werbung)|aus (ihrem|dem|eurem) verteiler|schreiben sie (mir|uns) nicht mehr|kontaktieren sie (mich|uns) nicht (mehr|wieder))\b/iu;
const NOT_INTERESTED = /\b(not interested|no interest|no,? thank(s| you)|we have no need|not (relevant|a fit) for us|kein(en)? (interesse|bedarf)|nicht interessiert|nein,? danke|haben bereits einen|pas intéressé|no (me|nos) interesa)\b/iu;
const INTERESTED = /\b((i am|i'm|we are|we're|very|definitely) interested|sounds (good|great|interesting)|let'?s (talk|schedule|meet|have a call)|(happy|glad|love) to (talk|chat|meet|learn more|hear more)|please (call|send (me|us))|book a (call|meeting)|send (me|us) (more|a|your)|(habe|haben|hätte|hätten)( \w+){0,2} interesse|klingt (gut|interessant|spannend)|gerne? (ein|einen|telefonieren|mehr|sprechen)|rufen sie (mich|uns)( \w+){0,2} an|terminvorschlag|très intéress\w+|me interesa)\b/iu;

/** Only what the person wrote now, without the quoted earlier messages. */
export function ownText(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const end = lines.findIndex((line, i) => /^\s*>/.test(line) || /^\s*-{2,}\s*(original message|ursprüngliche nachricht|forwarded message|weitergeleitete nachricht|message d'origine)/iu.test(line) || /^_{10,}\s*$/.test(line)
    || /^\s*(on|am|le|el)\s.{5,200}\b(wrote|schrieb|a écrit|escribió)\b.*:?\s*$/iu.test(`${line} ${/:\s*$/.test(line) ? '' : lines[i + 1] ?? ''}`.trim())
    || (/^\s*\*?(from|von|de)\*?:\s/iu.test(line) && /^\s*\*?(sent|gesendet|date|datum|to|an|envoyé)\*?:\s/iu.test(lines[i + 1] ?? '')));
  return cleanText((end < 0 ? lines : lines.slice(0, end)).join('\n'), { lines: true }).replace(/\n{3,}/g, '\n\n').slice(0, 20_000);
}

/** headers: Map or object with lower case names. Returns kind, mood and the text of the person. */
export function classifyMail({ headers, subject, text }) {
  const get = (name) => String((headers instanceof Map ? headers.get(name) : headers[name]) ?? '').toLowerCase();
  const own = ownText(text);
  const words = own.split('\n').map((l) => l.trim()).filter(Boolean);
  const auto = get('auto-submitted');
  const absent = !ANSWER.test(subject) && ABSENCE.test(subject.slice(0, 1000));
  const automatic = (auto && !auto.startsWith('no')) || get('x-autoreply') || get('x-autorespond') || /auto_reply|auto-reply/.test(get('precedence')) || (get('x-auto-response-suppress') && absent);
  if (automatic || absent) return { kind: 'absence', mood: 'unknown', text: own };
  if (isStopWord(subject) || isStopWord(words[0] ?? '') || STOP_PHRASE.test(own)) return { kind: 'unsubscribe', mood: 'not_interested', text: own };
  const mood = NOT_INTERESTED.test(own) ? 'not_interested' : INTERESTED.test(own) ? 'interested' : own.includes('?') ? 'question' : 'unknown';
  return { kind: 'reply', mood, text: own };
}

/** Reads a delivery report (RFC 3464). `raw` is the whole message. */
export function readReport(raw) {
  const field = (name) => new RegExp(`^${name}:[ \\t]*(.+)$`, 'im').exec(raw)?.[1].trim() ?? '';
  const status = /\b([245])\.(\d{1,3})\.(\d{1,3})\b/.exec(field('Status')) ?? /\b(5)\.(\d{1,3})\.(\d{1,3})\b/.exec(field('Diagnostic-Code'));
  const failed = /^failed/i.test(field('Action')) && status?.[1] !== '4';
  const ids = [...new Set([...raw.matchAll(/<[^<>\s@]{8,100}@[^<>\s]{3,200}>/g)].map((m) => m[0]))].slice(0, 100);
  // A full mailbox or a refusal by rules says nothing about the existence of the address.
  const code = status ? `${status[1]}.${status[2]}.${status[3]}` : '';
  return { ids, permanent: failed, gone: failed && !(status && (status[2] === '7' || code === '5.2.2' || code === '5.2.3')), detail: cleanText(field('Diagnostic-Code').replace(/^smtp;\s*/i, '') || code).slice(0, 200) };
}
