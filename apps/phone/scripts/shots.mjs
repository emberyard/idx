#!/usr/bin/env node
// Phone web shots. Serves nothing itself: point it at a running `vite` of apps/phone.
//
//   pnpm --dir apps/phone exec vite --host 127.0.0.1 --port 4179
//   node apps/phone/scripts/shots.mjs <outDir> http://127.0.0.1:4179
//
// Every scene in shots/shots.tsx, at 320/360/390/414/768, dark and light.
// A scene that throws is logged. Horizontal overflow fails the run. Exit 1 if any failed.
import { readdirSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pathToFileURL } from 'node:url';

const OUT = process.argv[2];
const BASE = process.argv[3];
if (!OUT || !BASE) {
  console.error('usage: node apps/phone/scripts/shots.mjs <outDir> <baseUrl>');
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');
const pnpm = join(root, 'node_modules/.pnpm');
const dir = readdirSync(pnpm).find((name) => name.startsWith('playwright-core@'));
if (!dir) throw new Error('playwright-core is not installed');
const { chromium } = await import(pathToFileURL(join(pnpm, dir, 'node_modules/playwright-core/index.mjs')).href);

const scenes = [
  'empty', 'one', 'approval', 'serious', 'error', 'queued', 'offline', 'resultfail', 'bare', 'running',
  'changes', 'usage', 'done', 'comments', 'menu', 'menu-archived', 'details',
  'ship-changed', 'ship-pending', 'ship-passing', 'ship-failing', 'ship-merged', 'ship-held',
];
const widths = [[320, 568], [360, 740], [390, 844], [414, 896], [768, 1024]];
const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
let n = 0;
const bad = [];
for (const [w, h] of widths) {
  for (const theme of ['dark', 'light']) {
    const ctx = await browser.newContext({
      viewport: { width: w, height: h },
      deviceScaleFactor: 2,
      colorScheme: theme,
      isMobile: w < 768,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    page.on('pageerror', (err) => bad.push(`${w} ${theme}: ${err.message}`));
    for (const scene of scenes) {
      try {
        await page.goto(`${BASE}/shots/?s=${scene}&theme=${theme}`, { waitUntil: 'networkidle', timeout: 20000 });
        await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
        await page.waitForTimeout(500);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (overflow > 1) bad.push(`overflow ${overflow}px ${scene} ${w} ${theme}`);
        await page.screenshot({ path: join(OUT, `${scene}-${theme}-${w}.png`), fullPage: true });
        n += 1;
      } catch (err) {
        bad.push(`${scene} ${w} ${theme}: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`);
      }
    }
    await ctx.close();
  }
}
await browser.close();
console.log('shots', n);
if (bad.length) {
  console.error(bad.join('\n'));
  process.exit(1);
}
