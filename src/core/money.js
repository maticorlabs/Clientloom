/** Amounts are whole numbers in the smallest unit of the currency; quantities are thousandths. */
export const digitsOf = (currency) => {
  try { return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits; } catch { return 2; }
};

/** Exact division with rounding half away from zero. */
function divide(a, b) {
  const negative = a < 0n;
  const x = negative ? -a : a;
  const q = (x * 2n + b) / (b * 2n);
  return Number(negative ? -q : q);
}
export const lineTotal = (quantityMilli, priceMinor) => divide(BigInt(quantityMilli) * BigInt(priceMinor), 1000n);

/** Net, tax by rate and total. Tax is calculated from the sum of each rate, as usual on invoices. */
export function totals(items) {
  const byRate = new Map();
  for (const item of items) byRate.set(item.tax_bp, (byRate.get(item.tax_bp) ?? 0) + lineTotal(item.quantity_milli, item.price_minor));
  const taxes = [...byRate].sort(([a], [b]) => a - b).map(([tax_bp, net]) => ({ tax_bp, net, tax: divide(BigInt(net) * BigInt(tax_bp), 10_000n) }));
  const net = taxes.reduce((sum, t) => sum + t.net, 0);
  const tax = taxes.reduce((sum, t) => sum + t.tax, 0);
  return { net, taxes, tax, total: net + tax };
}

export function formatMoney(minor, currency, locale = 'en-GB') {
  return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(`${minor}e-${digitsOf(currency)}`);
}
export const formatMilli = (milli, locale = 'en-GB') => new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(`${milli}e-3`);
export const formatRate = (bp, locale = 'en-GB') => `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(`${bp}e-2`)} %`;
