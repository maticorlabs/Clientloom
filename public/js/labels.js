/** Words for the states and kinds of the program. */
export const COMPANY_STAGE = { new: 'New', contacted: 'Contacted', replied: 'Replied', customer: 'Customer', not_interested: 'Not interested' };
export const LEVEL = { leader: 'Leader', manager: 'Manager', other: 'Other' };
export const LEGAL = { undecided: 'Not decided', consent: 'Consent', existing_customer: 'Existing customer', legitimate_interest: 'Legitimate interest', none: 'Do not write' };
export const LEGAL_HELP = 'Germany and some other countries require consent for advertising by e-mail, also between companies. "Legitimate interest" is only possible where the law allows it.';
export const FACT = { name: 'Name', industry: 'Industry', location: 'Place', service: 'Service', email: 'E-mail', phone: 'Telephone', person: 'Person', signal: 'Possible need', description: 'Description' };
export const CONFIDENCE = { high: 'certain', medium: 'likely', low: 'uncertain' };
export const TARGET = { waiting: 'Waiting', running: 'Being read', done: 'Read', failed: 'Not readable' };
export const JOB = { research: 'Research', sending: 'Sending', inbox: 'Reading replies', publishing: 'Publishing posts', reminders: 'Reminders', maintenance: 'Backup and tidying up' };
export const JOB_HELP = {
  research: 'reads the websites in the queue', sending: 'sends messages of approved campaigns', inbox: 'looks for replies in your mailbox', publishing: 'publishes approved posts at their time',
  reminders: 'creates tasks for next steps and expiring access', maintenance: 'creates the daily backup and removes old log entries',
};
export const OUTCOME = { running: 'Running', ok: 'Done', error: 'Failed', interrupted: 'Interrupted' };
export const NOTE = { note: 'Note', call: 'Call', meeting: 'Meeting', email: 'E-mail', system: 'Program' };
export const DEAL_STAGE = { new: 'New', contacted: 'Contacted', meeting: 'Meeting', proposal: 'Proposal', negotiation: 'Negotiation', won: 'Won', lost: 'Lost' };
export const WEEKDAY = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const SUPPRESSION = { unsubscribed: 'Unsubscribed', bounced: 'Address does not exist', request: 'Deletion requested', manual: 'Entered by hand' };
export const SOURCE = (source) => ({ manual: 'Entered by hand', research: 'Website', import: 'Import', sample: 'Sample data' })[source] ?? source.replace(/^import: /, 'Import: ');
export const SENDING = {
  stopped: 'The program is ending.', paused: 'All work is paused.', switched_off: 'Sending is switched off in the schedule.', settings: 'Some settings are missing.', window: 'Outside the sending hours.',
  day_limit: 'The limit for today is reached.', hour_limit: 'The limit for this hour is reached.', gap: 'Short pause between two messages.', problem: 'The mail server reported a problem.',
};
/** Colour class of a state; the word always stands beside it. */
export const TONE = {
  new: '', contacted: 'indigo', replied: 'weld', customer: 'woad', not_interested: '', undecided: 'weld', consent: 'woad', existing_customer: 'woad', legitimate_interest: 'indigo', none: 'madder',
  waiting: '', running: 'woad', done: 'woad', failed: 'madder', ok: 'woad', error: 'madder', interrupted: 'weld', meeting: 'indigo', proposal: 'indigo', negotiation: 'weld', won: 'woad', lost: '', high: '', medium: '', low: 'weld',
};
