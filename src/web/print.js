import { formatMilli, formatMoney, formatRate } from '../core/money.js';
import { escapeHtml } from '../core/text.js';

const lines = (text) => escapeHtml(text).replace(/\n/g, '<br>');
const day = (iso) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

/** The proposal as a page for printing or for "save as PDF". All values are escaped. */
export function proposalPage(p, profile) {
  const money = (minor) => escapeHtml(formatMoney(minor, p.currency));
  const contact = [profile.sender_name, profile.sender_email, profile.website].filter(Boolean).map(escapeHtml).join('<br>');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Proposal ${escapeHtml(p.number)}</title><link rel="stylesheet" href="/print.css"></head>
<body>
<div class="bar"><button type="button" id="print">Print or save as PDF</button>${p.status === 'draft' ? '<span>This proposal is a draft. Mark it as sent when the customer has received it.</span>' : ''}${profile.company_name && profile.postal_address ? '' : '<span>Your company name or postal address is missing. Add it under Settings.</span>'}</div>
<main>
<header><div class="sender"><strong>${escapeHtml(profile.company_name)}</strong><br>${lines(profile.postal_address)}</div><div class="contact">${contact}</div></header>
<address>${lines(p.recipient)}</address>
<h1>Proposal ${escapeHtml(p.number)}</h1>
<dl><div><dt>Date</dt><dd>${day(p.issued_on)}</dd></div><div><dt>Valid until</dt><dd>${day(p.valid_until)}</dd></div></dl>
${p.intro ? `<p>${lines(p.intro)}</p>` : ''}
<table><thead><tr><th scope="col">No.</th><th scope="col">Description</th><th scope="col" class="n">Quantity</th><th scope="col" class="n">Price</th><th scope="col" class="n">Tax</th><th scope="col" class="n">Amount</th></tr></thead>
<tbody>${p.items.map((i) => `<tr><td>${i.position}</td><td>${lines(i.text)}</td><td class="n">${formatMilli(i.quantity_milli)}</td><td class="n">${money(i.price_minor)}</td><td class="n">${formatRate(i.tax_bp)}</td><td class="n">${money(i.total_minor)}</td></tr>`).join('')}</tbody>
<tfoot><tr><th scope="row" colspan="5">Net</th><td class="n">${money(p.net)}</td></tr>
${p.taxes.filter((t) => t.tax_bp > 0).map((t) => `<tr><th scope="row" colspan="5">Tax ${formatRate(t.tax_bp)} on ${money(t.net)}</th><td class="n">${money(t.tax)}</td></tr>`).join('')}
<tr class="total"><th scope="row" colspan="5">Total</th><td class="n">${money(p.total)}</td></tr></tfoot></table>
${p.closing ? `<p>${lines(p.closing)}</p>` : ''}
</main><script src="/js/print.js" type="module"></script></body></html>`;
}
