import { h, replace } from './dom.js';
import { number } from './format.js';

/** Clean steps for an axis: 0 to at least the highest value, at most four intervals, whole numbers. */
export function axisFor(max) {
  if (max <= 0) return [0, 1];
  let step = 1;
  for (let factor = 1; max / step > 4; factor *= 10) for (const s of [1, 2, 5]) { step = s * factor; if (max / step <= 4) break; }
  const ticks = [];
  for (let v = 0; v < max + step; v += step) ticks.push(v);
  return ticks;
}

/**
 * Columns over time for one series. The values are also in the table that belongs to the chart;
 * the pointer or the arrow keys show them one by one.
 */
export function columns({ title, items, labelOf, endOf = labelOf, valueOf, unit }) {
  const ticks = axisFor(Math.max(0, ...items.map(valueOf)));
  const top = ticks.at(-1);
  const tip = h('div', { class: 'tip', hidden: true, role: 'status' });
  const bands = items.map((item) => {
    const mark = h('span', { class: 'mark' });
    mark.style.height = `${(valueOf(item) / top) * 100}%`;
    return h('div', { class: 'band' }, mark);
  });
  let at = -1;
  const show = (i) => {
    bands[at]?.classList.remove('on');
    at = i;
    tip.hidden = i < 0;
    if (i < 0) return;
    bands[i].classList.add('on');
    replace(tip, h('strong', `${number(valueOf(items[i]))} ${unit}`), h('span', { class: 'muted' }, labelOf(items[i])));
    const share = (i + 0.5) / items.length;
    tip.style.left = `${share * 100}%`;
    tip.dataset.side = share < 0.25 ? 'left' : share > 0.75 ? 'right' : 'middle';
  };
  bands.forEach((band, i) => band.addEventListener('pointerenter', () => show(i)));
  const plot = h('div', { class: 'plot', tabindex: '0', role: 'group', 'aria-label': `${title}. Use the arrow keys to read the values.`, on: { pointerleave: () => show(-1), blur: () => show(-1), focus: () => { if (at < 0) show(items.length - 1); }, keydown: (event) => {
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    show(Math.max(0, Math.min(items.length - 1, next)));
  } } }, ticks.map((v) => { const line = h('div', { class: 'grid', 'aria-hidden': 'true' }, h('span', number(v))); line.style.bottom = `${(v / top) * 100}%`; return line; }), h('div', { class: 'bands' }, bands), tip);
  const first = endOf(items[0]);
  const last = endOf(items.at(-1));
  return h('figure', { class: 'chart' }, h('figcaption', title), plot, h('div', { class: 'ends', 'aria-hidden': 'true' }, h('span', first), items.length > 1 && h('span', last)));
}

/** Horizontal bars for the steps of a path, each with its number. */
export function path(steps) {
  const most = Math.max(1, ...steps.map((s) => s.count));
  return h('ol', { class: 'path' }, steps.map((s) => {
    const mark = h('span', { class: 'mark' });
    mark.style.width = `${(s.count / most) * 100}%`;
    return h('li', h('span', { class: 'name' }, s.label), h('span', { class: 'track', 'aria-hidden': 'true' }, mark), h('strong', number(s.count)));
  }));
}
