import { callService, ServiceError } from '../../core/http.js';
import { AppError, notReady } from '../../core/errors.js';
import { check, int, optional, str } from '../../core/validate.js';
import { cleanText, webUrl } from '../../core/text.js';
import { domainOf } from '../companies.js';
import { refusedNetwork } from './address.js';

const plain = (html) => cleanText(String(html ?? '').replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#x27|#39|nbsp);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'", '#39': "'", nbsp: ' ' })[e]));
const DIRECTORIES = /(^|\.)(wikipedia\.org|yelp\.[a-z.]+|gelbeseiten\.de|11880\.com|dasoertliche\.de|yellowpages\.com|tripadvisor\.[a-z.]+|trustpilot\.com|glassdoor\.[a-z.]+|indeed\.[a-z.]+|crunchbase\.com|kununu\.com|jameda\.de|doctolib\.[a-z]+|amazon\.[a-z.]+|ebay\.[a-z.]+|google\.[a-z.]+)$/;

/** Search through the official interface of Brave with the key of the owner. */
export function createSearch({ db, secrets, settings, endpoints }) {
  return async function search(input) {
    const { q, page } = check({ q: str(400, { required: true }), page: optional(int(0, 9), 0) }, input);
    if (q.split(/\s+/).length > 50) throw new AppError(400, 'invalid', 'Please use at most 50 words.');
    const key = secrets.get('brave_key');
    if (!key) throw notReady('No key for Brave Search is stored. An administrator can add one under Settings, or you paste the websites directly.');
    const country = settings.get('services').search_country;
    const params = new URLSearchParams({ q, count: '20', offset: String(page), ...(country && { country }) });
    let answer;
    try {
      answer = await callService('Brave Search', `${endpoints.brave}/res/v1/web/search?${params}`, { headers: { 'X-Subscription-Token': key } });
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error;
      const code = error.body?.error?.code;
      if (code === 'QUOTA_LIMITED') throw new ServiceError('The searches included in your Brave plan are used up.');
      if (error.serviceStatus === 429) throw new ServiceError('Brave Search asks for a short pause. Try again in some seconds.');
      if ([401, 403, 404].includes(error.serviceStatus) || code === 'SUBSCRIPTION_TOKEN_INVALID') throw new ServiceError('Brave Search does not accept the stored key. An administrator can replace it under Settings.');
      if ([400, 422].includes(error.serviceStatus)) throw new ServiceError('Brave Search does not understand this search. Try fewer or other words.');
      throw error;
    }
    const domains = new Map();
    for (const r of Array.isArray(answer.body?.web?.results) ? answer.body.web.results : []) {
      const url = webUrl(r?.url);
      const domain = url && domainOf(url);
      if (!domain || domains.has(domain)) continue;
      const company = db.get('SELECT id, name FROM companies WHERE domain = ?', domain);
      const target = db.get('SELECT status FROM research_targets WHERE domain = ?', domain);
      domains.set(domain, { domain, url: new URL(url).origin, title: plain(r.title).slice(0, 200), description: plain(r.description).slice(0, 400), company: company ?? null, queued: target?.status ?? null, refused: Boolean(refusedNetwork(domain)), directory: DIRECTORIES.test(domain) });
    }
    return { items: [...domains.values()], page, more: Boolean(answer.body?.query?.more_results_available) && page < 9 };
  };
}
