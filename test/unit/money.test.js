import test from 'node:test';
import assert from 'node:assert/strict';
import { digitsOf, formatMilli, formatMoney, formatRate, lineTotal, totals } from '../../src/core/money.js';

test('amounts are exact to the cent', () => {
  assert.equal(lineTotal(1500, 333), 500); // 499.5
  assert.equal(lineTotal(1500, -333), -500);
  assert.equal(lineTotal(333, 100), 33);
  assert.equal(lineTotal(1_000_000_000, 10_000_000_000), 10_000_000_000_000_000);
  // 3 x 0.10 with 19 %: a sum of rounded single taxes would be 0.06.
  assert.deepEqual(totals(Array(3).fill({ quantity_milli: 1000, price_minor: 10, tax_bp: 1900 })), { net: 30, taxes: [{ tax_bp: 1900, net: 30, tax: 6 }], tax: 6, total: 36 });
  const mixed = totals([{ quantity_milli: 2500, price_minor: 8999, tax_bp: 1900 }, { quantity_milli: 1000, price_minor: 5000, tax_bp: 700 }, { quantity_milli: 1000, price_minor: -1000, tax_bp: 1900 }]);
  assert.deepEqual(mixed, { net: 26498, taxes: [{ tax_bp: 700, net: 5000, tax: 350 }, { tax_bp: 1900, net: 21498, tax: 4085 }], tax: 4435, total: 30933 });
});

test('formats follow the currency', () => {
  assert.equal(digitsOf('JPY'), 0);
  assert.equal(formatMoney(123456, 'EUR'), '€1,234.56');
  assert.equal(formatMoney(-5, 'EUR'), '-€0.05');
  assert.match(formatMoney(1234, 'JPY'), /1,234$/);
  assert.equal(formatMilli(2500), '2.5');
  assert.equal(formatRate(1925), '19.25 %');
});
