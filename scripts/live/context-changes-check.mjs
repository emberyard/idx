#!/usr/bin/env node
// Ticket 757 slice 1. Hidden scratch app, fake driver, no real CLI.
// Two turns: the second adds the skill "review", a compaction, and a newer mtime on the memory file.
// The context popover shows Since last reply. The summary is stored and is not in the transcript.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, livePorts, openProject, rendererFor, results, sleep, until } from './lib.mjs';
import { CONTEXT_CHANGES, CLI_FEATURES } from '../../packages/protocol/src/config.ts';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-ctx-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-ctx-scratch-')));
const FILE = join(DIR, 'CLAUDE.md');
writeFileSync(FILE, 'one\n');
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const SUMMARY = 'Kept the skill review. Dropped the earlier turns.';
let run;
let host;

try {
  run = await launch(DIR, PORTS, { IDX_CONTEXT_FILE: FILE });
  host = await hostRpc(DIR);
  await until('host', () => host.call('host.ping', {}).then(() => true), 20000);
  const project = await host.call('project.create', { path: DIR, name: 'ctx' });
  await host.call('labs.set', { id: 'chats.context-changes', state: 'on' });
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: chat.id, input: { text: '!ctx' } });
  const first = await until('first snapshot', async () => {
    const v = await host.call('session.contextChanges', { sessionId: chat.id });
    return v?.current && !v.diff?.hasPrevious ? v : null;
  }, 15000);
  check('first turn stores a snapshot and no earlier reading', first.current.reason === 'turn' && first.current.compactionSummary === null);

  writeFileSync(FILE, 'one\ntwo\n');
  await sleep(20);
  await host.call('session.send', { id: chat.id, input: { text: '!ctx2' } });
  const second = await until('second snapshot', async () => {
    const v = await host.call('session.contextChanges', { sessionId: chat.id });
    return v?.diff?.hasPrevious && v.diff.filesEdited.includes(FILE) ? v : null;
  }, 15000);
  check('second turn diffs one added skill, the edited file and a compaction', 
    second.diff.slices.find((s) => s.key === 'skills')?.added?.includes('review') === true && second.current.reason === 'compaction' && second.current.compactionSummary === SUMMARY);
  const transcript = JSON.stringify((await host.call('session.messages', { id: chat.id, limit: 50 })).messages);
  check('the compaction summary is not in the transcript', !transcript.includes(SUMMARY));

  const firstWin = await until('window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, firstWin.id);
  await until('renderer', () => M.eval(`!!window.__idxTest`), 30000);
  await openProject(M, project.id);
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(project.id)}, ${JSON.stringify(chat.id)})`);
  // IDX-1433 (IDX-1259 polish, owner 21 Nov): the ring is never hidden and its popover IS the Context window readout (chat menu row and header-hides-ring are retired).
  const ring = await until('context ring', async () => (await M.eval(`!!document.querySelector('[data-testid=context-ring]')`)) || null, 15000);
  check('810: the ring is in the composer (never hidden)', ring === true, ring);
  await M.eval(`document.querySelector('[data-testid=context-ring]')?.click()`);
  const usage = await until('context usage', async () => {
    const t = await M.eval(`document.querySelector('[data-testid=context-ring-panel]')?.innerText ?? ''`);
    return /Context .+\/.+/.test(t) ? t : null;
  }, 8000);
  check('810: the ring popover says how much of the window is used', /Context .+\/.+/.test(usage), usage);
  const shares = await until('map shares', async () => {
    const t = await M.eval(`document.querySelector('[data-testid=context-ring-rows]')?.innerText ?? ''`);
    return t.includes('Messages') && t.includes('Skills') && t.includes('%') ? t : null;
  }, 8000);
  check('810: the ring popover lists the categories the CLI sent, as shares', /Messages/.test(shares) && /Skills/.test(shares) && /%/.test(shares), shares);
  // The chat menu's Context window readout (and its Since last reply section) is still the header popover: the label comes from config, in the menu or under More.
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(300);
  await M.eval(`document.querySelector('[aria-label="More chat actions"]')?.click()`);
  await until('chat menu', () => M.eval(`!!document.querySelector('[role=menu]')`), 8000);
  const LABEL = JSON.stringify(CLI_FEATURES.contextMenu);
  const opened = await until('context window row', async () => {
    const hit = await M.eval(`(() => { const find = () => [...document.querySelectorAll('[role^=menuitem]')].find((e) => (e.innerText ?? '').trim().startsWith(${LABEL})); let row = find(); if (!row) { [...document.querySelectorAll('[role^=menuitem]')].find((e) => /^More\\b/.test(e.innerText ?? ''))?.click(); row = find(); } if (!row) return false; row.click(); return true; })()`);
    return hit ? true : null;
  }, 8000);
  check('810: the chat menu opens Context window', opened === true, opened);
  await until('context usage', async () => /Memory \d+% full/.test(await M.eval(`document.querySelector('[role=dialog]')?.innerText ?? ''`)) || null, 8000);
  await sleep(200);
  await M.eval(`document.querySelector('[data-testid=context-map-toggle]')?.click()`);
  const text = await until('popover diff', async () => {
    const t = await M.eval(`document.querySelector('[data-testid=context-changes]')?.innerText ?? ''`);
    return t.includes('1 added') && t.includes('CLAUDE.md edited') ? t : null;
  }, 15000);
  check('the popover says Since last reply, one skill added and the file edited', text.includes(CONTEXT_CHANGES.title) && text.includes('+6.1k') && !text.includes(SUMMARY), text);
} finally {
  host?.close();
  await run?.close();
}
const failed = list.filter((r) => !r.ok);
console.log(`${list.length - failed.length}/${list.length} passed`);
process.exit(failed.length > 0 ? 1 : 0);
