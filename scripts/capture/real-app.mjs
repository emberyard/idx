#!/usr/bin/env node
// One hidden IDX window, scratch data dir, fake driver. Full-window PNGs of the real renderer.
// A shot whose pixel size is not the requested window is a failed capture, not a picture to keep.
// Needs a build first: pnpm --filter @idx/acp --filter @idx/mcp --filter @idx/salvage-pty --filter @idx/protocol --filter @idx/tokens --filter @idx/adapter-gemini --filter @idx/adapter-cursor --filter @idx/adapter-claude --filter @idx/adapter-grok --filter @idx/adapter-kimi --filter @idx/adapter-opencode --filter @idx/adapter-dsh --filter @idx/host --filter @idx/renderer --filter @idx/desktop build
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LAUNCH_MS, hostRpc, launch, livePorts, openProject, rendererFor, sleep, until } from '../live/lib.mjs';

const outDir = process.argv[2] ?? join(tmpdir(), 'idx-real-app');
mkdirSync(outDir, { recursive: true });
const dir = join(outDir, 'scratch');
mkdirSync(dir, { recursive: true });

function pngSize(buf) {
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') return { w: 0, h: 0 };
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

const ports = await livePorts(['cdp', 'inspector', 'renderer']);
const run = await launch(dir, ports, { IDX_FAKE_DRIVER: '1' });
let failed = 0;
try {
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], LAUNCH_MS);
  const host = await hostRpc(dir);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const projectPath = join(dir, 'projects', 'capture');
  mkdirSync(projectPath, { recursive: true });
  const project = await host.call('project.create', { path: projectPath });
  const open = async (title, mode, text) => {
    const s = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: mode, title });
    if (text) await host.call('session.send', { id: s.id, input: { text } });
    return s;
  };
  const one = await open('Notes on the gate', 'ask', 'What should the release gate watch first?');
  await until('one chat replied', async () => {
    const v = await host.call('session.messages', { id: one.id });
    return v.messages?.some((m) => m.role === 'assistant') ? true : null;
  }, 20000);
  const long = await open('Release notes pass', 'ask', 'Read the changelog and list what a reviewer would miss.');
  await host.call('session.send', { id: long.id, input: { text: 'Then check the migration that adds the column.' } });
  await host.call('session.send', { id: long.id, input: { text: '!hold the suite until the column check is in' } });
  const approval = await open('Publish the package', 'ask', '!permission npm publish');
  await until('approval waiting', async () => {
    const v = await host.call('session.messages', { id: approval.id });
    return (v.pendingPermissions?.length ?? 0) > 0 ? true : null;
  }, 20000);
  const statusOf = async (id) => (await host.call('session.list', {})).find((s) => s.id === id)?.status ?? null;
  const queued = await open('Queue the follow-up', 'ask', '!hold keep the turn open');
  await until('turn held', async () => (await statusOf(queued.id)) === 'working' ? true : null, 15000).catch(() => null);
  await host.call('session.send', { id: queued.id, input: { text: 'After this, say whether the column landed.' } });
  const failedChat = await open('Disk filled up', 'ask', '!crash The agent stopped because the disk filled up.');
  await until('error status', async () => (await statusOf(failedChat.id)) === 'error' ? true : null, 15000);
  const bypass = await open('Ship without a card', 'bypass', 'Publish the dry run and tell me what ran.');
  await until('bypass replied', async () => {
    const v = await host.call('session.messages', { id: bypass.id });
    return v.messages?.some((m) => m.role === 'assistant') ? true : null;
  }, 20000);

  const M0 = await rendererFor(ports, first.id, LAUNCH_MS);
  await until('app', () => M0.eval('!!window.__idxTest'), 30000);

  const pid = JSON.stringify(project.id);
  const show = async (M, id, marker) => {
    await openProject(M, project.id);
    if (!id) {
      await M.eval(`(() => { const s = window.__idxTest; if (s.actions.goHome) s.actions.goHome(); else s.setState({ view: 'home' }); return 1; })()`);
      await until(marker, () => M.eval(`document.body.innerText.includes(${JSON.stringify(marker)}) ? true : null`), 15000);
      return;
    }
    const sid = JSON.stringify(id);
    await M.eval(`window.__idxTest.actions.openProject(${pid})`);
    await until(`session ${id}`, () => M.eval(`!!window.__idxTest.getState().sessions[${sid}]`), 20000);
    await M.eval(`window.__idxTest.actions.selectSession(${pid}, ${sid})`);
    await M.eval(`document.querySelector('[data-chat-row="${id}"] button')?.click()`);
    try {
      await until(marker, () => M.eval(`(() => {
        const s = window.__idxTest.getState();
        const msgs = s.messages[${sid}] || [];
        const inStore = msgs.some((m) => (m.parts || []).some((p) => typeof p.text === 'string' && p.text.includes(${JSON.stringify(marker)})));
        const inDom = document.body.innerText.includes(${JSON.stringify(marker)});
        return inDom || inStore ? true : null;
      })()`), 20000);
    } catch (err) {
      const info = await M.eval(`(() => { const s = window.__idxTest.getState(); const sid = ${sid}; return JSON.stringify({ view: s.view, active: s.activeSessionByProject, n: (s.messages[sid] || []).length, text: document.body.innerText.slice(0, 700) }); })()`).catch((e) => String(e));
      console.error(info);
      throw err;
    }
  };

  const scenes = [
    ['empty', null, 'Ready for review'],
    ['one-chat', one.id, 'release gate'],
    ['tools', long.id, 'Working on it'],
    ['approval', approval.id, 'npm publish'],
    ['queued', queued.id, 'column landed'],
    ['error', failedChat.id, 'disk filled'],
    ['bypass', bypass.id, 'Bypass'],
  ];

  const shootTheme = async (theme) => {
    await M0.eval(`localStorage.setItem('idx.theme', ${JSON.stringify(theme)}); 0`);
    await M0.send('Page.reload', { ignoreCache: true });
    const M = await rendererFor(ports, first.id, LAUNCH_MS);
    await until('app after theme', () => M.eval(`!!window.__idxTest && document.documentElement.dataset.theme === ${JSON.stringify(theme)}`), 30000);
    const shot = async (area, w, h) => {
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, { x: 0, y: 0, width: ${w}, height: ${h} })`);
      await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
      await until(`${area} bounds`, () => M.eval(`innerWidth === ${w} && innerHeight === ${h} ? true : null`), 8000);
      const png = Buffer.from((await M.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
      const size = pngSize(png);
      const name = `after-${area}-${theme}-${w}.png`;
      const file = join(outDir, name);
      if (size.w !== w || size.h !== h) {
        failed++;
        console.error(`FAILED ${name}: png is ${size.w}x${size.h}, wanted ${w}x${h}`);
      }
      writeFileSync(file, png);
      console.log(file);
    };
    for (const [area, id, marker] of scenes) {
      await show(M, id, marker);
      await shot(area, 1440, 900);
      if (area === 'empty' || area === 'tools') await shot(area, 3840, 2160);
    }
  };

  await shootTheme('dark');
  await shootTheme('light');
  host.close();
} finally {
  // Quit is allowed 12s. A wedged inspector used to hold the machine after the pictures were already written.
  await Promise.race([run.close().catch(() => undefined), sleep(12000)]);
  process.exit(failed ? 1 : 0);
}
