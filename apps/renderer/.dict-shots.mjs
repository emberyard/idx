// node dict-shots.mjs <storybook-static> <outdir> [filter]
import { createReadStream, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright-core';
const [root, out, only = 'screens--dictation'] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const rel = normalize(decodeURIComponent(url.pathname));
  const file = join(root, rel === '/' ? 'index.html' : rel);
  const s = createReadStream(file); s.on('error', () => { res.writeHead(404); res.end(); });
  s.on('open', () => { res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }); s.pipe(res); });
});
await new Promise((ok) => server.listen(6093, '127.0.0.1', ok));
mkdirSync(out, { recursive: true });
const index = await fetch('http://127.0.0.1:6093/index.json').then((r) => r.json());
const stories = Object.values(index.entries).filter((e) => e.type === 'story' && e.id.includes(only));
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const sizes = [[2560, 1440], [1440, 900]];
for (const [w, h] of sizes) for (const theme of ['dark', 'light']) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  for (const s of stories) {
    await page.goto(`http://127.0.0.1:6093/iframe.html?id=${s.id}&viewMode=story&globals=theme:${theme}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => { const sc = document.querySelector('[data-lab-scene]'); return sc && sc.getAttribute('data-lab-ready') === '1' && !document.body.innerText.includes('Starting IDX') && !document.querySelector('[data-boot-veil]'); }, null, { timeout: 30000 });
    await page.waitForTimeout(400);
    if (s.id.endsWith('idle')) { const m = page.locator('[data-dictate]').first(); await m.hover(); await page.waitForTimeout(900); }
    const name = s.id.replace('screens--', '');
    await page.screenshot({ path: join(out, `${w}x${h}-${theme}-${name}.png`) });
    // A close crop of the message box, at the same scale.
    const box = page.locator('.composer-surface').first();
    if (await box.count()) await box.screenshot({ path: join(out, `${w}x${h}-${theme}-${name}-box.png`) });
    console.log('shot', w, theme, name);
  }
  await page.close();
}
await browser.close(); server.close();
