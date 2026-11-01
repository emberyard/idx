#!/usr/bin/env node
// Ticket 757 slice 2. Hidden scratch app, fake driver, no real CLI.
// A compaction summary opens the card above Send. Approve does not send.
// A note is saved. The message box stays as it was.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, livePorts, openProject, rendererFor, results, sleep, until } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-review-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-review-scratch-')));
const FILE = join(DIR, 'CLAUDE.md');
writeFileSync(FILE, 'one\n');
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const SUMMARY = 'Kept the skill review. Dropped the earlier turns.';
const NOTE = 'Look at the skill list';
let run;
let host;

try {
  run = await launch(DIR, PORTS, { IDX_CONTEXT_FILE: FILE });
  host = await hostRpc(DIR);
  await until('host', () => host.call('host.ping', {}).then(() => true), 20000);
  const project = await host.call('project.create', { path: DIR, name: 'review' });
  await host.call('labs.set', { id: 'chats.context-changes', state: 'on' });
  await host.call('labs.set', { id: 'chats.context-review', state: 'on' });
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: chat.id, input: { text: '!ctx' } });
  await until('first snapshot', async () => {
    const v = await host.call('session.contextChanges', { sessionId: chat.id });
    return v?.current ? v : null;
  }, 15000);
  writeFileSync(FILE, 'one\ntwo\n');
  await sleep(20);
  await host.call('session.send', { id: chat.id, input: { text: '!ctx2' } });
  await until('compaction summary', async () => {
    const v = await host.call('session.contextChanges', { sessionId: chat.id });
    return v?.current?.compactionSummary === SUMMARY ? v : null;
  }, 15000);
  const before = (await host.call('session.messages', { id: chat.id, limit: 50 })).messages.length;

  const firstWin = await until('window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, firstWin.id);
  await until('renderer', () => M.eval(`!!window.__idxTest`), 30000);
  await openProject(M, project.id);
  await M.eval(`window.__idxTest.actions.openChat(${JSON.stringify(project.id)}, ${JSON.stringify(chat.id)})`);
  await until('card', () => M.eval(`!!document.querySelector('[data-testid=context-review]')`), 15000);
  const beforeBox = await M.eval(`document.querySelector('form[aria-label=Composer] textarea')?.value ?? ''`);
  const cardText = await M.eval(`document.querySelector('[data-testid=context-review]')?.innerText ?? ''`);
  check('the card names the compaction and says the CLI already applied it', cardText.includes('Review the compaction') && cardText.includes('already applied'), cardText);
  const summaryShown = await M.eval(`document.querySelector('[data-testid=context-review-summary]')?.innerText ?? ''`);
  check('the summary is on the card', summaryShown.includes('Kept the skill review'), summaryShown);

  await M.eval(`document.querySelector('[data-testid=context-review-edit]').click()`);
  await sleep(100);
  await M.eval(`
    const el = document.querySelector('[data-testid=context-review-editor]');
    const proto = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
    proto.set.call(el, ${JSON.stringify(NOTE)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
  `);
  await M.eval(`document.querySelector('[data-testid=context-review-save]').click()`);
  await sleep(100);
  await M.eval(`document.querySelector('[data-testid=context-review-approve]').click()`);
  await until('card gone', async () => {
    const there = await M.eval(`!!document.querySelector('[data-testid=context-review]')`);
    return there ? null : true;
  }, 5000);
  const afterBox = await M.eval(`document.querySelector('form[aria-label=Composer] textarea')?.value ?? ''`);
  const note = await M.eval(`document.querySelector('[data-testid=context-review-note]')?.innerText ?? ''`);
  check('approve leaves the box as it was and keeps the note', afterBox === beforeBox && note.includes(NOTE), { beforeBox, afterBox, note });
  const after = (await host.call('session.messages', { id: chat.id, limit: 50 })).messages.length;
  check('approve does not send', after === before, { before, after });
} finally {
  host?.close();
  await run?.close();
}
const failed = list.filter((r) => !r.ok);
console.log(`${list.length - failed.length}/${list.length} passed`);
process.exit(failed.length > 0 ? 1 : 0);
