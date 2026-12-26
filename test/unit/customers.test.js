import test from 'node:test';
import assert from 'node:assert/strict';
import { countryCode, countryName } from '../../src/core/countries.js';
import { domainOf, websiteOf } from '../../src/modules/companies.js';
import { almostEqual } from '../../src/modules/duplicates.js';
import { isRole, levelOf } from '../../src/modules/roles.js';
import { mentions, scoreCompany } from '../../src/modules/scoring.js';
import { suggestMapping } from '../../src/modules/transfer.js';

test('the role tells who decides', () => {
  const expected = {
    leader: ['CEO', 'Co-Founder & CTO', 'Managing Director', 'Owner', 'Geschäftsführerin', 'Geschäftsführer', 'Inhaber', 'President', 'Managing Partner', 'Chief Financial Officer', 'Vorstandsvorsitzender', 'Gérant', 'Gründerin'],
    manager: ['Head of Purchasing', 'Marketing Manager', 'Vice President Sales', 'VP Engineering', 'Leiterin Einkauf', 'Vertriebsleiter', 'IT Director', 'Teamleiterin', 'Deputy Managing Director', 'Prokurist'],
    other: ['', 'Dentist', 'Assistant to the CEO', 'Executive Assistant', 'Product Owner', 'Intern Management', 'HR Business Partner', 'Principal Engineer', 'Zahnärztin', 'Unpresidented'],
  };
  for (const [level, roles] of Object.entries(expected)) for (const role of roles) assert.equal(levelOf(role), level, role);
  for (const role of ['Zahnärztin', 'Head of Sales', 'Senior Consultant', 'Ärztin']) assert.ok(isRole(role), role);
  for (const text of ['Our story', 'Contact us today. We lead.', 'anna@firm.example', 'Berlin', 'Call 0301234']) assert.ok(!isRole(text), text);
});

test('countries are recognised in several languages', () => {
  for (const [name, code] of [['Germany', 'DE'], ['Deutschland', 'DE'], ['de', 'DE'], ['Allemagne', 'DE'], ['USA', 'US'], ['UK', 'GB'], ['United Kingdom', 'GB'], ['Österreich', 'AT'], ['Atlantis', ''], ['', ''], ['ZZ', '']]) assert.equal(countryCode(name), code, name);
  assert.equal(countryName('FR'), 'France');
});

test('websites and domains', () => {
  assert.equal(websiteOf('Firm.example'), 'https://firm.example/');
  assert.equal(websiteOf('firm.example:8080/x'), 'https://firm.example:8080/x');
  assert.equal(websiteOf('javascript:alert(1)'), '');
  assert.equal(domainOf('https://www.Firm.example/about'), 'firm.example');
  assert.equal(domainOf('nonsense'), null);
});

test('words are found as words', () => {
  assert.ok(mentions('We help dentists in Köln', 'dentist'));
  assert.ok(mentions('We help dentists in Köln', 'Koln'));
  assert.ok(!mentions('A new article', 'art'));
  assert.ok(!mentions('student', 'dent'));
  assert.ok(mentions('提供软件开发服务', '软件'));
  assert.ok(!mentions('anything', ' - '));
});

test('the reasons add up to the score and stay below 100', () => {
  const ideal = { industries: ['dental'], places: ['Germany'], keywords: ['implant', 'prophylaxis', 'x-ray'], signals: ['receptionist'] };
  const full = scoreCompany({
    company: { industry: 'Dental practice', description: 'Implants, prophylaxis and x-ray', city: 'Köln', country: 'DE', address: '' },
    contacts: [{ kind: 'person', level: 'leader', email: 'a@b.example', legal_basis: 'undecided' }],
    facts: [{ kind: 'signal', value: 'Job opening: Receptionist' }],
  }, ideal);
  assert.equal(full.score, 100);
  assert.equal(full.reasons.reduce((n, r) => n + r.points, 0), 100);
  const objected = scoreCompany({ company: { industry: '', description: '', city: '', country: '', address: '' }, contacts: [{ kind: 'person', level: 'leader', email: 'a@b.example', legal_basis: 'none' }], facts: [] }, ideal);
  assert.deepEqual(objected, { score: 0, reasons: [] });
});

test('similar names, but not numbered branches', () => {
  assert.ok(almostEqual('weber dental', 'weber dentel'));
  assert.ok(almostEqual('weber dental', 'weber dentall'));
  assert.ok(!almostEqual('acme north 1', 'acme north 2'));
  assert.ok(!almostEqual('acme', 'acne'));
  assert.ok(!almostEqual('weber dental', 'weber rental x'));
});

test('columns are assigned by their headings', () => {
  assert.deepEqual(suggestMapping(['Firma', 'E-Mail', 'Vorname', 'Nachname', 'Something']), { company_name: 0, email: 1, first_name: 2, last_name: 3 });
  assert.deepEqual(suggestMapping(['Name', 'Name']), { full_name: 0 });
});
