#!/usr/bin/env node
// Full-window captures of a hidden scratch IDX Dev (fake driver, isolated data dir).
// Never the installed app, never the real data folder, never a visible window.
//
//   pnpm --dir apps/renderer build && pnpm --dir apps/desktop build
//   node scripts/capture/real-app.mjs <out-dir>
//
// Writes after-settings-<theme>-<width>.png for Settings, dark first, at 1440 and 3840.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, livePorts, rendererFor, sleep, until } from '../live/lib.mjs';

const OUT = process.argv[2];
if (!OUT) {
  console.error('usage: node scripts/capture/real-app.mjs <out-dir>');
  process.exit(2);
}
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-998-capture-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const SIZES = [[1440, 900], [3840, 2160]];

let run;
try {
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  await host.call('host.ping', {});
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], 30000);
  const page = await rendererFor(PORTS, first.id, 30000);
  await until('shell', () => page.eval(`!!window.idx && !!window.__idxTest`), 30000);
  await page.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /Skip for now|Not now|Close/.test(b.innerText || ''))?.click()`);

  const shot = async (name, w, h) => {
    await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await sleep(400);
    const r = await page.send('Page.captureScreenshot', { format: 'png' });
    const file = join(OUT, name);
    writeFileSync(file, Buffer.from(r.data, 'base64'));
    console.log('wrote', file);
  };

  const opened = await until('settings', async () => {
    const on = await page.eval(`!!document.querySelector('nav[aria-label="Settings"]')`);
    if (!on) await page.eval(`window.__idxTest?.actions.openSettings('general')`);
    return on;
  }, 15000).catch(async (err) => {
    const snap = await page.eval(`JSON.stringify({ view: window.__idxTest?.state?.view, err: window.__idxBootError || null, text: (document.body?.innerText || '').slice(0, 800) })`);
    console.error('settings-snap', snap);
    throw err;
  });
  void opened;

  for (const theme of ['dark', 'light']) {
    await page.eval(`localStorage.setItem('idx.theme', ${JSON.stringify(theme)})`);
    await page.eval(`document.querySelector('nav[aria-label="Settings"] button')?.click()`);
    await page.eval(`window.__idxTest?.actions.openSettings('appearance')`);
    const scheme = theme === 'dark' ? 'Dark' : 'Light';
    await until(theme, () => page.eval(`(() => { const b = [...document.querySelectorAll('[aria-label="Colour scheme"] [role=radio]')].find((n) => (n.textContent || '').trim() === ${JSON.stringify(scheme)}); b?.click(); return document.documentElement.dataset.theme === ${JSON.stringify(theme)}; })()`), 8000);
    await page.eval(`window.__idxTest?.actions.openSettings('general')`);
    await sleep(300);
    for (const [w, h] of SIZES) await shot(`after-settings-${theme}-${w}.png`, w, h);
    await page.eval(`window.__idxTest?.actions.openSettings('appearance')`);
    await sleep(300);
    for (const [w, h] of SIZES) await shot(`after-appearance-${theme}-${w}.png`, w, h);
    await page.eval(`window.__idxTest?.actions.openSettings('profiles')`);
    await sleep(1600);
    for (const [w, h] of SIZES) await shot(`after-accounts-${theme}-${w}.png`, w, h);
    await page.eval(`window.__idxTest?.actions.openSettings('permissions')`);
    await sleep(300);
    for (const [w, h] of SIZES) await shot(`after-trust-${theme}-${w}.png`, w, h);
    await page.eval(`window.__idxTest?.actions.openSettings('phone')`);
    await sleep(400);
    for (const [w, h] of SIZES) await shot(`after-phone-${theme}-${w}.png`, w, h);
  }
  console.log('data', join(DIR, 'data'));
} catch (err) {
  console.error(String(err?.stack || err));
  if (run) console.error(String(run.output()).slice(-2500));
  process.exitCode = 1;
} finally {
  if (run) await run.close();
}
