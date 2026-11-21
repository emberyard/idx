#!/usr/bin/env node
/**
 * Pictures of every Storybook story from the static lab build, in dark and light.
 * Serves storybook-static itself and quits the browser when it finishes.
 *
 *   node apps/renderer/scripts/lab-shots.mjs
 */
import { createReadStream, existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = fileURLToPath(new URL('..', import.meta.url));
const root = join(here, 'storybook-static');
const out = process.env.LAB_SHOTS_DIR ?? join(root, 'shots');
const port = Number(process.env.LAB_SHOTS_PORT ?? 6017);
const viewW = Number(process.env.LAB_SHOTS_WIDTH ?? 1440);
const viewH = Number(process.env.LAB_SHOTS_HEIGHT ?? 900);
const themes = (process.env.LAB_SHOTS_THEMES ?? 'dark,light').split(',').map((t) => t.trim()).filter(Boolean);
const chrome = process.env.LAB_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

if (!existsSync(join(root, 'index.json'))) {
  console.error('lab:shots: build the lab first (pnpm --dir apps/renderer lab:build)');
  process.exit(1);
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.map': 'application/json' };

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  const file = join(root, rel === '/' ? 'index.html' : rel);
  if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
  const stream = createReadStream(file);
  stream.on('error', () => { res.writeHead(404); res.end(); });
  stream.on('open', () => { res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }); stream.pipe(res); });
});

await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
mkdirSync(out, { recursive: true });

const index = await fetch(`http://127.0.0.1:${port}/index.json`).then((r) => r.json());
const only = (process.env.LAB_SHOTS_ONLY ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const stories = Object.values(index.entries).filter((e) => e.type === 'story' && (only.length === 0 || only.some((part) => String(e.id).includes(part))));
const browser = await chromium.launch({ executablePath: chrome, headless: true });
const page = await browser.newPage({ viewport: { width: viewW, height: viewH } });

let n = 0;
try {
for (const story of stories) {
  for (const theme of themes) {
    const id = story.id;
    await page.goto(`http://127.0.0.1:${port}/iframe.html?id=${encodeURIComponent(id)}&viewMode=story&globals=theme:${theme}`, { waitUntil: 'domcontentloaded' });
    const ready = page.locator('#storybook-root');
    try {
      await ready.waitFor({ state: 'visible', timeout: 20_000 });
    } catch (err) {
      const text = await page.locator('body').innerText().catch(() => '');
      console.error(`lab:shots: ${id} ${theme} did not paint\n${text.slice(0, 1200)}`);
      throw err;
    }
    const force = await page.$('[data-force]');
    const mode = force ? await force.getAttribute('data-force') : null;
    if (mode === 'hover' || mode === 'focus-visible') {
      // A portaled dialog marks the page, and the lab iframe also has zero-size buttons. Use the first control that is actually on screen.
      const target = await page.evaluateHandle(() => {
        const list = document.querySelectorAll('[data-force] button, [data-force] input, [data-force] textarea, [data-force] label, [data-force] [data-kit="search-field"]');
        for (const el of list) {
          const box = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          if (box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && style.display !== 'none') return el;
        }
        return null;
      });
      const el = target.asElement();
      if (el) {
        if (mode === 'hover') await el.hover();
        else {
          // Chromium's ElementHandle.focus() does not match :focus-visible, and a text field hides its ring until a key moved focus.
          await page.evaluate(() => document.documentElement.setAttribute('data-focus-kbd', ''));
          await el.evaluate((node) => { if (node instanceof HTMLElement) node.focus({ focusVisible: true }); });
        }
      }
      await target.dispose();
    }
    await page.evaluate(() => new Promise((resolve) => {
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) { resolve(null); return; }
      let done = false;
      const finish = () => { if (done) return; done = true; resolve(null); };
      dialog.addEventListener('animationend', finish, { once: true });
      setTimeout(finish, 400);
    }));
    if (id.startsWith('screens')) {
      try {
        await page.waitForFunction(() => {
          const scene = document.querySelector('[data-lab-scene]');
          // A page scene says when its data is in (data-lab-ready); other scenes are ready once mounted.
          const ready = scene !== null && (!scene.hasAttribute('data-lab-ready') || scene.getAttribute('data-lab-ready') === '1');
          // Boot says "Starting IDX". An update line also says "Starting download", and that page is ready.
          return ready && !document.body.innerText.includes('Starting IDX');
        }, null, { timeout: 30_000 });
      } catch (err) {
        const text = await page.locator('body').innerText().catch(() => '');
        const readyAttr = await page.locator('[data-lab-scene]').getAttribute('data-lab-ready').catch(() => '');
        console.error(`lab:shots: ${id} ${theme} stayed on Starting, never mounted or never ready (ready=${readyAttr})\n${text.slice(0, 1200)}`);
        throw err;
      }
      // ticket 1259: the boot veil (the skeleton over the app) must leave within a second of mount. It once stayed forever over every screen
      // because an undefined motion variable voided its fade, and every picture showed the skeleton instead of the screen.
      try {
        await page.waitForFunction(() => document.querySelector('[data-boot-veil]') === null, null, { timeout: 1_000 });
      } catch {
        throw new Error(`lab:shots: ${id} ${theme}: the boot veil is still over the screen after 1 s (check that every var() in its animation is defined)`);
      }
      // the bypass colour rule: the notice is the subject. Wait until it is in the document so a late boot cannot drop it in one theme.
      if (id.includes('bypass-notice')) await page.waitForSelector('[data-bypass-notice]', { timeout: 15_000 });
      await page.waitForTimeout(200);
      // A section that shares a stored page is chosen after the dialog paints. Wait until that choice is the current row.
      const picked = id.includes('limits-empty') ? 'settings-nav-limits' : id.includes('voice-empty') ? 'settings-nav-voice' : '';
      if (picked) {
        await page.waitForFunction(
          (navId) => {
            const current = document.querySelector(`[data-testid="${navId}"]`)?.getAttribute('aria-current') === 'true';
            if (!current) return false;
            // The voice card arrives after the host answers. A title alone is a blank page.
            if (navId === 'settings-nav-voice') return document.body.innerText.includes('Dictation');
            return true;
          },
          picked,
          { timeout: 5_000 },
        );
      }
    }
    if (id.includes('model-menu') || id.includes('usage-popover') || id.includes('datetime')) await page.waitForTimeout(800);
    // Settings is a fixed dialog. A 1440×900 viewport shot hides the rest of the page.
    // Grow only the dialog and its pane scrollers so the whole page is in the picture.
    // Row truncation (overflow hidden) is left alone, so a clipped value still shows as clipped.
    const fullSettings = process.env.LAB_SHOTS_GROW !== '0' && (id.startsWith('screens-settings--') || id === 'screens--settings' || id === 'screens--appearance');
    if (fullSettings) {
      await page.waitForTimeout(800);
      if (id.endsWith('-filled') || id.endsWith('-long')) {
        await page.waitForFunction(
          () => document.querySelectorAll('[data-advanced-toggle][aria-expanded="false"]').length === 0,
          null,
          { timeout: 8_000 },
        ).catch(() => {});
      }
      const height = await page.evaluate(() => {
        // ticket 1259: Settings is the kit Dialog. Grow the dialog box itself and let its page area and list show all their rows.
        const inner = document.querySelector('[data-settings-dialog]');
        const box = inner?.closest('[data-kit="dialog"]');
        if (!(inner instanceof HTMLElement) || !(box instanceof HTMLElement)) return window.innerHeight;
        for (const el of [box, inner, ...inner.querySelectorAll('.overflow-y-auto'), ...inner.querySelectorAll('.min-h-0')]) {
          if (!(el instanceof HTMLElement)) continue;
          el.style.height = 'auto';
          el.style.maxHeight = 'none';
          el.style.overflow = 'visible';
        }
        const layer = box.parentElement;
        if (layer instanceof HTMLElement) { layer.style.alignItems = 'start'; layer.style.placeItems = 'start center'; }
        return Math.ceil(box.getBoundingClientRect().bottom + 64);
      });
      if (height > viewH) await page.setViewportSize({ width: viewW, height: Math.min(height, 12_000) });
    }
    if (id.includes('toast')) await page.waitForSelector('[data-kit="toast"]', { timeout: 5_000 });
    const file = join(out, `${id}--${theme}.png`);
    await page.screenshot({ path: file });
    if (fullSettings) await page.setViewportSize({ width: viewW, height: viewH });
    n += 1;
    if (n % 20 === 0) console.log(`lab:shots: ${n} so far (${id} ${theme})`);
  }
}

console.log(`lab:shots: ${n} pictures in ${out} (${stories.length} stories)`);
} finally {
  await browser.close().catch(() => {});
  server.close();
}
