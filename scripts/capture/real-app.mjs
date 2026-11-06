#!/usr/bin/env node
// One hidden IDX window, scratch data dir, fake driver. Writes full-window PNGs.
// Needs a build first: pnpm --filter @idx/protocol --filter @idx/tokens --filter @idx/host --filter @idx/renderer --filter @idx/desktop build
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LAUNCH_MS, launch, livePorts, rendererFor, sleep, until } from '../live/lib.mjs';

const outDir = process.argv[2] ?? join(tmpdir(), 'idx-real-app');
mkdirSync(outDir, { recursive: true });
const dir = join(outDir, 'scratch');
mkdirSync(dir, { recursive: true });

const ports = await livePorts(['cdp', 'inspector']);
const run = await launch(dir, ports, { IDX_FAKE_DRIVER: '1' });
try {
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], LAUNCH_MS);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, { x: 0, y: 0, width: 1440, height: 900 })`);
  const M = await rendererFor(ports, first.id, LAUNCH_MS);
  await M.eval(`!!window.idx`);
  const shot = async (name, theme, w, h) => {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, { x: 0, y: 0, width: ${w}, height: ${h} })`);
    await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}; 0`);
    await sleep(400);
    const png = await M.send('Page.captureScreenshot', { format: 'png' });
    const file = join(outDir, name);
    writeFileSync(file, Buffer.from(png.data, 'base64'));
    console.log(file);
  };
  await shot('after-empty-dark-1440.png', 'dark', 1440, 900);
  await shot('after-empty-light-1440.png', 'light', 1440, 900);
} finally {
  await run.close().catch(() => undefined);
}
