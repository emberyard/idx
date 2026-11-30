#!/usr/bin/env node
// Project roll-up check (IDX-652): live, hidden scratch IDX Dev, REAL Claude driver on scripts/live/fake-claude-sendnow.mjs, CDP/RPC only.
// No real CLI, no sign-in, nothing on the screen.
//
//   pnpm build && scripts/live/live-lock.sh rollup pnpm live:rollup [outDir] [--shots]
//
// Two projects open as tabs, "front" in front. A chat in "back" answers while you are in "front": its unread reply (the chat row's ink dot)
// rolls up onto its folded row under Open projects and onto the folded Open projects header. A chat in "back" that then
// asks for approval wins: the folded header shows the needs-you look; no dot beside
// them. Answering it and opening the finished chat clears every mark, exactly when the chat's own dot clears. Nothing reorders.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROJECT_ROLLUP } from '../../packages/protocol/src/config.ts';
import { ROOT, hostRpc, launch, log, rendererFor, results, sleep, until, openProject, livePorts } from './lib.mjs';

const args = process.argv.slice(2);
const SHOTS = args.includes('--shots');
const pos = args.filter((a) => !a.startsWith('--'));
const OUT = pos[0] ?? mkdtempSync(join(tmpdir(), 'idx-rollup-'));
const LABEL = pos[1] ?? 'rollup';
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-rollup-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_LIVE_PROJECT_TABS: '1', IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` }; // IDX-955: project tabs are off by default (#737); this check drives the top strip
const facts = {};

let run; let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('window ready', () => M.eval(`!!window.idx && !!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page], [data-placement]')`));
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  await M.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  const mk = async (name) => { const path = join(DIR, 'projects', name); mkdirSync(path, { recursive: true }); const p = await host.call('project.create', { path }); await openProject(M, p.id); return p; };
  const front = await mk('front');
  const back = await mk('back');
  const chatFront = await host.call('session.create', { projectId: front.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const done = await host.call('session.create', { projectId: back.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const asker = await host.call('session.create', { projectId: back.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  const status = async (id) => (await host.call('session.list', { projectId: back.id })).find((x) => x.id === id)?.status;
  // IDX-1259: the header has no project tabs; put "front" in front with the action ⌘1–9 and the sidebar row call.
  await M.eval(`window.__idxTest.actions.openProject(${JSON.stringify(front.id)})`);
  await until('front chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${chatFront.id}"] button')`), 15000);
  await M.eval(`document.querySelector('[data-chat-row="${chatFront.id}"] button').click()`);
  await until('front in front', () => M.eval(`window.__idxTest.getState().activeProjectId === ${JSON.stringify(front.id)}`), 10000);
  // IDX-1433: every open project's row starts open now (the v5 sidebar); fold "back" so a reply in it rolls up onto its folded row, as this check intends.
  await M.eval(`window.__idxTest.actions.toggleExpanded(${JSON.stringify(back.id)}, false)`);
  await sleep(600);

  /** What a person can see: the back row's one roll-up mark (sidebar/marks.tsx RowMark: needs | failed | running), the row's fold state, the order of rows, and whether the header draws a project tab strip (IDX-1259: it must not). */
  const read = () => M.eval(`(() => {
    const row = document.querySelector('[data-project-row="${back.id}"]');
    const m = row?.querySelector(':scope > div [data-row-mark-kind]') ?? null;
    const shown = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); if (!(r.width > 0 && r.height > 0)) return false;
      for (let e = el; e && e !== document.body; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.opacity === '0' || cs.visibility === 'hidden' || cs.display === 'none') return false; } return true; };
    return { strip: !!document.querySelector('header [data-strip-tab], header [role=tablist][aria-label=Projects]'), row: row ? { open: row.hasAttribute('data-expanded'), kind: m?.getAttribute('data-row-mark-kind') ?? null, words: m?.getAttribute('aria-label') ?? null, visible: shown(m) } : null,
      rows: [...document.querySelectorAll('[data-sidebar-section="other-projects"] [data-project-row]')].map((r) => r.getAttribute('data-project-row')),
      // v5 rows (IDX-1259) carry no unread dot: an unread chat reads in full ink and says "Done" in its row description until it is read.
      chatDot: /(^| · )(Done|New reply)( · |$)/.test(document.querySelector('[data-chat-row="${done.id}"] > button')?.getAttribute('aria-description') ?? '') };
  })()`);
  const shot = async (tag) => { if (!SHOTS) return; for (const t of ['dark', 'light']) { await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] }); await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`); await sleep(300); await M.shot(join(OUT, `${LABEL}-${tag}-${t}.png`)); } };

  facts.start = await read();
  await shot('0-start');
  check('at rest: the folded back row carries no mark, and the header draws no project tab strip', !facts.start.strip && facts.start.row?.open === false && facts.start.row.kind === null, facts.start);

  // 1. A reply lands in "back" while you are in "front".
  // IDX-1433: the v5 sidebar (IDX-1259, #1222) rolls up only needs you > failed > working onto a folded project row; an unread reply is NOT rolled up
  // any more (the row shows its age; the chat's own dot shows when the project is open). So a landed reply must leave the folded row without a mark.
  await host.call('session.send', { id: done.id, input: { text: 'hello there', attachments: [] } });
  await until('reply landed (unread)', () => M.eval(`window.__idxTest.getState().attention.some((a) => a.sessionId === ${JSON.stringify(done.id)} && a.kind === 'done')`), 20000);
  await sleep(500);
  facts.reply = await read();
  await shot('1-new-reply');
  check('new reply: the folded back row shows no roll-up mark (only needs you, failed and working roll up)', facts.reply.row?.open === false && facts.reply.row.kind === null, facts.reply.row);
  check('new reply: the header draws no project tab (IDX-1259)', !facts.reply.strip, facts.reply);
  check('new reply: nothing reordered (rows)', JSON.stringify(facts.reply.rows) === JSON.stringify(facts.start.rows), { before: facts.start, after: facts.reply });

  // 2. A chat in "back" asks for approval: needs you wins.
  await host.call('session.send', { id: asker.id, input: { text: '!ask', attachments: [] } });
  await until('asker needs you', async () => (await status(asker.id)) === 'needs_you', 20000);
  await sleep(600);
  facts.needs = await read();
  await shot('3-needs-you');
  // The sidebar's Needs you group is retired (IDX-1221); the chat waits in the store (the Inbox and bell list it) and its folded project row carries the mark.
  const waiting = await M.eval(`window.__idxTest.getState().sessions[${JSON.stringify(asker.id)}]?.status`);
  check('needs you: the chat waits on you; the header draws no project tab (IDX-1259)', !facts.needs.strip && waiting === 'needs_you', { strip: facts.needs.strip, waiting });
  check('needs you: the folded row shows the needs-you mark (on screen), in words', facts.needs.row?.kind === 'needs' && facts.needs.row.visible === true && facts.needs.row.words === PROJECT_ROLLUP.copy.waiting(1), facts.needs.row);
  await host.call('session.interrupt', { id: asker.id }).catch(() => undefined);
  await until('asker no longer needs you', async () => (await status(asker.id)) !== 'needs_you', 20000).catch(() => undefined);
  await sleep(600);
  facts.afterAsk = await read();
  check('after the approval is gone: the mark clears (the reply stays unread without one)', facts.afterAsk.row?.kind !== 'needs' && facts.afterAsk.row?.kind !== 'failed', facts.afterAsk.row);

  // 3. Open the project: its chat carries the dot, the project row carries none; reading the chat clears the dot.
  await M.eval(`window.__idxTest.actions.toggleExpanded(${JSON.stringify(back.id)}, true)`);
  await until('back project lists its chats', () => M.eval(`!!document.querySelector('[data-project-row="${back.id}"][data-expanded] [data-chat-row="${done.id}"], [data-show-all-chats="${back.id}"]')`), 5000);
  await M.eval(`document.querySelector('[data-show-all-chats="${back.id}"]')?.click()`);
  await until('back chat row', () => M.eval(`!!document.querySelector('[data-chat-row="${done.id}"]')`), 10000);
  facts.expanded = await read();
  check('expanded: the chat row says it is unread (Done) and the project row carries no mark', facts.expanded.chatDot && facts.expanded.row?.kind === null, facts.expanded);
  await M.eval(`document.querySelector('[data-chat-row="${done.id}"]')?.querySelector('button')?.click()`);
  await until('read', () => M.eval(`!window.__idxTest.getState().attention.some((a) => a.sessionId === ${JSON.stringify(done.id)} && a.kind === 'done')`), 15000);
  await sleep(500);
  facts.read = await read();
  await shot('4-read');
  check('read: the chat dot clears and the project row stays without a mark', !facts.read.chatDot && facts.read.row?.kind === null, facts.read);
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  host?.close();
  if (run) await run.close();
}
writeFileSync(join(OUT, `${LABEL}.json`), JSON.stringify({ facts, checks: list }, null, 2));
const passed = list.filter((x) => x.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(process.exitCode || (passed === list.length && list.length > 0 ? 0 : 1));
