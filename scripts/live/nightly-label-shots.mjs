#!/usr/bin/env node
// IDX-1630: pictures of the Nightly update card with the readable build name. Live, hidden scratch IDX Dev, CDP only.
//
//   pnpm build && scripts/live/live-lock.sh nightlylabel pnpm live:nightlylabel <outDir>
//
// The scratch app is a dev build, so it has no Nightly updater. The harness builds the status the Nightly updater would send, from the
// manifest shapes and the real label function (`@idx/protocol/nightly-label`, built), and pushes it to the window through the
// dev-only windows hook. Writes <outDir>/update-card-<new|old>-<theme>.png and a checks file.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, livePorts, log, rendererFor, results, sleep, until } from './lib.mjs';
import { nightlyLabel } from '../../packages/protocol/dist/nightly-label.js';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-nightlylabel-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-nightlylabel-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();

/** What the Nightly updater's getStatus builds from a staged manifest record (apps/desktop/src/main/index.ts). */
const statusOf = (staged) => {
  const l = nightlyLabel({ builtAt: staged.builtAt, buildOfDay: staged.buildOfDay, baseVersion: staged.baseVersion, sha: staged.sha, prCount: staged.prs?.length });
  return { phase: 'ready', version: l.title, notes: [l.changes, l.detail].filter(Boolean) };
};
const newer = { sha: 'bf84164c0a1b2c3d4e5f60718293a4b5c6d7e8f9', builtAt: new Date(2026, 11, 3, 14, 5).toISOString(), buildOfDay: 4, baseVersion: '0.1.90', prs: [{ number: 1, title: 'a' }, { number: 2, title: 'b' }] };
const older = { sha: 'bf84164c0a1b2c3d4e5f60718293a4b5c6d7e8f9', builtAt: new Date(2026, 11, 3, 14, 5).toISOString() };

let run;
try {
  run = await launch(DIR, PORTS, {});
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  const setTheme = async (t) => { await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] }); await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`); await sleep(250); };
  for (const [tag, staged] of [['new', newer], ['old', older]]) {
    await run.main.eval(`__idxWindows.broadcastUpdate(${JSON.stringify(statusOf(staged))})`);
    await until(`card ${tag}`, () => M.eval(`!!document.querySelector('[data-testid=update-ready-title]')`), 10000);
    const read = await M.eval(`(() => { const e = document.querySelector('[data-testid=update-ready-title]'); return { text: e.innerText.trim(), hover: e.getAttribute('aria-description') }; })()`);
    log(tag, JSON.stringify(read));
    if (tag === 'new') {
      check('the card names the build by date and build of the day', read.text === 'Update ready · 0.1.90-nightly.20261203.4', read);
      check('the commit id is not in the visible text', !/bf84164/.test(read.text), read);
      check('the hover text carries changes, base version and short commit', read.hover === '2 changes. 0.1.90 · bf84164c0', read);
    } else {
      check('an old manifest still gives a readable name (date and time)', read.text === 'Update ready · Nightly 3 Dec · 14:05', read);
    }
    await setTheme('dark');
    const box = await M.eval(`(() => { const r = document.querySelector('[data-testid=update-progress]').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
    for (const theme of ['dark', 'light']) {
      await setTheme(theme);
      const pad = 12;
      const shot = await M.send('Page.captureScreenshot', { format: 'png', clip: { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: box.width + 2 * pad, height: box.height + 2 * pad, scale: 2 } });
      writeFileSync(join(OUT, `update-card-${tag}-${theme}.png`), Buffer.from(shot.data, 'base64'));
    }
    await setTheme('dark');
  }
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'checks.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed, results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
