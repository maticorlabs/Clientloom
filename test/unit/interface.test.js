import test from 'node:test';
import assert from 'node:assert/strict';
import { countryList, countryName, decimalText, fromField, general, parseDecimal, share, toField, when } from '../../public/js/format.js';
import { axisFor } from '../../public/js/charts.js';
import { countryName as serverName } from '../../src/core/countries.js';

test('amounts are read as people write them, unclear ones are refused', () => {
  const cases = { '1234': 123400, '1234.5': 123450, '1,234.50': 123450, '1.234,50': 123450, "1'234.50": 123450, '1 234,5': 123450, '1.234': 123400, '1,234,567': 123456700, '0,99': 99, ',5': 50, '-12.30': -1230, '0': 0 };
  for (const [text, value] of Object.entries(cases)) assert.equal(parseDecimal(text, 2), value, text);
  for (const text of ['', 'abc', '1.2.3', '12,3456', '1,23.45', '1.234,567', '--5', '1e5', '12 EUR', '99999999999999999']) assert.ok(Number.isNaN(parseDecimal(text, 2)), text);
  assert.equal(parseDecimal('1500', 0), 1500);
  assert.equal(parseDecimal('1,500', 0), 1500);
  assert.equal(parseDecimal('1.500', 3, { grouping: false }), 1500, 'a quantity has no grouping');
  assert.equal(parseDecimal('0,25', 3, { grouping: false }), 250);
  assert.equal(parseDecimal('19,5', 2, { grouping: false }), 1950);
  for (const value of [0, 5, 99, 123450, -1230]) assert.equal(parseDecimal(decimalText(value, 2), 2), value);
  assert.equal(decimalText(1500, 0), '1500');
});

test('fields for times use the time zone of the program', () => {
  general.time_zone = 'Europe/Berlin';
  assert.equal(fromField('2026-07-01T09:30'), '2026-07-01T07:30:00.000Z');
  assert.equal(fromField('2026-12-01T09:30'), '2026-12-01T08:30:00.000Z');
  assert.equal(toField('2026-07-01T22:30:00.000Z'), '2026-07-02T00:30');
  assert.equal(fromField(''), null);
  assert.equal(fromField(toField('2026-10-25T03:15:00.000Z')), '2026-10-25T03:15:00.000Z');
  const now = Date.parse('2026-07-01T22:30:00Z');
  assert.equal(when('2026-07-01T21:30:00Z', now), 'yesterday, 23:30');
  assert.equal(when('2026-07-02T10:00:00Z', now), 'today, 12:00');
  assert.equal(when('2026-08-02T10:00:00Z', now), '2 Aug 2026, 12:00');
});

test('countries of the interface are known to the program', () => {
  assert.ok(countryList().length > 230);
  for (const { code, name } of countryList()) assert.equal(serverName(code), name);
  assert.equal(countryName('DE'), 'Germany');
  assert.equal(share({ part: 1, of: 0 }), '–');
  assert.equal(share({ part: 1, of: 3 }), '33 %');
});

test('charts get an axis with whole, round numbers that covers every value', () => {
  assert.deepEqual(axisFor(0), [0, 1]);
  assert.deepEqual(axisFor(1), [0, 1]);
  assert.deepEqual(axisFor(3), [0, 1, 2, 3]);
  assert.deepEqual(axisFor(9), [0, 5, 10]);
  for (const max of [2, 7, 41, 99, 130, 999, 4321]) {
    const ticks = axisFor(max);
    assert.ok(ticks.at(-1) >= max && ticks.length <= 6 && ticks.every(Number.isInteger), `${max}: ${ticks}`);
  }
});
