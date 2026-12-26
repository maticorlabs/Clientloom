import { chromium } from 'playwright-core';
import { PASSWORD } from './helpers.js';

let shared;
/** Microsoft Edge without a window; one for all tests of a file. Nothing is downloaded. */
export function browser() {
  shared ??= chromium.launch({ channel: 'msedge' });
  return shared;
}
export const closeBrowser = async () => { if (shared) await (await shared).close(); shared = undefined; };

/**
 * A page with its own cookies. Everything that a person would call broken is collected: errors
 * in the console, exceptions, and requests to anything except this program.
 */
export async function visitor(t, url, { width = 1280, height = 900, theme = 'light', clock } = {}) {
  const context = await (await browser()).newContext({ viewport: { width, height }, colorScheme: theme, reducedMotion: 'reduce' });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  if (clock) await page.clock.setFixedTime(clock.now());
  const problems = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/status of (400|401|403|404|409|422)/.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('request', (request) => { if (!request.url().startsWith(url) && !request.url().startsWith('blob:')) problems.push(`request to ${request.url()}`); });
  const go = async (hash) => {
    if (page.url() === `${url}/${hash}`) await page.reload(); else await page.goto(`${url}/${hash}`);
    await ready();
  };
  /** The page that belongs to the address is drawn. */
  const ready = () => page.waitForFunction(() => document.querySelector('#main')?.dataset.shown === location.hash);
  const signIn = async (email) => {
    await page.goto(url);
    await page.getByLabel('E-mail address').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForSelector('#nav');
  };
  const says = (text) => page.getByText(text).filter({ visible: true }).first().waitFor();
  return { page, context, problems, go, ready, signIn, says };
}

/** Runs in the page: what is wrong with it for people who see little, use a phone or a keyboard. */
export function faults() {
  const found = [];
  const over = document.documentElement.scrollWidth - innerWidth;
  if (over > 0) found.push(`${over} px wider than the window`);
  const visible = (e) => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && e.getClientRects().length > 0;
  const name = (e) => (e.getAttribute('aria-label') || [...(e.labels ?? [])].map((l) => l.textContent).join(' ') || e.textContent || e.title).trim();
  for (const e of document.querySelectorAll('a[href], button, input, select, textarea, summary')) if (visible(e) && !name(e)) found.push(`no name: ${e.outerHTML.slice(0, 120)}`);
  const ids = [...document.querySelectorAll('[id]')].map((e) => e.id);
  for (const id of new Set(ids)) if (ids.filter((x) => x === id).length > 1) found.push(`id twice: ${id}`);
  if (document.querySelectorAll('h1').length !== 1) found.push('not exactly one main heading');
  if (innerWidth < 640) for (const e of document.querySelectorAll('button, select, input:not([type=checkbox])')) if (visible(e) && e.getBoundingClientRect().height < 24) found.push(`too small to touch: ${name(e)}`);

  const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (color) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = color; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const over2 = (top, under) => top.slice(0, 3).map((v, i) => v * top[3] + under[i] * (1 - top[3]));
  const light = (c) => { const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const background = (e) => { const layers = []; for (let x = e; x; x = x.parentElement) { const c = rgba(getComputedStyle(x).backgroundColor); if (c[3] > 0) layers.push(c); if (c[3] === 1) break; } return layers.reverse().reduce((under, c) => over2(c, under), [255, 255, 255]); };
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const e = walker.currentNode.parentElement;
    if (!walker.currentNode.data.trim() || seen.has(e) || !visible(e) || e.closest(':disabled, script, style, option, .sr, .skip')) continue;
    seen.add(e);
    const style = getComputedStyle(e);
    const back = background(e);
    const [a, b] = [light(over2(rgba(style.color), back)), light(back)].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    const large = parseFloat(style.fontSize) >= 24 || (parseFloat(style.fontSize) >= 18.66 && Number(style.fontWeight) >= 700);
    if (ratio < (large ? 3 : 4.5)) found.push(`contrast ${ratio.toFixed(2)}: ${walker.currentNode.data.trim().slice(0, 40)}`);
  }
  return found;
}
