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
const stories = Object.values(index.entries).filter((e) => e.type === 'story');
const VIEWPORTS = {
  'screens--narrow': { width: 1100, height: 800 },
  'screens--wide': { width: 1680, height: 900 },
};

const browser = await chromium.launch({ executablePath: chrome, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

let n = 0;
for (const story of stories) {
  for (const theme of ['dark', 'light']) {
    const id = story.id;
    await page.setViewportSize(VIEWPORTS[id] ?? { width: 1440, height: 900 });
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
    if (mode === 'hover') {
      const target = await page.$('[data-force] button, [data-force] input, [data-force] textarea, [data-force] label');
      if (target) await target.hover();
    }
    if (mode === 'focus-visible') {
      const target = await page.$('[data-force] button, [data-force] input, [data-force] textarea');
      if (target) await target.focus();
    }
    if (id.startsWith('screens')) {
      await page.waitForFunction(() => {
        const scene = document.querySelector('[data-lab-scene]');
        return scene !== null && !document.body.innerText.includes('Starting');
      }, null, { timeout: 20_000 });
      await page.waitForTimeout(500);
    }
    if (id.includes('model-menu') || id.includes('usage-popover')) await page.waitForTimeout(800);
    // Kit stories have no scene node. A missing locator would otherwise wait out
    // the 30s action timeout on every picture.
    const focus = id.startsWith('screens')
      ? await page.locator('[data-lab-scene]').getAttribute('data-lab-focus', { timeout: 2_000 }).catch(() => null)
      : null;
    if (focus === 'top') {
      await page.evaluate(() => {
        const log = document.querySelector('[role="log"]');
        let el = log?.parentElement ?? null;
        while (el && el !== document.body) {
          const style = getComputedStyle(el);
          if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1) {
            el.scrollTop = 0;
            return;
          }
          el = el.parentElement;
        }
      });
      await page.waitForTimeout(400);
    } else if (focus) {
      await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'center' }), focus);
    }
    const file = join(out, `${id}--${theme}.png`);
    await page.screenshot({ path: file });
    n += 1;
  }
}

await browser.close();
server.close();
console.log(`lab:shots: ${n} pictures in ${out} (${stories.length} stories)`);
