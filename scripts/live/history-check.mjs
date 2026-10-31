#!/usr/bin/env node
// Back / Forward between chats (IDX-697): live, hidden scratch IDX Dev, fake driver, CDP only. Run after `pnpm build`:
//
//   scripts/live/live-lock.sh history pnpm live:history [outDir]
//
// Two projects (alpha with two chats, beta with one), real keys and real wheel events through CDP:
//   1. The header has Back and Forward; at the start of the trail both are dimmed (aria-disabled), the tooltip names ⌘[ / ⌘].
//   2. Open alpha one, alpha two, beta's chat: ⌘[ goes to alpha two, again to alpha one (Back dimmed), ⌘] comes forward.
//   3. The header buttons go the same way; the sidebar rows keep their order through every step.
//   4. A project switch is a step too: Back from beta returns to the alpha chat that was in front.
//   5. Typing in the message box: ⌘[ keeps the caret in the message box of the chat that comes up.
//   6. A two-finger sideways swipe on the chat goes Back (swipe right) and Forward (swipe left), once per gesture; a vertical scroll does nothing.
//   7. Browser panel in focus: ⌘[ / ⌘] are the Browser's, the chat does not move.
//   8. The trail is saved with the window layout.
// Pictures (1440x900 window): dimmed / active header. Exit 0 only when every check passes. Results (JSON) go to outDir.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STATE, clickButton, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-history-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-history-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const LAUNCH_MS = Number(process.env.IDX_LIVE_LAUNCH_MS ?? 60000);
const { list, check } = results();
const META = 4;

let run;
try {
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], LAUNCH_MS);
  const M = await rendererFor(PORTS, first.id, LAUNCH_MS);
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }).catch(() => null);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-placement], [data-projects-page], [data-new-chat-page]') && !document.querySelector('[aria-label^="Starting"]')`), LAUNCH_MS);
  const host = await hostRpc(DIR);

  const mk = async (name) => {
    const path = join(DIR, 'projects', name);
    mkdirSync(path, { recursive: true });
    return host.call('project.create', { path });
  };
  const chat = async (projectId, text) => {
    const s = await host.call('session.create', { projectId, kind: 'claude', profileId: 'personal' });
    await host.call('session.send', { id: s.id, input: { text, attachments: [] } });
    return s;
  };
  const alpha = await mk('alpha');
  const beta = await mk('beta');
  await openProject(M, alpha.id);
  await openProject(M, beta.id);
  const a1 = await chat(alpha.id, 'Alpha chat one');
  const a2 = await chat(alpha.id, 'Alpha chat two');
  const b1 = await chat(beta.id, 'Beta chat one');
  await sleep(1500);

  const key = async (k, code, vk, modifiers = 0) => {
    await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk, modifiers });
    await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const cmdBack = () => key('[', 'BracketLeft', 219, META);
  const cmdFwd = () => key(']', 'BracketRight', 221, META);
  const shown = async () => (await M.eval(STATE)).main;
  const front = (re) => until(`chat showing ${re}`, async () => new RegExp(re).test(await shown()), 8000);
  const rows = () => M.eval(`[...document.querySelectorAll('[data-chat-row]')].map((r) => r.getAttribute('data-chat-row'))`);
  const btn = (which) => M.eval(`(() => { const b = document.querySelector('[data-history=${which}]'); return b ? { disabled: b.getAttribute('aria-disabled'), label: b.getAttribute('aria-label') } : null; })()`);
  const clickBtn = (which) => M.eval(`document.querySelector('[data-history=${which}]')?.click()`);
  const openChat = async (s, projectName) => {
    if (!(await M.eval(`!!document.querySelector('[data-chat-row="${s.id}"] button')`))) { await clickButton(M, `^Expand ${projectName}$`); await sleep(300); }
    await M.eval(`document.querySelector('[data-chat-row="${s.id}"] button')?.click()`);
  };
  const strip = (p) => M.eval(`(() => { const t = document.querySelector('[data-strip-tab="${p.id}"]'); t?.click(); return !!t; })()`);

  // Expand both projects so every row is in the DOM, then walk: alpha one, alpha two, beta (project switch), beta's chat.
  await clickButton(M, '^Expand alpha$'); await sleep(200);
  await clickButton(M, '^Expand beta$'); await sleep(200);
  await openChat(a1, 'alpha');
  await front('Alpha chat one');
  await sleep(500);
  const start = { back: await btn('back'), fwd: await btn('forward') };
  check('1. at the start of the trail Back and Forward exist and both are dimmed', start.back?.disabled === 'true' && start.fwd?.disabled === 'true', start);
  await M.shot(join(OUT, 'header-dimmed.png'));
  await openChat(a2, 'alpha');
  await front('Alpha chat two');
  await strip(beta);
  await until('beta in front', async () => /Beta|beta/.test(await shown()) || (await M.eval(STATE)).composer, 8000);
  await openChat(b1, 'beta');
  await front('Beta chat one');
  // The sidebar lists the chats of the project in front first, so compare each project's own chats: their order must not move.
  const own = async (ids) => JSON.stringify((await rows()).filter((id) => ids.includes(id)));
  const order0 = { alpha: await own([a1.id, a2.id]), beta: await own([b1.id]) };
  await sleep(400);
  const at3 = { back: await btn('back'), fwd: await btn('forward') };
  check('after three places Back is lit, Forward dimmed', at3.back?.disabled === 'false' && at3.fwd?.disabled === 'true', at3);
  await M.shot(join(OUT, 'header-active.png'));

  // 2/4. Keys, including the project switch.
  await cmdBack();
  await front('Alpha chat two');
  check('2. ⌘[ from beta goes back across the project switch to alpha two', /Alpha chat two/.test(await shown()), await shown());
  await cmdBack();
  await front('Alpha chat one');
  const atStart = { back: await btn('back'), fwd: await btn('forward') };
  check('⌘[ again reaches alpha one; Back is dimmed there and Forward lit', atStart.back?.disabled === 'true' && atStart.fwd?.disabled === 'false', atStart);
  await cmdBack();
  await sleep(500);
  check('⌘[ at the start does nothing', /Alpha chat one/.test(await shown()), await shown());
  await cmdFwd();
  await front('Alpha chat two');
  check('⌘] goes forward to alpha two', /Alpha chat two/.test(await shown()), await shown());

  // 3. The buttons.
  await clickBtn('forward');
  await front('Beta chat one');
  check('3. the Forward button goes on to beta\'s chat', /Beta chat one/.test(await shown()));
  await clickBtn('back');
  await front('Alpha chat two');
  check('the Back button goes back', /Alpha chat two/.test(await shown()));
  const tip = await M.eval(`(() => { const b = document.querySelector('[data-history=back]'); b?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); b?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); b?.focus(); return true; })()`);
  await sleep(900);
  const tipText = await M.eval(`[...document.querySelectorAll('[role=tooltip]')].map((t) => t.innerText).join(' | ')`);
  check('the tooltip names the key (⌘[)', /⌘\[/.test(tipText), tipText || String(tip));
  const order1 = { alpha: await own([a1.id, a2.id]), beta: await own([b1.id]) };
  check('the sidebar rows kept their order through every step (each project\'s chats)', JSON.stringify(order0) === JSON.stringify(order1), { before: order0, after: order1 });

  // 5. Typing: the caret stays in the message box.
  const composerFocused = () => M.eval(`!!document.activeElement && !!document.activeElement.closest('[data-testid=composer-slot]')`);
  await M.eval(`(() => { const t = document.querySelector('[data-testid=composer-slot] textarea, [data-testid=composer-slot] [contenteditable]'); t?.focus(); return !!t; })()`);
  await M.send('Input.insertText', { text: 'typing now' });
  await cmdBack();
  await front('Alpha chat one|Beta chat one');
  await until('message box focused after Back', composerFocused, 4000).catch(() => null);
  check('5. ⌘[ while typing: the caret is in the message box of the chat that came up', await composerFocused(), await M.eval(`document.activeElement?.tagName + ' ' + (document.activeElement?.getAttribute('aria-label') ?? '')`));
  await cmdFwd();
  await until('message box focused after Forward', composerFocused, 4000).catch(() => null);
  check('⌘] while typing: same', await composerFocused());

  // 6. Swipe: real wheel events over the chat area.
  const where = await M.eval(`(() => { const r = (document.querySelector('[data-transcript-scroller]') ?? document.querySelector('main')).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  const wheel = async (dx, dy, n) => { for (let i = 0; i < n; i++) { await M.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: where.x, y: where.y, deltaX: dx, deltaY: dy }); await sleep(16); } };
  const here = async () => (await shown()).match(/Alpha chat (one|two)|Beta chat one/)?.[0] ?? null;
  const before = await here();
  await wheel(0, 60, 25);
  await sleep(700);
  check('6. a vertical scroll does not navigate', (await here()) === before, { before, after: await here() });
  await M.eval(`document.activeElement?.blur()`);
  await wheel(-40, 1, 8);
  await sleep(900);
  const afterRight = await here();
  check('a two-finger swipe right goes Back, once', afterRight !== before && afterRight !== null, { before, afterRight });
  await wheel(40, 1, 8);
  await sleep(900);
  check('a swipe left goes Forward', (await here()) === before, { expected: before, got: await here() });

  // 7. Browser panel in focus keeps its own keys.
  if (!(await M.eval(`!!document.querySelector('aside[aria-label=Panel]')`))) await key('j', 'KeyJ', 74, META);
  await until('panel open', () => M.eval(`!!document.querySelector('aside[aria-label=Panel]')`), 5000);
  await M.eval(`(() => { const b = document.getElementById('panel-tab-browser'); b?.click(); b?.focus(); return !!b; })()`);
  await sleep(500);
  const beforeBrowser = await here();
  await cmdBack();
  await sleep(700);
  check('7. ⌘[ with the Browser panel in focus leaves the chat alone', (await here()) === beforeBrowser, { beforeBrowser, now: await here() });

  // 8. Saved with the window.
  const saved = await run.main.eval(`JSON.stringify(__idxWindows.list().map((w) => w.layout?.chatHistory ?? null))`).catch(() => null);
  const state = await host.call('window.list', {}).catch(() => null);
  const persisted = JSON.stringify(state ?? saved ?? '');
  check('8. the trail is saved with the window layout', /chatHistory/.test(persisted) && persisted.includes(a1.id), persisted.slice(0, 300));
} finally {
  if (run) await run.close();
  await sleep(2500);
  const left = killLeftovers(DIR);
  check('teardown: no process of this run outlives it', left.length === 0, left.map((r) => r.command.slice(-200)));
}
writeFileSync(join(OUT, 'history.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
