import { routes as today } from './today.js';
import { routes as research } from './research.js';
import { routes as companies } from './companies.js';
import { routes as contacts } from './contacts.js';
import { routes as imports } from './import.js';
import { routes as campaigns } from './campaigns.js';
import { routes as replies } from './replies.js';
import { routes as pipeline } from './pipeline.js';
import { routes as tasks } from './tasks.js';
import { routes as content } from './content.js';
import { routes as figures } from './figures.js';
import { routes as suppression } from './suppression.js';
import { routes as schedule } from './schedule.js';
import { routes as settings } from './settings.js';
import { routes as help } from './help.js';

export const ROUTES = [today, research, companies, contacts, imports, campaigns, replies, pipeline, tasks, content, figures, suppression, schedule, settings, help].flat();

/** The main menu. */
export const GROUPS = [
  { items: [{ key: 'today', title: 'Today' }, { key: 'tasks', title: 'Tasks' }] },
  { title: 'Win', items: [{ key: 'research', title: 'Research' }, { key: 'companies', title: 'Companies' }, { key: 'contacts', title: 'Contacts' }, { key: 'campaigns', title: 'Campaigns' }, { key: 'replies', title: 'Replies' }] },
  { title: 'Sell and show', items: [{ key: 'pipeline', title: 'Pipeline' }, { key: 'content', title: 'Content' }, { key: 'figures', title: 'Figures' }] },
  { title: 'Run', items: [{ key: 'do-not-contact', title: 'Do not contact' }, { key: 'schedule', title: 'Schedule' }, { key: 'settings', title: 'Settings' }, { key: 'help', title: 'Help' }] },
];
