import { createServer } from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { REAL_SCENE_NAMES } from '../capture/scene-names.mjs';
import { PROBE, CHECKS } from './probe.mjs';
import { excused, summarise } from './report.mjs';

const require = createRequire(join(fileURLToPath(new URL('../..', import.meta.url)), 'apps/renderer/package.json'));
const { chromium } = require('playwright-core');

const chrome = [
  process.env.CHROME,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => p && existsSync(p));

const html = `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; font: 16px/1.4 sans-serif; background: #fff; color: #111; }
  .row { display: flex; }
  .clip { width: 40px; overflow: hidden; white-space: nowrap; }
  .ellip { width: 40px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tight { display: flex; }
  .tight span { margin-right: 1px; }
  .narrow { width: 8px; word-break: break-all; }
  .bad { color: #777; background: #888; }
  .spill { width: 100px; }
  .spill i { display: inline-block; width: 180px; font-style: normal; }
  button.tiny { width: 20px; height: 20px; }
  .fixed { position: fixed; left: 0; right: 0; bottom: 0; height: 40px; background: #fff; }
  .under { position: absolute; left: 8px; bottom: 4px; }
</style>
<div id="root" data-testid="fixture">
  <div class="spill"><i>spills out of the box</i></div>
  <p class="clip">this label is cut off</p>
  <button class="ellip">Primary label cut</button>
  <div class="tight"><span>One</span><span>Two</span></div>
  <p class="narrow">Message</p>
  <p class="bad">Low contrast sentence</p>
  <button class="tiny" data-size="md">Go</button>
  <div style="width:2000px;height:8px" id="wide"></div>
  <button class="under">Hidden under bar</button>
  <div class="fixed">bar</div>
</div>`;

test('the desktop sweep names every real-app scene', () => {
  assert.equal(REAL_SCENE_NAMES.length, 30);
  assert.equal(new Set(REAL_SCENE_NAMES).size, 30);
  for (const id of ['running', 'working', 'settings-capabilities', 'settings-about', 'inbox', 'command-palette', 'long-message']) {
    assert.ok(REAL_SCENE_NAMES.includes(id), id);
  }
});

test('probe names every check', () => {
  assert.deepEqual(CHECKS, ['overflow', 'clipped', 'ellipsis', 'overlap', 'gap', 'target', 'outside', 'contrast', 'wrap']);
});

test('desktop rules excuse the compact control on the real window too', () => {
  const allow = JSON.parse(readFileSync(new URL('./allow.json', import.meta.url), 'utf8'));
  assert.equal(excused({ check: 'target', surface: 'real', root: 'kit:icon-button', detail: '28x28 < 32' }, allow) !== null, true);
  assert.equal(excused({ check: 'target', surface: 'real', root: 'kit:icon-button', detail: '16x16 < 32' }, allow), null);
  assert.equal(excused({ check: 'gap', surface: 'real', root: 'kit:card', detail: '2px to kit:card' }, allow) !== null, true);
  // No blanket waivers on the chat title bar or the message box: those are where the owner's defects live.
  assert.equal(excused({ check: 'overlap', surface: 'real', root: 'kit:button', detail: 'kit:button x test:composer-slot 98x26' }, allow), null);
  assert.equal(excused({ check: 'overlap', surface: 'real', root: 'test:topbar-chat', detail: 'test:topbar-chat x test:shell-column 70x28' }, allow), null);
  assert.equal(excused({ check: 'overflow', surface: 'real', root: 'test:settings-column', detail: 'spill +37' }, allow), null);
  // The tap-target floor is 24 px (WCAG 2.5.8) for every root, links and card summaries included.
  assert.equal(excused({ check: 'target', surface: 'real', root: 'kit:text-link', detail: '77x20 < 32' }, allow), null);
  assert.equal(excused({ check: 'target', surface: 'real', root: 'kit:card', detail: '645x18 < 32' }, allow), null);
  assert.equal(excused({ check: 'overlap', surface: 'real', root: 'kit:button', detail: 'kit:button x kit:row 10x10' }, allow), null);
});

test('allow rules excuse only the compact desktop targets they name', () => {
  const allow = { rules: [{ check: 'target', surface: 'lab', if: { min: 24, dataSize: ['sm'] }, reason: 'compact' }] };
  const hit = { check: 'target', surface: 'lab', dataSize: 'sm', detail: '28x28 < 32' };
  assert.equal(excused(hit, allow), 'compact');
  assert.equal(excused({ ...hit, dataSize: 'md', detail: '20x20 < 32' }, allow), null);
  assert.equal(summarise([hit, { check: 'gap' }]).gap, 1);
});

test('content scrolled out of its scroller is not an overlap; a real overlap still is', { skip: !chrome }, async () => {
  const page2 = `<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; font: 16px/1.4 sans-serif; }
    .bar { position: relative; height: 44px; } .scroller { height: 200px; overflow: auto; }
    .scroller p { margin: 0; height: 600px; }
    .a, .b { position: absolute; top: 0; width: 120px; height: 30px; }
  </style><div id="root"><div class="bar" data-testid="bar"><span class="a" data-testid="one">Title</span></div>
  <div class="scroller" data-testid="scroll"><p>Long content in the scroller</p></div>
  <div style="display:flex;height:60px" data-testid="pair"><button style="width:120px;height:30px">One</button><button style="width:120px;height:30px;margin-left:-100px">Two</button></div></div>`;
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 400, height: 600 } });
  await page.setContent(page2);
  await page.evaluate(() => { document.querySelector('.scroller').scrollTop = 100; });
  await page.evaluate(PROBE);
  const found = await page.evaluate(() => window.__uiSweep(false));
  await browser.close();
  const overlaps = found.filter((d) => d.check === 'overlap');
  assert.equal(overlaps.some((d) => /scroll/.test(d.detail)), false, JSON.stringify(overlaps));
  assert.equal(overlaps.some((d) => /pair/.test(d.detail)), true, JSON.stringify(overlaps));
});

test('the probe flags each defect class on a fixture page', { skip: !chrome }, async () => {
  const server = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(html); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 400, height: 600 } });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.evaluate(PROBE);
  const found = await page.evaluate(() => window.__uiSweep(false));
  await browser.close();
  server.close();
  const checks = new Set(found.map((d) => d.check));
  for (const name of ['overflow', 'clipped', 'ellipsis', 'gap', 'target', 'contrast', 'wrap']) {
    assert.ok(checks.has(name), `${name} missing: ${JSON.stringify(found.map((d) => d.check + ' ' + d.detail))}`);
  }
});
