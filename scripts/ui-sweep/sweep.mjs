#!/usr/bin/env node
/**
 * IDX-1232 UI defect sweep.
 *
 *   node scripts/ui-sweep/sweep.mjs --out <dir> [--lab <storybook-static>] [--phone <url>] [--real] [--only real] [--check]
 *
 * `--only real` drives the hidden desktop app through every capture scene. It is a local gate:
 * launching the app at four window sizes is too heavy for CI. See docs/DESIGN-QA.md.
 *
 * Lab: Storybook static build. Phone: the shots harness. Real: hidden scratch app via scripts/live/lib.mjs.
 * Desktop sizes 1280x800, 1440x900, 2560x1400, 3840x2160. Phone widths 320, 360, 390, 414, 768 (height 800).
 * Themes dark and light. Exit 1 with --check when a hit is not excused by allow.json.
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { PROBE } from './probe.mjs';
import { excused, fingerprint, summarise, writeReport } from './report.mjs';

const require = createRequire(join(fileURLToPath(new URL('../..', import.meta.url)), 'apps/renderer/package.json'));
const { chromium } = require('playwright-core');

const DESKTOP = [[1280, 800], [1440, 900], [2560, 1400], [3840, 2160]];
const PHONE = [320, 360, 390, 414, 768];
const THEMES = ['dark', 'light'];
const PHONE_SCENES = [
  'approval', 'empty', 'one', 'error', 'queued', 'offline', 'resultfail', 'running', 'bare', 'serious',
  'usage', 'changes', 'comments', 'done',
  'ship-changed', 'ship-pending', 'ship-passing', 'ship-failing', 'ship-merged', 'ship-held',
];

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};

const root = fileURLToPath(new URL('../..', import.meta.url));
const outDir = opt('--out', join(root, 'tmp/ui-sweep'));
const labDir = opt('--lab', join(root, 'apps/renderer/storybook-static'));
const phoneUrl = opt('--phone', '');
const only = opt('--only', '');
const doReal = flag('--real') || only === 'real';
const doCheck = flag('--check');
const allow = JSON.parse(readFileSync(new URL('./allow.json', import.meta.url), 'utf8'));

function chromePath() {
  const candidates = [
    process.env.CHROME,
    process.env.LAB_CHROME,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const p of candidates) if (existsSync(p)) return p;
  try { return chromium.executablePath(); } catch { return undefined; }
}

function serve(dir) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.map': 'application/json' };
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    const file = join(dir, rel === '/' ? 'index.html' : rel);
    if (!file.startsWith(dir)) { res.writeHead(403); res.end(); return; }
    const stream = createReadStream(file);
    stream.on('error', () => { res.writeHead(404); res.end(); });
    stream.on('open', () => { res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }); stream.pipe(res); });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function crop(page, defect, file) {
  const b = defect.box || { x: 0, y: 0, w: 200, h: 80 };
  const vp = page.viewportSize() ?? { width: 1280, height: 800 };
  const pad = 16;
  const x = Math.max(0, b.x - pad);
  const y = Math.max(0, b.y - pad);
  const w = Math.min(vp.width - x, b.w + pad * 2);
  const h = Math.min(vp.height - y, Math.max(b.h + pad * 2, 48));
  if (w < 2 || h < 2) return;
  await page.screenshot({ path: file, clip: { x, y, width: w, height: h } });
}

async function auditPage(page, { surface, name, size, theme, phone }) {
  await page.evaluate(PROBE);
  const raw = await page.evaluate((isPhone) => window.__uiSweep(isPhone), phone);
  const defects = [];
  let n = 0;
  for (const d of raw) {
    const item = { ...d, surface, name, size, theme, phone };
    item.id = fingerprint(item);
    item.excuse = excused(item, allow);
    if (n < 8) {
      const file = `${surface}-${name}-${size}-${theme}-${d.check}-${n}.png`.replace(/[^a-z0-9._-]+/gi, '-');
      try {
        await crop(page, d, join(outDir, 'crops', file));
        item.crop = `crops/${file}`;
      } catch { /* a clip past the viewport */ }
    }
    n += 1;
    defects.push(item);
  }
  return defects;
}

async function sweepLab(browser) {
  if (!existsSync(join(labDir, 'index.json'))) {
    console.error('ui-sweep: no lab build at ' + labDir);
    return [];
  }
  const server = await serve(labDir);
  const port = server.address().port;
  const index = await fetch(`http://127.0.0.1:${port}/index.json`).then((r) => r.json());
  const stories = Object.values(index.entries).filter((e) => e.type === 'story');
  const defects = [];
  const page = await browser.newPage();
  for (const story of stories) {
    for (const [w, h] of DESKTOP) {
      await page.setViewportSize({ width: w, height: h });
      for (const theme of THEMES) {
        await page.goto(`http://127.0.0.1:${port}/iframe.html?id=${encodeURIComponent(story.id)}&viewMode=story&globals=theme:${theme}`, { waitUntil: 'domcontentloaded' });
        await page.locator('#storybook-root').waitFor({ state: 'visible', timeout: 20000 });
        if (story.id.startsWith('screens')) {
          await page.waitForFunction(() => {
            const scene = document.querySelector('[data-lab-scene]');
            return scene !== null && !document.body.innerText.includes('Starting');
          }, null, { timeout: 20000 }).catch(() => undefined);
        }
        await page.waitForTimeout(150);
        const found = await auditPage(page, { surface: 'lab', name: story.id, size: `${w}x${h}`, theme, phone: false });
        defects.push(...found);
        process.stdout.write(`lab ${story.id} ${w}x${h} ${theme} ${found.length}\n`);
      }
    }
  }
  await page.close();
  server.close();
  return defects;
}

async function sweepPhone(browser, base) {
  const defects = [];
  const page = await browser.newPage();
  for (const scene of PHONE_SCENES) {
    for (const w of PHONE) {
      await page.setViewportSize({ width: w, height: 800 });
      for (const theme of THEMES) {
        const url = `${base.replace(/\/$/, '')}/shots/?s=${encodeURIComponent(scene)}&theme=${theme}`;
        await page.goto(url, { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#root button, #root h1, #root p, #root textarea', { timeout: 15000 }).catch(() => undefined);
        await page.waitForTimeout(200);
        const found = await auditPage(page, { surface: 'phone', name: scene, size: `${w}x800`, theme, phone: true });
        defects.push(...found);
        process.stdout.write(`phone ${scene} ${w} ${theme} ${found.length}\n`);
      }
    }
  }
  await page.close();
  return defects;
}

async function cropCdp(page, defect, file) {
  const b = defect.box || { x: 0, y: 0, w: 200, h: 80 };
  const pad = 12;
  const x = Math.max(0, Math.round(b.x) - pad);
  const y = Math.max(0, Math.round(b.y) - pad);
  const width = Math.max(8, Math.min(480, Math.round(b.w) + pad * 2));
  const height = Math.max(32, Math.min(280, Math.round(b.h) + pad * 2));
  const shot = await page.send('Page.captureScreenshot', { format: 'png', clip: { x, y, width, height, scale: 1 } });
  writeFileSync(file, Buffer.from(shot.data, 'base64'));
}

/** Hidden desktop app, every capture scene, same sizes and themes as the lab. */
async function sweepReal() {
  const defects = [];
  const sizes = DESKTOP.map(([w, h]) => `${w}x${h}`).join(',');
  process.env.CAPTURE_SIZES = sizes;
  process.env.REAL_APP_SHOTS = '0';
  globalThis.__realAppOnFrame = async ({ scene, theme, width, height, page }) => {
    await page.eval(PROBE);
    const raw = await page.eval('window.__uiSweep(false)') ?? [];
    let n = 0;
    for (const d of raw) {
      const item = { ...d, surface: 'real', name: scene, size: `${width}x${height}`, theme, phone: false };
      item.id = fingerprint(item);
      item.excuse = excused(item, allow);
      if (n < 3) {
        const file = `real-${scene}-${width}x${height}-${theme}-${d.check}-${n}.png`.replace(/[^a-z0-9._-]+/gi, '-');
        try {
          await cropCdp(page, d, join(outDir, 'crops', file));
          item.crop = `crops/${file}`;
        } catch { /* clip past the viewport */ }
      }
      n += 1;
      defects.push(item);
    }
    process.stdout.write(`real ${scene} ${width}x${height} ${theme} ${raw.length}\n`);
  };
  try {
    await import('../capture/real-app.mjs');
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
  delete globalThis.__realAppOnFrame;
  return defects;
}

mkdirSync(join(outDir, 'crops'), { recursive: true });
let defects = [];
if (only !== 'real') {
  const executablePath = chromePath();
  if (!executablePath) {
    console.error('ui-sweep: Chrome not found');
    process.exit(1);
  }
  const browser = await chromium.launch({ executablePath, headless: true });
  try {
    if (existsSync(join(labDir, 'index.json'))) defects = defects.concat(await sweepLab(browser));
    else console.error('ui-sweep: skipping lab (no storybook-static)');
    if (phoneUrl) defects = defects.concat(await sweepPhone(browser, phoneUrl));
  } finally {
    await browser.close();
  }
}
if (doReal) defects = defects.concat(await sweepReal());
const open = defects.filter((d) => !d.excuse);
const source = only === 'real' ? 'real' : doReal ? 'lab+phone+real' : phoneUrl ? 'lab+phone' : 'lab';
const payload = writeReport(outDir, {
  defects,
  meta: { when: new Date().toISOString(), source, open: open.length },
});
writeFileSync(join(outDir, 'counts.json'), JSON.stringify({ counts: payload.counts, total: payload.total, open: open.length, byCheckOpen: summarise(open) }, null, 2));
console.log(`ui-sweep: ${payload.total} defects, ${open.length} open, report ${join(outDir, 'index.html')}`);
console.log(JSON.stringify(summarise(open)));
process.exit(doCheck && open.length ? 1 : 0);
