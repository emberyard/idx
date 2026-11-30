#!/usr/bin/env node
/**
 * Renders the overflow fixtures in a real browser and fails when text paints
 * outside its box, two sibling runs overlap, or the page scrolls sideways.
 *
 *   node apps/renderer/scripts/overflow-guard.mjs
 *
 * OVERFLOW_SHOTS  directory for pictures of the owner table (optional)
 * OVERFLOW_LABEL  file prefix for those pictures (default: run)
 * OVERFLOW_APPS   comma list: renderer, phone (default: both)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../../..');
const chrome = process.env.OVERFLOW_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const shots = process.env.OVERFLOW_SHOTS ?? '';
const label = process.env.OVERFLOW_LABEL ?? 'run';
const widths = [320, 480, 720, 1200, 2560];
const apps = (process.env.OVERFLOW_APPS ?? 'renderer,phone').split(',').map((s) => s.trim()).filter(Boolean);
const ports = { renderer: 8791, phone: 8792 };

function tokensReady() {
  const css = join(repo, 'packages/tokens/dist/tokens.css');
  if (existsSync(css)) return;
  execFileSync('node', ['--experimental-strip-types', 'src/build.ts'], { cwd: join(repo, 'packages/tokens'), stdio: 'inherit' });
}

async function serve(app) {
  const server = await createServer({
    configFile: join(repo, 'apps', app, 'vite.config.ts'),
    root: join(repo, 'apps', app),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: ports[app], strictPort: false, hmr: false },
  });
  await server.listen();
  const addr = server.httpServer?.address();
  const port = typeof addr === 'object' && addr ? addr.port : ports[app];
  return { server, url: `http://127.0.0.1:${port}/overflow.html` };
}

/** In-page measurement. Must not close over anything outside this function. */
function audit() {
  const GAP = 3;
  const failures = [];
  const open = [];
  const seen = new Set();
  const push = (item) => {
    const key = `${item.kind}|${item.fixture}|${item.detail}`;
    if (seen.has(key)) return;
    seen.add(key);
    const owned = item.owned;
    const row = { fixture: item.fixture, kind: item.kind, detail: item.detail };
    if (owned) open.push({ ...row, owned });
    else failures.push(row);
  };
  const fixtureOf = (node) => {
    const el = node instanceof Element ? node : node.parentElement;
    return el?.closest('[data-fixture]')?.getAttribute('data-fixture') ?? 'page';
  };
  const ownedOf = (node) => {
    const el = node instanceof Element ? node : node.parentElement;
    return el?.closest('[data-audit-owned]')?.getAttribute('data-audit-owned') ?? '';
  };
  const hoverOwned = (node) => {
    const el = node instanceof Element ? node : node.parentElement;
    if (!el) return '';
    if (el.closest('[data-copy-link], [data-other-way]')) return 'linkicons';
    if (typeof el.querySelector === 'function' && el.querySelector('[data-copy-link], [data-other-way]')) return 'linkicons';
    return '';
  };
  const isFixed = (el) => getComputedStyle(el).position === 'fixed';
  const underFixed = (node, stop) => {
    let el = node instanceof Element ? node : node.parentElement;
    while (el && el !== stop && el !== document.documentElement) {
      if (getComputedStyle(el).position === 'fixed') return true;
      el = el.parentElement;
    }
    return false;
  };
  const hidden = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return true;
    const op = Number.parseFloat(cs.opacity);
    return Number.isFinite(op) && op < 0.05;
  };
  const limitsOf = (node) => {
    const out = [];
    let el = node instanceof Element ? node : node.parentElement;
    while (el && el !== document.documentElement) {
      const cs = getComputedStyle(el);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') out.push(el.getBoundingClientRect());
      el = el.parentElement;
    }
    return out;
  };
  const clip = (rect, limits) => {
    let r = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
    for (const b of limits) {
      r = { left: Math.max(r.left, b.left), top: Math.max(r.top, b.top), right: Math.min(r.right, b.right), bottom: Math.min(r.bottom, b.bottom) };
      if (r.right - r.left < 1 || r.bottom - r.top < 1) return null;
    }
    return r;
  };
  const rangeRects = (node) => {
    if (!node.textContent || !node.textContent.trim()) return [];
    const range = document.createRange();
    range.selectNodeContents(node);
    const limits = limitsOf(node);
    const out = [];
    for (const rect of range.getClientRects()) {
      const next = clip(rect, limits);
      if (next && next.right - next.left > 1 && next.bottom - next.top > 1) out.push(next);
    }
    return out;
  };
  const paintRects = (el) => {
    if (hidden(el) || el.closest('svg')) return [];
    const out = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n = walker.nextNode();
    while (n) {
      if (!underFixed(n, el)) out.push(...rangeRects(n));
      n = walker.nextNode();
    }
    for (const box of el.querySelectorAll('svg, img, button, [data-smart-mark]')) {
      if (!(box instanceof Element) || hidden(box) || underFixed(box, el)) continue;
      const next = clip(box.getBoundingClientRect(), limitsOf(box));
      if (next && next.right - next.left > 1 && next.bottom - next.top > 1) out.push(next);
    }
    return out;
  };
  const hits = (a, b) => {
    const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return x > GAP && y > GAP;
  };
  const contentPast = (el) => {
    const box = el.getBoundingClientRect();
    const over = (rect) => !!rect && rect.right - rect.left > 1 && rect.bottom - rect.top > 1 && (rect.right > box.right + GAP || rect.left < box.left - GAP);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n = walker.nextNode();
    while (n) {
      if (n.parentElement?.closest('[data-copy-link], [data-other-way]')) { n = walker.nextNode(); continue; }
      for (const rect of rangeRects(n)) if (over(rect)) return true;
      n = walker.nextNode();
    }
    for (const boxEl of el.querySelectorAll('img, svg, button, [data-smart-mark]')) {
      if (!(boxEl instanceof Element) || hidden(boxEl) || underFixed(boxEl, el)) continue;
      if (boxEl.closest('[data-copy-link], [data-other-way]')) continue;
      if (over(clip(boxEl.getBoundingClientRect(), limitsOf(boxEl)))) return true;
    }
    return false;
  };
  const spills = (el) => {
    if (!(el instanceof HTMLElement) || el.clientWidth < 2 || hidden(el)) return;
    const cs = getComputedStyle(el);
    if (cs.overflowX !== 'visible') return;
    const display = cs.display;
    if (display === 'inline' || display === 'contents' || display.startsWith('table-row') || display === 'table-column') return;
    if (el.closest('svg')) return;
    if (el.scrollWidth <= el.clientWidth + 2) return;
    const detail = `${el.tagName.toLowerCase()}${el.getAttribute('data-fixture') ? '' : ''} scroll ${el.scrollWidth} > box ${el.clientWidth}`;
    if (!contentPast(el)) {
      // Ink fits. Hover icons after a link sit outside the line; that overlap belongs to the link-icon fix.
      // A table cell can also report a few pixels of scrollWidth with the text still inside the border box.
      if (hoverOwned(el)) push({ kind: 'spill', fixture: fixtureOf(el), owned: 'linkicons', detail });
      else if (el.scrollWidth > el.clientWidth + 48) push({ kind: 'spill', fixture: fixtureOf(el), owned: ownedOf(el), detail });
      return;
    }
    push({ kind: 'spill', fixture: fixtureOf(el), owned: ownedOf(el), detail });
  };
  document.querySelectorAll('[data-fixture-error]').forEach((el) => {
    push({ kind: 'render', fixture: el.getAttribute('data-fixture-error') ?? 'page', owned: '', detail: (el.textContent ?? '').slice(0, 180) });
  });
  const root = document.querySelector('[data-overflow-pane]') ?? document.body;
  const all = [root, ...root.querySelectorAll('*')];
  for (const el of all) {
    if (!(el instanceof Element) || hidden(el)) continue;
    spills(el);
    const items = [];
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const rects = rangeRects(child);
        if (rects.length) items.push({ rects, owned: ownedOf(el) });
      } else if (child.nodeType === Node.ELEMENT_NODE && child instanceof Element && !hidden(child) && !isFixed(child)) {
        const rects = paintRects(child);
        if (rects.length) items.push({ rects, owned: ownedOf(child) || hoverOwned(child) });
      }
    }
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        let bad = false;
        for (const ra of a.rects) {
          for (const rb of b.rects) {
            if (hits(ra, rb)) { bad = true; break; }
          }
          if (bad) break;
        }
        if (!bad) continue;
        push({
          kind: 'intersect',
          fixture: fixtureOf(el),
          owned: a.owned || b.owned,
          detail: `${el.tagName.toLowerCase()} siblings overlap`,
        });
        break;
      }
    }
  }
  const pageBox = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > pageBox + 2 || document.body.scrollWidth > pageBox + 2) {
    push({
      kind: 'page',
      fixture: 'page',
      owned: '',
      detail: `page scroll ${Math.max(document.documentElement.scrollWidth, document.body.scrollWidth)} > ${pageBox}`,
    });
  }
  const cell = document.querySelector('[data-fixture="owner-table"] td, [data-fixture="owner-table"] .md-table td');
  const sample = cell instanceof HTMLElement ? {
    whiteSpace: getComputedStyle(cell).whiteSpace,
    overflowWrap: getComputedStyle(cell).overflowWrap,
    width: Math.round(cell.getBoundingClientRect().width),
    scrollWidth: cell.scrollWidth,
    text: (cell.textContent ?? '').slice(0, 80),
  } : null;
  return { failures: failures.slice(0, 40), open: open.slice(0, 20), sample, truncated: failures.length > 40 };
}

async function main() {
  const started = Date.now();
  tokensReady();
  const servers = [];
  for (const app of apps) servers.push({ app, ...(await serve(app)) });
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage();
  const report = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => consoleErrors.push(String(err)));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (text.startsWith('Failed to load resource')) return;
    consoleErrors.push(text);
  });
  page.on('response', (res) => {
    if (res.status() < 400) return;
    const url = res.url();
    if (url.endsWith('/favicon.ico')) return;
    consoleErrors.push(`${res.status()} ${url}`);
  });
  let failed = false;
  try {
    for (const { app, url } of servers) {
      for (const width of widths) {
        consoleErrors.length = 0;
        await page.setViewportSize({ width, height: width >= 2560 ? 1440 : 900 });
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForSelector('html[data-overflow-ready]', { timeout: 25_000 });
        await page.waitForFunction(() => (document.body.innerText ?? '').includes('What we sent'), { timeout: 15_000 });
        await page.evaluate(() => document.fonts.ready);
        await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(undefined)))));
        const result = await page.evaluate(audit);
        const row = { app, width, ...result, console: consoleErrors.slice(0, 5) };
        report.push(row);
        if (result.failures.length || row.console.length) failed = true;
        if (shots && (width === 2560 || width === 480)) {
          mkdirSync(shots, { recursive: true });
          await page.evaluate(() => {
            document.querySelectorAll('[data-toast-region]').forEach((el) => { if (el instanceof HTMLElement) el.style.visibility = 'hidden'; });
          });
          const target = page.locator('[data-fixture="owner-table"]');
          await target.screenshot({ path: join(shots, `${label}-owner-${app}-${width}.png`) });
          if (width === 480 || width === 2560) await page.screenshot({ path: join(shots, `${label}-pane-${app}-${width}.png`) });
        }
      }
    }
  } finally {
    await browser.close();
    for (const s of servers) await s.server.close();
  }
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const summary = report.map((row) => {
    const bits = row.failures.map((f) => `${f.fixture}:${f.kind}`);
    const opens = row.open.map((f) => `${f.fixture}:${f.kind}`);
    return `${row.app}@${row.width} fail ${row.failures.length} [${bits.slice(0, 8).join(', ')}] open ${row.open.length} [${opens.slice(0, 4).join(', ')}] cell ${row.sample ? `${row.sample.whiteSpace}/${row.sample.overflowWrap} ${row.sample.width}px` : 'missing'}`;
  });
  const out = { seconds, failed, summary, report };
  const file = process.env.OVERFLOW_REPORT ?? '';
  if (file) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(out, null, 2));
  }
  console.log(summary.join('\n'));
  console.log(`overflow-guard: ${seconds}s ${failed ? 'FAILED' : 'clean'}`);
  if (failed) process.exit(1);
}

await main();
