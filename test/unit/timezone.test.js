import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, isDate, isTime, isValidZone, isWindowOpen, localDate, nextWindowOpen, startOfLocalDay, weekdayOf, zonedToUtc } from '../../src/core/timezone.js';

const at = (text) => Date.parse(text);
const out = (ms) => new Date(ms).toISOString();
const week = { days: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' };

test('converts local time in winter and summer', () => {
  assert.equal(out(zonedToUtc('2026-01-15', '09:00', 'Europe/Berlin')), '2026-01-15T08:00:00.000Z');
  assert.equal(out(zonedToUtc('2026-07-15', '09:00', 'Europe/Berlin')), '2026-07-15T07:00:00.000Z');
  assert.equal(out(zonedToUtc('2026-07-15', '09:00', 'America/New_York')), '2026-07-15T13:00:00.000Z');
  assert.equal(out(zonedToUtc('2026-07-15', '09:00', 'Asia/Kolkata')), '2026-07-15T03:30:00.000Z');
});

test('a time skipped in spring moves forward', () => {
  assert.equal(out(zonedToUtc('2026-03-29', '02:30', 'Europe/Berlin')), '2026-03-29T01:30:00.000Z');
  assert.equal(out(zonedToUtc('2026-03-08', '02:30', 'America/New_York')), '2026-03-08T07:30:00.000Z');
  assert.equal(out(zonedToUtc('2026-03-29', '03:00', 'Europe/Berlin')), '2026-03-29T01:00:00.000Z');
});

test('a time that exists twice in autumn means the first one', () => {
  assert.equal(out(zonedToUtc('2026-10-25', '02:30', 'Europe/Berlin')), '2026-10-25T00:30:00.000Z');
  assert.equal(out(zonedToUtc('2026-11-01', '01:30', 'America/New_York')), '2026-11-01T05:30:00.000Z');
});

test('the window follows the clock on both sides of a change', () => {
  const zone = 'Europe/Berlin';
  const daily = { days: [1, 2, 3, 4, 5, 6, 7], start: '09:00', end: '17:00' };
  assert.equal(isWindowOpen(daily, at('2026-03-28T07:59:59Z'), zone), false);
  assert.equal(isWindowOpen(daily, at('2026-03-28T08:00:00Z'), zone), true);
  assert.equal(isWindowOpen(daily, at('2026-03-29T06:59:59Z'), zone), false);
  assert.equal(isWindowOpen(daily, at('2026-03-29T07:00:00Z'), zone), true);
  assert.equal(isWindowOpen(daily, at('2026-03-29T15:00:00Z'), zone), false);
  assert.equal(isWindowOpen(daily, at('2026-10-25T07:30:00Z'), zone), false);
  assert.equal(isWindowOpen(daily, at('2026-10-25T08:00:00Z'), zone), true);
});

test('finds the next opening over a weekend and a clock change', () => {
  const zone = 'Europe/Berlin';
  assert.equal(out(nextWindowOpen(week, at('2026-03-27T17:00:00Z'), zone)), '2026-03-30T07:00:00.000Z');
  const inside = at('2026-03-30T10:00:00Z');
  assert.equal(nextWindowOpen(week, inside, zone), inside);
  assert.equal(nextWindowOpen({ ...week, days: [] }, inside, zone), null);
  assert.equal(out(nextWindowOpen({ days: [1], start: '09:00', end: '10:00' }, at('2026-03-30T08:00:00Z'), zone)), '2026-04-06T07:00:00.000Z');
});

test('24:00 closes the window at midnight', () => {
  const all = { days: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '24:00' };
  for (const moment of ['2026-10-25T00:30:00Z', '2026-10-25T01:30:00Z', '2026-10-25T22:59:59Z', '2026-03-29T01:00:00Z']) assert.equal(isWindowOpen(all, at(moment), 'Europe/Berlin'), true, moment);
});

test('days and checks', () => {
  assert.equal(localDate(at('2026-12-31T23:30:00Z'), 'Europe/Berlin'), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
  assert.equal(weekdayOf('2026-03-29'), 7);
  assert.equal(out(startOfLocalDay(at('2026-03-29T20:00:00Z'), 'Europe/Berlin')), '2026-03-28T23:00:00.000Z');
  assert.ok(isDate('2028-02-29'));
  assert.ok(!isDate('2026-02-29'));
  assert.ok(!isDate('2026-2-9'));
  assert.ok(isTime('23:59') && !isTime('24:00') && !isTime('9:00'));
  assert.ok(isValidZone('Europe/Berlin') && !isValidZone('Europe/Nowhere') && !isValidZone('') && !isValidZone('+02:00'));
});
