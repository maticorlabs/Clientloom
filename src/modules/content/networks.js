import { callService, ServiceError } from '../../core/http.js';
import { AppError } from '../../core/errors.js';

export const LIMITS = {
  linkedin: { name: 'LinkedIn', text: 3000, hashtags: 10, imageRequired: false, image: false, link: true },
  instagram: { name: 'Instagram', text: 2200, hashtags: 30, imageRequired: true, image: true, link: false },
};
export const hashtagsOf = (text) => text.match(/(?<![\p{L}\p{N}_&])#[\p{L}\p{N}_]+/gu) ?? [];

/** Everything that prevents a post from being published, as sentences for the person. */
export function problemsOf(post) {
  const limit = LIMITS[post.network];
  const list = [];
  if (!post.text) list.push('The text is missing.');
  if (post.text.length > limit.text) list.push(`The text has ${post.text.length} characters; ${limit.name} allows ${limit.text}.`);
  const tags = hashtagsOf(post.text).length;
  if (tags > limit.hashtags) list.push(`The text has ${tags} hashtags; use at most ${limit.hashtags}.`);
  if (/\[add:/i.test(post.text)) list.push('Some parts marked with [add: …] still have to be written.');
  if (limit.imageRequired && !post.image_url) list.push('Instagram needs a picture with a public https address.');
  if (!limit.image && post.image_url) list.push('Pictures are only transferred to Instagram. For LinkedIn, remove the picture or publish by hand.');
  if (post.image_url && !/^https:\/\/[^?#]+\.jpe?g([?#].*)?$/i.test(post.image_url)) list.push('The picture must be a JPEG file with a public https address that ends in .jpg or .jpeg.');
  if (!limit.link && post.link) list.push('Instagram shows no links in posts. Remove the link or mention it in the text.');
  if (post.link && !post.link.startsWith('https:')) list.push('The link must begin with https://.');
  return list;
}

/** The format of LinkedIn gives these characters a meaning; hashtags stay hashtags. */
export const linkedinText = (text) => text.replace(/[\\|{}@[\]()<>#*_~]/g, (c, at) => (c === '#' && /^#[\p{L}\p{N}]/u.test(text.slice(at)) && !/[\p{L}\p{N}_&]/u.test(text[at - 1] ?? '') ? c : `\\${c}`)).replace(/(#[\p{L}\p{N}]*)\\_/gu, '$1_');

const messageOf = (body) => String(body?.message ?? body?.error?.error_user_msg ?? body?.error?.message ?? '').slice(0, 200);
/** `certain` is true if the network certainly has not published anything. */
export class PublishError extends AppError {
  constructor(message, { certain = true, later = 0 } = {}) {
    super(502, 'service', message);
    this.certain = certain;
    this.later = later;
  }
}
function translate(name, error, final) {
  if (!(error instanceof ServiceError)) return error;
  const s = error.serviceStatus;
  const answer = messageOf(error.body);
  if (!error.sent) return new PublishError(error.message, { later: 5 });
  if (s === 429) return new PublishError(`${name} accepts no more posts at the moment.`, { later: Math.max(15, Math.ceil(error.retryAfter / 60)) });
  if (s === 401 || error.body?.error?.code === 190) return new PublishError(`${name} does not accept the access token. It may have expired. An administrator can enter a new one under Settings.`);
  if (s === 403) return new PublishError(`${name} does not permit this account to publish.${answer ? ` Answer: ${answer}` : ''}`);
  if (s >= 400 && s < 500) return new PublishError(`${name} refused the post.${answer ? ` Answer: ${answer}` : ''}`);
  // Without a clear answer to the last step nobody knows whether the post is visible.
  return final ? new PublishError(`${name} gave no clear answer.`, { certain: false }) : new PublishError(`${name} has a problem at the moment.`, { later: 10 });
}

/** The official interfaces of both networks. */
export function createNetworks({ settings, secrets, endpoints, sleep }) {
  const connected = {
    linkedin: () => Boolean(secrets.has('linkedin_token') && settings.get('networks').linkedin_author),
    instagram: () => Boolean(secrets.has('instagram_token') && settings.get('networks').instagram_user_id),
  };

  async function linkedin(post) {
    const { linkedin_author: author, linkedin_version: version } = settings.get('networks');
    let answer;
    try {
      answer = await callService('LinkedIn', `${endpoints.linkedin}/rest/posts`, {
        method: 'POST', headers: { Authorization: `Bearer ${secrets.get('linkedin_token')}`, 'Linkedin-Version': version, 'X-Restli-Protocol-Version': '2.0.0' },
        json: {
          author, commentary: linkedinText(post.text), visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
          ...(post.link && { content: { article: { source: post.link, title: (post.topic || post.text.split('\n')[0]).slice(0, 200) } } }), lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false,
        },
      });
    } catch (error) { throw translate('LinkedIn', error, true); }
    const id = answer.headers.get('x-restli-id') ?? '';
    return { id, url: /^urn:li:(share|ugcPost):\d+$/.test(id) ? `https://www.linkedin.com/feed/update/${id}/` : '' };
  }

  async function instagram(post, { mayContinue }) {
    const { instagram_user_id: user, instagram_version: version } = settings.get('networks');
    const base = `${endpoints.instagram}/${version}`;
    const headers = { Authorization: `Bearer ${secrets.get('instagram_token')}` };
    let container;
    try {
      container = (await callService('Instagram', `${base}/${user}/media`, { method: 'POST', headers, json: { image_url: post.image_url, caption: post.text } })).body?.id;
      if (!container) throw new PublishError('Instagram gave no number for the picture.');
      for (let i = 0; ; i += 1) {
        const state = (await callService('Instagram', `${base}/${encodeURIComponent(container)}?fields=status_code`, { headers })).body?.status_code;
        if (state === 'FINISHED') break;
        if (state === 'ERROR' || state === 'EXPIRED') throw new PublishError('Instagram could not process the picture. It must be a public JPEG file with a permitted size.');
        if (i >= 5) throw new PublishError('Instagram did not finish processing the picture within five minutes.');
        await sleep(60_000);
        if (!mayContinue()) throw new PublishError('Interrupted before publishing.', { later: 1 });
      }
    } catch (error) { throw translate('Instagram', error, false); }
    let id;
    try {
      id = (await callService('Instagram', `${base}/${user}/media_publish`, { method: 'POST', headers, json: { creation_id: container } })).body?.id;
    } catch (error) { throw translate('Instagram', error, true); }
    if (!id) throw new PublishError('Instagram gave no clear answer.', { certain: false });
    let url = '';
    try {
      const link = (await callService('Instagram', `${base}/${encodeURIComponent(id)}?fields=permalink`, { headers })).body?.permalink;
      if (/^https:\/\/www\.instagram\.com\//.test(link)) url = link;
    } catch { /* the post is published, only its address is unknown */ }
    return { id: String(id), url };
  }

  return { isConnected: (network) => connected[network](), publish: (post, options) => ({ linkedin, instagram })[post.network](post, options) };
}
