import test from 'node:test';
import assert from 'node:assert/strict';
import { ideasFor } from '../../src/modules/content/ideas.js';
import { hashtagsOf, linkedinText, problemsOf } from '../../src/modules/content/networks.js';

test('each network has its own limits', () => {
  const post = (more) => problemsOf({ network: 'linkedin', text: 'x', link: '', image_url: '', ...more });
  assert.deepEqual(post({}), []);
  assert.deepEqual(post({ text: 'x'.repeat(3000) }), []);
  assert.match(post({ text: 'x'.repeat(3001) })[0], /3001 characters/);
  assert.match(post({ text: Array.from({ length: 11 }, (_, i) => `#t${i}`).join(' ') })[0], /11 hashtags/);
  assert.match(post({ text: '[Add: something]' })[0], /still have to be written/);
  assert.match(post({ image_url: 'https://x.example/a.jpg' })[0], /only transferred to Instagram/);
  assert.match(post({ network: 'instagram' })[0], /needs a picture/);
  assert.deepEqual(post({ network: 'instagram', image_url: 'https://x.example/a.jpg?v=1' }), []);
  assert.match(post({ network: 'instagram', image_url: 'https://x.example/a.png' })[0], /JPEG/);
  assert.equal(post({ network: 'instagram', image_url: 'https://x.example/a.jpg', text: 'x'.repeat(2201), link: 'https://x.example' }).length, 2);
  assert.deepEqual(hashtagsOf('#One a#no #zwei_drei &#38; (#Vier)'), ['#One', '#zwei_drei', '#Vier']);
});

test('LinkedIn text is escaped, hashtags are kept', () => {
  assert.equal(linkedinText('Hi (you) @all #Tag_one *x* a_b # 5 C#'), 'Hi \\(you\\) \\@all #Tag_one \\*x\\* a\\_b \\# 5 C\\#');
  assert.equal(linkedinText('back\\slash {a|b} [c] <d> ~e~'), 'back\\\\slash \\{a\\|b\\} \\[c\\] \\<d\\> \\~e\\~');
});

test('ideas use the profile and mark what only the person knows', () => {
  const ideas = ideasFor({ profile: { company_name: 'Loom', offer: 'Websites for practices.', value_proposition: 'more patients' }, ideal: { industries: ['dental care'], keywords: ['online booking'] } });
  assert.ok(ideas.length >= 8);
  assert.equal(new Set(ideas.map((i) => i.key)).size, ideas.length);
  assert.ok(ideas.every((i) => i.text.includes('[add') && i.text.includes('#DentalCare') && !/undefined|null/.test(i.text + i.topic)));
  assert.ok(ideas.some((i) => i.text.includes('Websites for practices.')));
  assert.ok(ideasFor({ profile: { company_name: '', offer: '', value_proposition: '' }, ideal: { industries: [], keywords: [] } }).every((i) => i.topic));
});
