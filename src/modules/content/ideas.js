/**
 * Ideas from the profile without artificial intelligence. Clientloom invents no facts: whatever
 * only the person can know is marked with [add: …] and must be written before the approval.
 */
const TOPICS = [
  { key: 'problem', title: (p) => `The problem ${p.audience} know best`, text: (p) => `Many ${p.audience} tell us about the same problem: [add: the problem in one sentence].\n\nWhat helps in our experience:\n1. [add: first step]\n2. [add: second step]\n3. [add: third step]\n\nHow do you deal with it?` },
  { key: 'before', title: () => 'Before and after: one real project', text: (p) => `Before: [add: how it was at a customer].\nAfter: [add: what is different today].\n\nWhat we did: ${p.offer}.\n\n[add: one figure or sentence of the customer, with permission]` },
  { key: 'question', title: (p) => `A question ${p.audience} often ask us`, text: () => '"[add: the question in the words of a customer]"\n\nThe short answer: [add: one sentence].\n\nThe longer one: [add: two or three sentences without technical words].\n\nWhich question would you like us to answer next?' },
  { key: 'mistake', title: (p) => `Three mistakes with ${p.keyword}`, text: (p) => `Three mistakes with ${p.keyword} that we see again and again:\n\n1. [add: mistake and what it costs]\n2. [add: second mistake]\n3. [add: third mistake]\n\nThe good news: all three can be avoided. [add: how]` },
  { key: 'behind', title: () => 'Behind the scenes: how we work', text: (p) => `How does it look when ${p.company} starts a new project?\n\nDay 1: [add]\nWeek 1: [add]\nAt the end: ${p.value}.\n\nAsk us anything about it.` },
  { key: 'checklist', title: (p) => `A short checklist: ${p.keyword}`, text: (p) => `Save this checklist for ${p.keyword}:\n\n- [add: point 1]\n- [add: point 2]\n- [add: point 3]\n- [add: point 4]\n\nMissing something? Tell us in the comments.` },
  { key: 'why', title: () => 'Why we do this work', text: (p) => `${p.company[0].toUpperCase()}${p.company.slice(1)} exists for one reason: ${p.value}.\n\nIt began like this: [add: two sentences about the beginning].\n\nToday we work for ${p.audience}, and what we enjoy most is [add].` },
  { key: 'myth', title: (p) => `What is not true about ${p.keyword}`, text: (p) => `"[add: something many people believe about it]"\n\nWe hear this often. In truth: [add: what is right and why].\n\nWhat did you believe before you knew better?` },
];
const tag = (word) => `#${word.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join('')}`;

export function ideasFor({ profile, ideal }) {
  const lower = (text) => text.replace(/[.!\s]+$/, '');
  const p = {
    company: profile.company_name || 'our company', offer: lower(profile.offer) || '[add: what you offer]', value: lower(profile.value_proposition.split('\n')[0]) || '[add: what your customers gain]',
    audience: ideal.industries[0] ? `customers in the field "${ideal.industries[0]}"` : 'our customers', keyword: ideal.keywords[0] || ideal.industries[0] || lower(profile.offer) || '[add: your subject]',
  };
  const tags = [...new Set([...ideal.industries, ...ideal.keywords].slice(0, 4).map(tag).filter((t) => t.length > 2 && t.length < 40))].join(' ');
  return TOPICS.map((topic, i) => {
    const keyword = ideal.keywords.length ? ideal.keywords[i % ideal.keywords.length] : p.keyword;
    const values = { ...p, keyword };
    return { key: topic.key, topic: topic.title(values).slice(0, 300), text: `${topic.text(values)}${tags ? `\n\n${tags}` : ''}` };
  });
}
