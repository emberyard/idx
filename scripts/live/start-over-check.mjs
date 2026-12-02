#!/usr/bin/env node
// Start-over check (IDX-375): live, hidden, scratch. Run after `pnpm build`:  scripts/live/live-lock.sh startover pnpm live:startover [outDir]
// Fake `claude` (fake-claude.mjs with FAKE_CLAUDE_REAL_STORE=1 and FAKE_CLAUDE_REFUSE_FILE) behaves like the real CLI's store: a fresh
// `--session-id` writes start-up lines only, a second `--session-id` over that file is "Session ID ... is already in use", `--resume`
// of a file with no conversation is "No conversation found". No real sign-in, model or browser. CDP/RPC only.
//   1. An existing chat with nothing in it says so ("This chat has no messages yet"), it does not offer to "Start a chat".
//   2. Open it in the terminal, kill that CLI, open it again: the CLI is started under a NEW id (never the burnt one), never refused.
//   3. When the CLI does refuse ("already in use" / "No conversation found"): one calm line in the terminal area with
//      "Start this chat over"; one click gives the SAME chat a new provider id and the terminal starts it; the note goes.
//   4. The chat menu (header of the terminal view) offers "Start this chat over" for a chat with nothing said.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { START_OVER } from '../../packages/protocol/src/config.ts';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-startover-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-startover-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, 'scripts/live/fake-claude.mjs')}" "$@"\n`);
chmodSync(join(BIN, 'claude'), 0o755);
for (const rc of ['.zshenv', '.zprofile', '.zshrc']) writeFileSync(join(DIR, 'home', rc), `export PATH="${BIN}:$PATH"\n`);
const LOG = join(DIR, 'fake-claude.jsonl');
const REFUSE = join(DIR, 'refuse.txt');
const ENV = { FAKE_CLAUDE_LOG: LOG, FAKE_CLAUDE_REAL_STORE: '1', FAKE_CLAUDE_REFUSE_FILE: REFUSE, PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };
const clog = () => { try { return readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const act = (c, expr) => c.eval(`(async () => { const a = window.__idxTest.actions; const s = window.__idxTest.getState(); return ${expr}; })()`);
const text = (c) => c.eval(`document.body.innerText.replace(/\\s+/g, ' ')`);
const shot = async (c, name) => {
  await c.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 2, mobile: false });
  await sleep(500);
  const r = await c.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.data, 'base64'));
  await c.send('Emulation.clearDeviceMetricsOverride');
};

let run; let host; let W;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  W = await rendererFor(PORTS, first.id);
  await until('window ready', () => W.eval(`!!window.__idxTest && !!window.__idxTerm && !!document.querySelector('[data-placement], [data-home-page], [data-projects-page], [data-new-chat-page]') && !document.querySelector('[aria-label^=Starting]')`), 30000);
  const path = join(DIR, 'projects', 'alpha'); mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  await act(W, `a.openProject(${JSON.stringify(project.id)})`);
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask', deferStart: true });
  await sleep(800);
  await act(W, `a.selectSession(${JSON.stringify(project.id)}, ${JSON.stringify(chat.id)})`);

  // 1. honest empty copy
  // IDX-1433 (ticket 1259): an opened chat with nothing in it says START_OVER.copy.noMessagesYet; the "What should we work on?" greeting belongs to a new chat only.
  await until('empty chat copy', async () => (await text(W)).includes(START_OVER.copy.noMessagesYet), 15000).catch(() => null);
  const t1 = await text(W);
  check('1. an existing empty chat says it has no messages yet', t1.includes(START_OVER.copy.noMessagesYet) && !/What should we work on/.test(t1) && !/Start a chat/.test(t1), t1.slice(0, 300));
  check('1. ... and does not pretend to be a new draft ("Start a chat")', !/work on in/.test(t1), t1.slice(0, 300));
  await shot(W, 'startover-1-empty-chat');

  const termTab = async () => act(W, `(s.terminals[${JSON.stringify(project.id)}] ?? []).find((t) => t.inChat)?.id ?? null`);
  const providerId = async () => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === chat.id)?.providerSessionId;
  const starts = () => clog().filter((e) => e.event === 'start' && e.args.includes('--session-id'));
  const lastPid = () => clog().filter((e) => e.event === 'start').at(-1)?.pid;
  const reopen = async () => {
    await act(W, `a.returnToChat(${JSON.stringify(chat.id)})`).catch(() => null);
    await sleep(800);
    await act(W, `a.openChatTerminal(${JSON.stringify(chat.id)})`);
  };

  // 2. the burnt id is never reused
  await act(W, `a.openChatTerminal(${JSON.stringify(chat.id)})`);
  await until('first start', () => starts().length >= 1, 30000);
  const id1 = starts()[0].sessionId;
  check('2. the first terminal start uses --session-id', !!id1, starts());
  const transcript = join(DIR, 'home', '.claude', 'projects', realpathSync(path).replace(/[^A-Za-z0-9]/g, '-'), `${id1}.jsonl`);
  await until('start-up lines on disk', () => existsSync(transcript), 10000);
  check('2. the CLI wrote start-up lines and no conversation', !/"type":"(user|assistant)"/.test(readFileSync(transcript, 'utf8')));
  const burnt = lastPid();
  process.kill(burnt, 'SIGKILL'); // that one fake CLI, by its pid
  await until('burnt cli gone', () => { try { process.kill(burnt, 0); return null; } catch { return true; } }, 4000);
  await reopen();
  await until('second start', () => starts().length >= 2, 30000);
  const id2 = starts()[1].sessionId;
  check('2. opening it again starts under a NEW id, not the burnt one', id2 !== id1, { id1, id2 });
  check('2. the chat row carries the new id; the old transcript is untouched', (await providerId()) === id2 && existsSync(transcript), await providerId());
  check('2. the CLI did not refuse the second start', await hold('no refusal', () => !clog().some((e) => e.event === 'refused'), 1500), clog().filter((e) => e.event === 'refused'));
  check('2. no start-over note while all is well', (await W.eval(`!!document.querySelector('[data-testid=terminal-start-over]')`)) === false);

  // 3. the CLI refuses: one calm line, one click
  for (const why of ['inuse', 'noconv']) {
    const gone = lastPid();
    process.kill(gone, 'SIGKILL');
    await until(`cli gone before ${why}`, () => { try { process.kill(gone, 0); return null; } catch { return true; } }, 4000);
    writeFileSync(REFUSE, why);
    const before = starts().length;
    await reopen();
    await until(`note (${why})`, () => W.eval(`!!document.querySelector('[data-testid=terminal-start-over]')`), 30000);
    const note = await W.eval(`document.querySelector('[data-testid=terminal-start-over]').innerText.replace(/\\s+/g, ' ')`);
    check(`3. ${why}: the terminal area shows one line with Start this chat over`, /Start this chat over/.test(note) && note.length < 400, note);
    check(`3. ${why}: it says earlier history is not carried`, /not earlier history|earlier history/.test(note), note);
    await shot(W, `startover-3-${why}`);
    const refusedId = clog().filter((e) => e.event === 'refused').at(-1)?.sessionId;
    rmSync(REFUSE, { force: true });
    const titleBefore = (await host.call('session.list', { projectId: project.id })).find((x) => x.id === chat.id)?.title;
    await W.eval(`[...document.querySelectorAll('[data-testid=terminal-start-over] button')].find((b) => /Start this chat over/.test(b.innerText))?.click()`);
    await until(`new start after ${why}`, () => starts().length > before + 0 && starts().at(-1).sessionId !== refusedId, 30000);
    const idNew = starts().at(-1).sessionId;
    check(`3. ${why}: one click gives the same chat a new id and the CLI starts under it`, idNew !== refusedId && (await providerId()) === idNew, { refusedId, idNew, row: await providerId() });
    check(`3. ${why}: same chat, same title`, (await host.call('session.list', { projectId: project.id })).find((x) => x.id === chat.id)?.title === titleBefore);
    await until('note gone', async () => ((await W.eval(`!!document.querySelector('[data-testid=terminal-start-over]')`)) === false ? true : null), 15000);
    check(`3. ${why}: the note is gone and the terminal is running`, (await W.eval(`!!document.querySelector('[data-testid=terminal-start-over]')`)) === false && starts().at(-1)?.sessionId === idNew);
  }

  // 4. the chat menu (in the terminal view, where the header is; an empty chat has none in the chat view)
  await W.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`);
  await sleep(600);
  // ticket 632: Start this chat over sits under the chat menu's More ▸ group.
  await W.eval(`[...document.querySelectorAll('[role=menu] [role=menuitem], [role=listbox] [role=option]')].find((x) => x.innerText.trim().startsWith('All actions'))?.click()`); await sleep(300);
  const menu = await W.eval(`document.querySelector('[role=menu][aria-label=Chat]')?.innerText.replace(/\\s+/g, ' ') ?? ''`);
  check('4. the chat menu ▸ More lists Start this chat over', /Start this chat over/.test(menu), menu.slice(0, 300));
  await W.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
} catch (e) {
  writeFileSync(join(OUT, 'last-error.txt'), String(e.stack ?? e));
  try { // capture wide on failure: what the terminal shows, the tabs, the fake CLI's log
    const tabs = await W.eval(`JSON.stringify(Object.values(window.__idxTest.getState().terminals).flat())`);
    const ids = JSON.parse(tabs).map((t) => t.id);
    const screens = {};
    for (const id of ids) screens[id] = await W.eval(`JSON.stringify(window.__idxTerm.inspect(${JSON.stringify(id)})?.lines?.filter(Boolean).slice(-12))`);
    writeFileSync(join(OUT, 'last-error-context.json'), JSON.stringify({ tabs: JSON.parse(tabs), screens, log: clog().slice(-12), body: (await text(W)).slice(-600) }, null, 1));
    console.error(readFileSync(join(OUT, 'last-error-context.json'), 'utf8').slice(0, 3000));
  } catch { /* nothing more to capture */ }
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 600));
} finally {
  host?.close();
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED: ${failed.map((f) => f.name).join(' | ')}`);
  log(`screenshots in ${OUT}`);
  process.exit(failed.length === 0 ? 0 : 1);
}
