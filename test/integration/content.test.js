import test from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, MINUTE } from '../../src/core/clock.js';
import { signedIn, tempDir, testApp } from '../support/helpers.js';
import { json, standIn } from '../support/standins.js';

/** LinkedIn and Instagram on 127.0.0.1. state.linkedin and state.publish can replace the answer. */
async function setUp(t, { tokens = true } = {}) {
  const state = { linkedin: null, publish: null, statuses: ['FINISHED'], media: null };
  const net = await standIn(t, (e, res) => {
    if (e.path === '/rest/posts') return state.linkedin ? state.linkedin(res) : json(res, 201, undefined, { 'x-restli-id': 'urn:li:share:77' });
    if (e.path === '/v26.0/178/media') return state.media ? state.media(res) : json(res, 200, { id: '900' });
    if (e.path === '/v26.0/900') return json(res, 200, { status_code: state.statuses.length > 1 ? state.statuses.shift() : state.statuses[0] });
    if (e.path === '/v26.0/178/media_publish') return state.publish ? state.publish(res) : json(res, 200, { id: '901' });
    if (e.path === '/v26.0/901') return json(res, 200, { permalink: 'https://www.instagram.com/p/abc/' });
    return json(res, 404, {});
  });
  const waits = [];
  const ctx = await signedIn(t, { app: { endpoints: { linkedin: net.url, instagram: net.url }, sleep: async (ms) => { waits.push(ms); } } });
  if (tokens) await ctx.admin.ok('PUT', '/api/settings/networks', { linkedin_author: 'urn:li:organization:5', instagram_user_id: '178', secrets: { linkedin_token: 'li-token', instagram_token: 'ig-token' } });
  const plan = async (more = {}) => ctx.sales.ok('POST', '/api/posts', { network: 'linkedin', topic: 'Topic', text: 'Hello (world) #Loom', planned_at: '2026-03-02T10:00:00Z', ...more });
  const approve = (post) => ctx.admin.ok('POST', `/api/posts/${post.id}/approve`, { version: post.updated_at });
  const calls = (path) => net.requests.filter((r) => r.path === path);
  return { ...ctx, net, state, plan, approve, calls, waits, get: (post) => ctx.app.posts.get(post.id) };
}

test('an approved post is published once at its time through LinkedIn', async (t) => {
  const { app, clock, sales, plan, approve, calls, get } = await setUp(t);
  const post = await plan({ link: 'https://loom.example/a' });
  clock.advance(2 * HOUR);
  assert.equal(await app.posts.publishDue(), null, 'without approval nothing happens');
  assert.equal((await sales.post(`/api/posts/${post.id}/approve`, { version: post.updated_at })).status, 403);
  clock.set('2026-03-02T09:30:00Z');
  await approve(post);
  assert.equal(await app.posts.publishDue(), null, 'too early');
  clock.set('2026-03-02T10:00:00Z');
  assert.equal(await app.posts.publishDue(), 'Posts: 1 published');
  assert.equal(await app.posts.publishDue(), null);
  assert.equal(calls('/rest/posts').length, 1);
  const { headers, json: body } = calls('/rest/posts')[0];
  assert.deepEqual([headers.authorization, headers['linkedin-version'], headers['x-restli-protocol-version']], ['Bearer li-token', '202611', '2.0.0']);
  assert.deepEqual([body.author, body.commentary, body.content.article, body.visibility, body.lifecycleState], ['urn:li:organization:5', 'Hello \\(world\\) #Loom', { source: 'https://loom.example/a', title: 'Topic' }, 'PUBLIC', 'PUBLISHED']);
  const done = get(post);
  assert.deepEqual([done.status, done.public_url, done.external_id], ['published', 'https://www.linkedin.com/feed/update/urn:li:share:77/', 'urn:li:share:77']);
  assert.equal((await sales.patch(`/api/posts/${post.id}`, { text: 'x' })).status, 409);
});

test('changes end the approval, nobody approves an unseen version', async (t) => {
  const { app, clock, sales, admin, plan, approve, get, calls } = await setUp(t);
  const post = await plan();
  clock.advance(1000);
  await sales.ok('PATCH', `/api/posts/${post.id}`, { text: 'Changed' });
  assert.equal((await admin.post(`/api/posts/${post.id}/approve`, { version: post.updated_at })).status, 409);
  await approve(get(post));
  await sales.ok('PATCH', `/api/posts/${post.id}`, { planned_at: '2026-03-02T10:30:00Z' });
  assert.equal(get(post).status, 'draft');
  clock.advance(3 * HOUR);
  await app.posts.publishDue();
  assert.equal(calls('/rest/posts').length, 0);
  const incomplete = await plan({ text: '[add: text]' });
  assert.match((await admin.post(`/api/posts/${incomplete.id}/approve`, { version: incomplete.updated_at })).data.error.message, /still have to be written/);
});

test('Instagram: picture, waiting for processing, publishing', async (t) => {
  const { app, clock, plan, approve, get, calls, state, waits } = await setUp(t);
  state.statuses = ['IN_PROGRESS', 'IN_PROGRESS', 'FINISHED'];
  const post = await plan({ network: 'instagram', image_url: 'https://loom.example/a.jpg' });
  await approve(post);
  clock.advance(HOUR);
  assert.equal(await app.posts.publishDue(), 'Posts: 1 published');
  assert.deepEqual(calls('/v26.0/178/media')[0].json, { image_url: 'https://loom.example/a.jpg', caption: 'Hello (world) #Loom' });
  assert.deepEqual(calls('/v26.0/178/media_publish')[0].json, { creation_id: '900' });
  assert.equal(calls('/v26.0/178/media')[0].headers.authorization, 'Bearer ig-token');
  assert.deepEqual(waits, [60_000, 60_000]);
  assert.equal(get(post).public_url, 'https://www.instagram.com/p/abc/');
});

test('clear refusals fail, unclear answers wait for a decision, short problems are tried again', async (t) => {
  const { app, clock, sales, admin, plan, approve, get, calls, state } = await setUp(t);
  const run = async (answer) => {
    state.linkedin = answer;
    const post = await plan();
    await approve(post);
    if (clock.now() < Date.parse('2026-03-02T10:00:00Z')) clock.set('2026-03-02T10:00:00Z');
    await app.posts.publishDue();
    return get(post);
  };
  const refused = await run((res) => json(res, 422, { message: 'Duplicate post' }));
  assert.deepEqual([refused.status, /Duplicate post/.test(refused.detail)], ['failed', true]);
  assert.match((await run((res) => json(res, 401, { message: 'x' }))).detail, /does not accept the access token/);
  const unclear = await run((res) => res.destroy());
  assert.equal(unclear.status, 'unclear');
  const five = await run((res) => json(res, 500, {}));
  assert.equal(five.status, 'unclear');
  const before = calls('/rest/posts').length;
  clock.advance(HOUR);
  await app.posts.publishDue();
  assert.equal(calls('/rest/posts').length, before, 'unclear posts are not repeated');
  assert.equal((await sales.post(`/api/posts/${unclear.id}/resolve`, { decision: 'published' })).status, 403);
  assert.equal((await admin.ok('POST', `/api/posts/${unclear.id}/resolve`, { decision: 'published' })).status, 'published');
  assert.equal((await admin.ok('POST', `/api/posts/${five.id}/resolve`, { decision: 'not_published' })).status, 'draft');
  const limited = await run((res) => json(res, 429, {}));
  assert.equal(limited.status, 'approved');
  state.linkedin = null;
  await app.posts.publishDue();
  assert.equal(get(limited).status, 'approved', 'waits before the next attempt');
  clock.advance(16 * MINUTE);
  await app.posts.publishDue();
  assert.equal(get(limited).status, 'published');
});

test('without access the post is offered for copying; old plans are not published late', async (t) => {
  const { app, clock, sales, plan, approve, get, calls } = await setUp(t, { tokens: false });
  const post = await plan();
  await approve(post);
  const old = await plan({ topic: 'Old', planned_at: '2026-03-03T10:00:00Z' });
  await approve(old);
  clock.set('2026-03-02T10:05:00Z');
  await app.posts.publishDue();
  assert.equal(get(post).status, 'ready_to_copy');
  assert.equal((await sales.ok('POST', `/api/posts/${post.id}/published`, { public_url: 'https://www.linkedin.com/feed/update/1/' })).public_url, 'https://www.linkedin.com/feed/update/1/');
  clock.set('2026-03-02T09:00:00Z');
  app.db.run("UPDATE posts SET planned_at = '2026-02-28T10:00:00.000Z' WHERE id = ?", old.id);
  await app.posts.publishDue();
  assert.match(get(old).detail, /more than a day ago/);
  assert.equal(calls('/rest/posts').length, 0);
});

test('a crash while publishing leaves the post unclear; the calendar lists by time', async (t) => {
  const dataDir = tempDir();
  const first = testApp(t, { dataDir });
  first.db.run("INSERT INTO posts (network, text, status, planned_at, created_at, updated_at) VALUES ('linkedin', 'x', 'publishing', '2026-03-05T10:00:00.000Z', '', '')");
  await first.stop();
  const second = testApp(t, { dataDir, clock: first.clock });
  assert.equal(second.posts.list({ from: '2026-03-01', to: '2026-04-01' }).items[0].status, 'unclear');
  assert.equal(second.posts.list({ from: '2026-04-01', to: '2026-05-01' }).total, 0);
  second.settings.update(null, 'networks', { linkedin_expires_on: '2026-03-06' });
  assert.equal(second.reminders.run(), 1);
  assert.equal(second.reminders.run(), 0);
});
