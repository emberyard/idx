#!/usr/bin/env node
// A copy per chat (ticket 625): run before a release that touches the branch badge, the setup command, or safe delete, after `pnpm build`.
//
//   scripts/live/live-lock.sh worktrees pnpm live:worktrees [outDir]
//
// Hidden scratch IDX (fake driver, scratch data dir and HOME, CDP only). A real temp git repo:
//   a chat on a non-default branch (copies off) shows a badge and is not a copy ->
//   copies on, setup command `echo setup-ok`, a new chat gets a worktree, the badge names that branch, the Worked row has the output ->
//   a dirty file is listed by preview -> remove keeps the branch and drops the folder -> undo puts the folder back.
// Exit 0 only when every check passes.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, launch, log, openProject, rendererFor, results, until, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-worktrees-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-worktrees-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const { list, check } = results();
const LAB = 'chats.worktree-per-task';
const ident = ['-c', 'user.name=IDX', '-c', 'user.email=idx@localhost'];
const git = (cwd, args) => execFileSync('git', ['-C', cwd, ...ident, ...args], { encoding: 'utf8' });

let run;
try {
  const path = join(DIR, 'projects', 'alpha');
  mkdirSync(path, { recursive: true });
  git(path, ['init', '-b', 'main']);
  writeFileSync(join(path, 'readme.txt'), 'one\n');
  git(path, ['add', 'readme.txt']);
  git(path, ['commit', '-m', 'start']);
  git(path, ['checkout', '-b', 'feature']);

  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const alpha = await host.call('project.create', { path });
  const off = await host.call('labs.set', { id: LAB, state: 'off' });
  check('the copy switch exists and ships on, and this run turned it off', off.features.some((f) => f.id === LAB && f.ships === 'on' && f.state === 'off'), off.features.filter((f) => f.id === LAB));

  const plain = await host.call('session.create', { projectId: alpha.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask', title: 'On feature' });
  const plainBadge = await until('feature badge', async () => {
    const b = (await host.call('branch.badges', { ids: [plain.id] })).badges.find((x) => x.sessionId === plain.id);
    return b?.branch === 'feature' ? b : null;
  }, 20_000);
  check('a chat on a non-default branch shows feature, clean, and is not a copy', plainBadge && plainBadge.dirty === false && plainBadge.copy === false && plainBadge.worktree === false, plainBadge);

  await host.call('labs.set', { id: LAB, state: 'on' });
  await host.call('worktree.setupSet', { projectId: alpha.id, command: 'echo setup-ok' });
  const copyChat = await host.call('session.create', { projectId: alpha.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask', title: 'Own copy', ownCopy: true }); // IDX-1433: a chat works in the project folder unless it asks for a copy (CHAT_SURFACE.defaultOwnCopy false; the branch chip's "Work in a copy")
  const badge = await until('copy badge', async () => {
    const b = (await host.call('branch.badges', { ids: [copyChat.id] })).badges.find((x) => x.sessionId === copyChat.id);
    return b?.copy && b.branch.startsWith('idx/') ? b : null;
  }, 20_000);
  check('the new chat has its own branch and copy', !!badge, badge);
  const msgs = await until('setup row', async () => {
    const m = await host.call('session.messages', { id: copyChat.id, limit: 50 });
    const text = JSON.stringify(m.messages);
    return text.includes('setup-ok') ? text : null;
  }, 30_000);
  check('setup ran once and the output is on a Worked row', msgs.includes('Setup') && msgs.includes('setup-ok') && !msgs.includes('"isError":true'), msgs.slice(0, 400));

  const preview0 = await host.call('worktree.preview', { id: copyChat.id });
  writeFileSync(join(preview0.path, 'new.txt'), 'kept\n');
  const preview = await host.call('worktree.preview', { id: copyChat.id });
  check('preview names the unsaved file', preview.dirtyLines.some((l) => l.includes('new.txt')) && preview.working === false, preview);

  const st = (await host.call('session.list', { projectId: alpha.id })).find((s) => s.id === copyChat.id);
  if (st?.status === 'working' || st?.status === 'needs_you') await host.call('session.interrupt', { id: copyChat.id });
  await until('copy idle', async () => {
    const row = (await host.call('session.list', { projectId: alpha.id })).find((s) => s.id === copyChat.id);
    return row && row.status !== 'working' && row.status !== 'needs_you' ? row : null;
  }, 20_000);

  const removed = await host.call('worktree.remove', { id: copyChat.id });
  const branches = git(path, ['branch', '--list', badge.branch]);
  check('remove keeps the branch and drops the folder', removed.branch === badge.branch && branches.includes(badge.branch) && !existsSync(preview.path), { branches, path: preview.path });
  check('the saved file is on the branch', git(path, ['show', `${badge.branch}:new.txt`]).trim() === 'kept');

  const back = await host.call('worktree.undo', { undoId: removed.undoId });
  check('undo puts the copy back', back.restored === true && existsSync(join(preview.path, 'new.txt')) && readFileSync(join(preview.path, 'new.txt'), 'utf8') === 'kept\n');

  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const C = await rendererFor(PORTS, first.id);
  await openProject(C, alpha.id);
  await until('sidebar', () => C.eval(`!!document.querySelector('[data-sidebar-section]')`));
  await C.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await until('chat row', () => C.eval(`!!document.querySelector('[data-chat-row="${copyChat.id}"]')`), 8000);
  // Ticket 1183: the one-line row has no branch badge. The branch is the row's hover text (aria-description).
  // The branch arrives with the badge poll, a moment after the row is on screen.
  const rowText = await until('row badge', () => C.eval(`(() => { const t = document.querySelector('[data-chat-row="${copyChat.id}"] button')?.getAttribute('aria-description') ?? ''; return t.includes(${JSON.stringify(badge.branch)}) ? t : null; })()`), 15_000);
  check('the sidebar row names the branch in its hover text', typeof rowText === 'string' && rowText.includes(badge.branch), rowText);
  await C.eval(`document.querySelector('[data-chat-row="${copyChat.id}"] button').click()`);
  await until('chat open', () => C.eval(`!!document.querySelector('button[aria-label="More chat actions"]')`), 10_000);
  await C.eval(`document.querySelector('button[aria-label="More chat actions"]').click()`);
  await until('chat menu', () => C.eval(`!!document.querySelector('[role=menu]')`), 4000);
  await C.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => x.innerText.trim().startsWith('All actions'))?.click()`);
  const header = await until('header branch', async () => {
    const hit = await C.eval(`(() => { const i = [...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => (x.innerText || '').includes('Copy branch name')); return i ? (i.innerText + ' ' + (i.getAttribute('aria-description') ?? '') + ' ' + (i.getAttribute('title') ?? '')) : null; })()`);
    if (hit && hit.includes(badge.branch)) return hit;
    await C.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`);
    await C.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => (x.innerText || '').trim().startsWith('All actions'))?.click()`);
    return null;
  }, 12_000);
  check('the chat menu names the same branch', typeof header === 'string' && header.includes(badge.branch), header);

  // Ticket 804: a conflicted copy offers Resolve with the CLI. The click fills the message box and does not send.
  writeFileSync(join(path, 'a.txt'), 'main side\n');
  git(path, ['add', 'a.txt']);
  git(path, ['commit', '-m', 'main side']);
  writeFileSync(join(preview.path, 'a.txt'), 'copy side\n');
  git(preview.path, ['add', 'a.txt']);
  git(preview.path, ['commit', '-m', 'copy side']);
  let conflicted = false;
  try { git(preview.path, ['merge', 'feature']); } catch { conflicted = true; }
  check('the copy has a merge conflict', conflicted && existsSync(join(preview.path, 'a.txt')));
  const conflicts = await host.call('worktree.conflicts', { id: copyChat.id });
  check('conflicts names the file and the prompt keeps both intents', conflicts.files.some((f) => f.path === 'a.txt' && f.markers >= 1) && conflicts.prompt.includes('Resolve, keep both intents, run tests.'), conflicts);
  await C.eval(`document.querySelector('[data-chat-row="${copyChat.id}"] button').click()`);
  // Resolve left the header chip for the chat … menu (More ▸ Resolve with Claude). The row appears after the conflict poll, so the menu is opened again until it is there.
  const resolveBtn = await until('resolve button', async () => {
    const hit = await C.eval(`(() => { const i = [...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => /Resolve with Claude/.test(x.innerText || '')); return i ? i.innerText.replace(/\\s+/g, ' ').trim() : null; })()`);
    if (hit) return hit;
    await C.eval(`document.querySelector('[role=menu]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`).catch(() => undefined);
    await C.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`);
    await C.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => (x.innerText || '').trim().startsWith('All actions'))?.click()`);
    return null;
  }, 20_000);
  check('the chat shows Resolve with Claude and does not send on its own', typeof resolveBtn === 'string' && resolveBtn.startsWith('Resolve with Claude'), resolveBtn);
  const beforeMsgs = JSON.stringify(await host.call('session.messages', { id: copyChat.id, limit: 20 }));
  await C.eval(`[...document.querySelectorAll('[role=menuitem], [role=listbox] [role=option]')].find((x) => /Resolve with Claude/.test(x.innerText))?.click()`);
  const box = await until('prompt in the box', () => C.eval(`document.querySelector('textarea')?.value ?? ''`), 8000);
  const afterMsgs = JSON.stringify(await host.call('session.messages', { id: copyChat.id, limit: 20 }));
  check('the prompt is in the message box and nothing was sent', typeof box === 'string' && box.includes('a.txt') && box.includes('Resolve, keep both intents, run tests.') && afterMsgs === beforeMsgs, box.slice(0, 240));

  mkdirSync(join(preview.path, 'node_modules'), { recursive: true });
  writeFileSync(join(preview.path, 'node_modules', 'kept.js'), 'nope');
  writeFileSync(join(preview.path, 'keep-source.txt'), 'source');
  await C.eval(`window.__idxTest.setState({ view: 'settings', settingsSection: 'data' })`);
  const copyRow = await until('copies list', () => C.eval(`document.querySelector('[data-chat-copy="${copyChat.id}"]')?.innerText ?? null`), 10_000);
  check('a copy used today is listed and has no reclaim button', typeof copyRow === 'string' && copyRow.includes('Used recently') && !copyRow.includes('Reclaim disk space'), copyRow);
  writeFileSync(join(OUT, 'badges.json'), JSON.stringify({ plainBadge, badge, rowText, header, conflicts, box, copyRow }, null, 2));
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 800));
} finally {
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
