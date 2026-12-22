#!/usr/bin/env node
// Transcript & sidebar live check (IDX-143..149): run before a release that touches the chat view, after `pnpm build`.
//
//   node scripts/live/transcript-check.mjs [outDir]
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain or screen).
// Seeds the shapes Rahul's v0.1.16 window showed (content redacted): sandbox projects migrated from quick chats (one
// blank name, one generated name), a chat with two pasted screenshots, SessionStart hook lines, /compact stored the
// v0.1.16 way (raw <local-command-stdout> behind "Updated from terminal"), and a real Claude transcript after /compact
// (packages/adapter-claude/test/fixtures/transcripts/compact-in-idx.jsonl) that the host reads back on send. Checks:
//   1. sidebar: every project row has a name, the add-row is inside its own group, a selection copy keeps the names,
//      one row menu at a time;
//   2. no raw <local-command-*> / <command-name> text anywhere in the transcript;
//   3. no "Updated from terminal" for the CLI's own rows, before or after the live read-back of the real transcript;
//   4. hook lines are one collapsed quiet row, never a bubble;
//   5. no "$" on a subscription chat (header or turns);
//   6. pasted images read "Screenshot N", the thumbnail loads, a click enlarges it;
//   8. folds (ticket 244): a seeded turn with a failed step, edits, thinking and a subagent: the closed row names steps / failures / files,
//      opening shows the failed step, what was opened survives a chat switch and a reload, every header is a labelled button with
//      aria-expanded, no overflow from 720 to 3840 wide; 2560x1440 at 2x captures (closed, opened) go to outDir.
//   9. a hook of the user's blocked a call (ticket 313): three identical notices are one row "3 times", the card says Blocked, Copy hook message.
//  10. (IDX-661) a long turn where the agent talks between its steps: every sentence is in the flow with every fold closed, one steps
//      row per run of steps (its own count and time), thinking stays folded, Copy answer is only the last reply; 3840 and 1440 captures.
// Captures (both themes) and results JSON go to outDir. Exit 0 only when every check passes.
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as liveNav from './nav.mjs';
import { hostRpc, launch, log, rendererFor, results, ROOT, sleep, until, openAllProjects, livePorts } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-transcript-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-transcript-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
const ckey = (p) => p.replace(/[^a-zA-Z0-9]/g, '-'); // Claude Code's projects key
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGNgYGD4z8DAwMAAAAD/AwEAkZ6m0wAAAABJRU5ErkJggg==', 'base64');
const FIXTURE_ID = '0f3c9a59-7d1e-4c2b-9a8e-1f2d3c4b5a60';
const COMPACT_PROMPT = '043e12aa-482b-4b3b-a62f-8560b57fbf81'; // the fixture's /compact command row = IDX's own prompt
// IDX-661: what the agent said between its steps (it must read as a story without opening anything) and the final answer.
const STORY = [
  'I\'ll check AWS for a free 48 GB card first.',
  'AWS has no 48 GB card free, so I\'ll look at Daytona.',
  'Daytona has no L40S. A 32 GB RTX 5090 fits the model at FP8, so I\'ll request one.',
  'The Daytona RTX 5090 is already up. Running the bench now.',
  'Bench done: 1,840 tok/s on the RTX 5090 at FP8. The box is deleted.',
];
const STORY_THOUGHT = 'No L40S listed; the 5090 has 32 GB and FP8 needs about 30 GB.';

let run;
try {
  // ---------- first launch: real projects through the host ----------
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const named = await host.call('project.createSandbox', { asProject: true, name: 'proejct 1' });
  const blank = await host.call('project.createSandbox', { asProject: true, name: 'blank' });
  const generated = await host.call('project.createSandbox', { asProject: true, name: 'generated' });
  // ticket 1877: checks 1 to 11 describe the screen with Calmer screen off (stored in the database, so it holds after the relaunch). Check 12 switches it on.
  await host.call('labs.set', { id: 'ui.calm-screen', state: 'off' });
  host.close();
  await run.close();
  run = undefined;
  // The first app's DevTools port must be free before the relaunch binds it again.
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);

  // ---------- seed (the v0.1.16 shapes) ----------
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  db.prepare("UPDATE projects SET name = '   ' WHERE id = ?").run(blank.id);
  db.prepare("UPDATE projects SET name = 'chat-ab12cd' WHERE id = ?").run(generated.id);
  const now = Date.now();
  const shots = join(DIR, 'data', 'screenshots');
  mkdirSync(shots, { recursive: true });
  const s1 = join(shots, 'cc542bfe-d9cd-40cc-b1f7-47e6756211e3.png');
  const s2 = join(shots, 'c56bdd0a-08c6-453c-9cca-250659c4c21d.png');
  writeFileSync(s1, PNG); writeFileSync(s2, PNG);
  const sess = (id, projectId, title, extra = {}) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, transcript_mark)
    VALUES (?, ?, 'personal', 'claude', ?, 'idle', ?, ?, ?, ?, ?)`).run(id, projectId, title, extra.provider ?? null, now - 60_000, now - 60_000, now - 1000, extra.mark ?? null);
  let ts = now - 50_000;
  const msg = (sessionId, id, role, parts) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id, sessionId, role, JSON.stringify(parts), ts++);
  const usage = (n) => ({ type: 'usage', inputTokens: 56139, outputTokens: 288, durationMs: 5251, costUsd: 0.18, totalCostUsd: 0.18 * n, totalTokens: 57610 * n });
  const hook = (title, tone, detail) => ({ type: 'notice', kind: 'hook', tone, title, detail });
  // The chat Rahul pasted (v0.1.16 rows, words redacted).
  sess('chat-a', named.id, 'can you see this');
  msg('chat-a', 'u-1', 'user', [{ type: 'text', text: 'can you see this' }, { type: 'image', path: s1 }]);
  msg('chat-a', 'msg-1', 'assistant', [{ type: 'text', text: 'Yes, a screenshot of a home page.' }]);
  msg('chat-a', 'turn:1', 'system', [usage(1)]);
  msg('chat-a', 'u-2', 'user', [{ type: 'text', text: 'this?' }, { type: 'image', path: s2 }]);
  msg('chat-a', 'msg-2', 'assistant', [{ type: 'text', text: 'Yes, a portfolio site.' }]);
  msg('chat-a', 'turn:2', 'system', [usage(2)]);
  msg('chat-a', 'hook:a', 'system', [hook('Late-night session (after midnight). Redacted.', 'info', 'SessionStart:startup\nLate-night session')]);
  msg('chat-a', 'hook:b', 'system', [hook('SessionStart hook error', 'error', 'SessionStart:resume\nHook output looks like a JSON object but is not valid JSON')]);
  msg('chat-a', 'u-3', 'user', [{ type: 'text', text: '/compact' }]);
  msg('chat-a', 'hook:c', 'system', [hook('SessionStart hook error', 'error', 'SessionStart:compact\nnot valid JSON')]);
  msg('chat-a', 'hook:d', 'system', [hook('# claude-mem status', 'info', 'SessionStart:compact\n# claude-mem status\n\nredacted')]);
  msg('chat-a', 'compact:1', 'system', [{ type: 'notice', kind: 'compact', title: 'Conversation compacted', preTokens: 75831, postTokens: 13285 }]);
  msg('chat-a', 'turn:3', 'system', [usage(3)]);
  const markerTs = ts;
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('synced:x', 'chat-a', 'system', JSON.stringify([{ type: 'synced', source: 'terminal', count: 1 }]), markerTs);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('x', 'chat-a', 'user', JSON.stringify([{ type: 'text', text: '<local-command-stdout>Compacted </local-command-stdout>' }]), markerTs);
  ts += 2;
  msg('chat-a', 'u-4', 'user', [{ type: 'text', text: 'wow' }]);
  msg('chat-a', 'u-5', 'user', [{ type: 'text', text: 'what can you do' }]);
  msg('chat-a', 'msg-3', 'assistant', [{ type: 'thinking', text: 'Keep it short.' }, { type: 'text', text: 'Quite a lot. A long line follows: ' + 'averyveryverylongwordwithoutanybreaks'.repeat(8) }]);
  msg('chat-a', 'turn:4', 'system', [usage(4)]);
  // ticket 244: a turn with a failed step, two edits, thinking and a subagent call, for the fold checks.
  const seedFoldChat = (cid, title, p) => {
  sess(cid, named.id, title);
  const tu = (id, name, input) => ({ type: 'tool_use', id, name, input });
  const tr = (id, output, isError = false) => ({ type: 'tool_result', id, output, isError });
  msg(cid, p + '-u1', 'user', [{ type: 'text', text: 'make the tests pass' }]);
  msg(cid, p + '-a1', 'assistant', [
    { type: 'thinking', text: 'The test run fails on one case.\n\nRead the file, fix the off-by-one, run again.' },
    tu(p + '-t1', 'Bash', { command: 'pnpm test', description: 'Run the tests' }),
    tu(p + '-t2', 'Read', { file_path: '/repo/src/count.ts' }),
    tu(p + '-t3', 'Edit', { file_path: '/repo/src/count.ts', old_string: 'i <= n', new_string: 'i < n' }),
    tu(p + '-t4', 'Edit', { file_path: '/repo/src/count.test.ts', old_string: 'toBe(4)', new_string: 'toBe(3)' }),
    tu(p + '-t5', 'Bash', { command: 'pnpm build', description: 'Build it' }),
    tu(p + '-t6', 'Agent', { subagent_type: 'Explore', description: 'Look for other loops', prompt: 'find loops' }),
  ]);
  msg(cid, 'tool:' + p + '-t1', 'tool', [tr(p + '-t1', 'Exit code 1\n3 tests failed: count.test.ts', true)]);
  msg(cid, 'tool:' + p + '-t2', 'tool', [tr(p + '-t2', '     1\texport const count = (n: number) => { for (let i = 0; i <= n; i++) {} }')]);
  msg(cid, 'tool:' + p + '-t3', 'tool', [tr(p + '-t3', 'ok')]);
  msg(cid, 'tool:' + p + '-t4', 'tool', [tr(p + '-t4', 'ok')]);
  msg(cid, 'tool:' + p + '-t5', 'tool', [tr(p + '-t5', 'Exit code 0\nAll tests passed')]);
  msg(cid, 'tool:' + p + '-t6', 'tool', [tr(p + '-t6', 'No other loops found.')]);
  msg(cid, p + '-a2', 'assistant', [{ type: 'text', text: 'Fixed the off-by-one in count.ts; the tests pass now.' }]);
  msg(cid, 'turn:' + p, 'system', [{ type: 'worked', durationMs: 94000, toolCount: 6 }, usage(5), { type: 'files_changed', files: [{ path: '/repo/src/count.ts', add: 1, del: 1 }, { path: '/repo/src/count.test.ts', add: 1, del: 1 }] }]);
  };
  seedFoldChat('chat-folds', 'fold test chat', 'f');
  seedFoldChat('chat-level', 'level test chat', 'l');
  // ticket 313: the shape Rahul pasted: a sub-agent call refused by his own PreToolUse hook, and the same block notice three times.
  sess('chat-hook', named.id, 'hook block chat');
  const HOOK_MSG = 'Create the Jira sub-task first, then spawn the agent with its key in the prompt.';
  msg('chat-hook', 'hk-u1', 'user', [{ type: 'text', text: 'run the insights sweep' }]);
  msg('chat-hook', 'hk-a1', 'assistant', [{ type: 'tool_use', id: 'hk-t1', name: 'Agent', input: { subagent_type: 'Explore', description: 'Insights sweep across studies', prompt: 'sweep' } }]);
  msg('chat-hook', 'tool:hk-t1', 'tool', [{ type: 'tool_result', id: 'hk-t1', output: `PreToolUse:Agent hook error: [/repo/.claude/require_subtask.sh]: ${HOOK_MSG}`, isError: true }]);
  for (const n of [1, 2, 3]) msg('chat-hook', `hook:blk${n}`, 'system', [hook('Blocked by PreToolUse hook', 'warning', `PreToolUse:Agent\n${HOOK_MSG}`)]);
  msg('chat-hook', 'hk-a2', 'assistant', [{ type: 'text', text: 'Your hook wants a sub-task first. Creating it now.' }]);
  msg('chat-hook', 'turn:hk', 'system', [{ type: 'worked', durationMs: 4000, toolCount: 1 }, usage(6)]);
  // IDX-802: three finished sub-agents in a row, two of your prompts, and one later reply used as "new since you left".
  sess('chat-calm', named.id, 'calm long chat');
  msg('chat-calm', 'calm-u1', 'user', [{ type: 'text', text: 'first prompt in the long chat' }]);
  msg('chat-calm', 'calm-a1', 'assistant', [
    { type: 'tool_use', id: 'calm-t1', name: 'Agent', input: { subagent_type: 'Explore', description: 'Read the sidebar', prompt: 'a' } },
    { type: 'tool_use', id: 'calm-t2', name: 'Agent', input: { subagent_type: 'Explore', description: 'Read the composer', prompt: 'b' } },
    { type: 'tool_use', id: 'calm-t3', name: 'Agent', input: { subagent_type: 'Explore', description: 'Read the tray', prompt: 'c' } },
  ]);
  for (const n of [1, 2, 3]) msg('chat-calm', `tool:calm-t${n}`, 'tool', [{ type: 'tool_result', id: `calm-t${n}`, output: 'done', isError: false }]);
  msg('chat-calm', 'calm-u2', 'user', [{ type: 'text', text: 'second prompt in the long chat' }]);
  msg('chat-calm', 'calm-a2', 'assistant', [{ type: 'text', text: 'Both prompts are in.' }]);
  // A chat whose real transcript (redacted fixture) was compacted by IDX's own /compact: read back live on send.
  const projReal = realpathSync(named.path);
  const tdir = join(DIR, 'home', '.claude', 'projects', ckey(projReal));
  mkdirSync(tdir, { recursive: true });
  copyFileSync(join(ROOT, 'packages/adapter-claude/test/fixtures/transcripts/compact-in-idx.jsonl'), join(tdir, `${FIXTURE_ID}.jsonl`));
  const staleMark = JSON.stringify({ lastModified: 1, fileSize: 1, leaf: 'before-compact', rows: 40, ids: ['before-compact'] });
  sess('chat-b', named.id, 'compacted in IDX', { provider: FIXTURE_ID, mark: staleMark });
  msg('chat-b', 'b-1', 'user', [{ type: 'text', text: 'hello' }]);
  msg('chat-b', 'b-2', 'assistant', [{ type: 'text', text: 'hi' }]);
  msg('chat-b', COMPACT_PROMPT, 'user', [{ type: 'text', text: '/compact' }]);
  for (const [i, p] of [[1, blank.id], [2, blank.id], [3, generated.id], [4, generated.id]]) sess(`other-${i}`, p, `chat ${i}`);
  // IDX-661: a long turn where the agent talks between its steps (the shape of Rahul's 27 Oct GPU hunt, 13m 53s, words shortened).
  {
    const keep = ts;
    ts = now - 20 * 60_000;
    const at = (min) => { ts = now - 20 * 60_000 + min * 60_000; };
    const tu = (id, name, input) => ({ type: 'tool_use', id, name, input });
    const tr = (id, output) => msg('chat-story', `tool:${id}`, 'tool', [{ type: 'tool_result', id, output, isError: false }]);
    sess('chat-story', named.id, 'gpu story chat');
    at(0); msg('chat-story', 'st-u1', 'user', [{ type: 'text', text: 'find a 48 GB GPU for the bench' }]);
    msg('chat-story', 'st-a1', 'assistant', [{ type: 'text', text: STORY[0] }, tu('st-t1', 'Bash', { command: 'aws ec2 describe-instance-type-offerings --filters g6e', description: 'List AWS 48 GB offerings' }), tu('st-t2', 'Bash', { command: 'aws service-quotas list', description: 'Check the GPU quota' })]);
    at(2); tr('st-t1', 'none in us-east-1'); tr('st-t2', 'G and VT: 0 vCPU');
    msg('chat-story', 'st-a2', 'assistant', [{ type: 'text', text: STORY[1] }, tu('st-t3', 'Bash', { command: 'daytona gpu list', description: 'List Daytona GPUs' }), tu('st-t4', 'Read', { file_path: '/repo/bench/requirements.md' })]);
    at(5); tr('st-t3', 'H100 80GB, RTX 5090 32GB'); tr('st-t4', 'needs 30 GB at FP8');
    msg('chat-story', 'st-a3', 'assistant', [{ type: 'thinking', text: STORY_THOUGHT }, { type: 'text', text: STORY[2] }, tu('st-t5', 'Bash', { command: 'daytona sandbox create --gpu rtx-5090', description: 'Request an RTX 5090' })]);
    at(9); tr('st-t5', 'sandbox gpu-5090 running');
    msg('chat-story', 'st-a4', 'assistant', [{ type: 'text', text: STORY[3] }, tu('st-t6', 'Bash', { command: 'python bench.py --fp8', description: 'Run the bench' }), tu('st-t7', 'Bash', { command: 'daytona sandbox delete gpu-5090', description: 'Tear the box down' })]);
    at(13); tr('st-t6', '1840 tok/s'); tr('st-t7', 'deleted');
    msg('chat-story', 'st-a5', 'assistant', [{ type: 'text', text: STORY[4] }]);
    msg('chat-story', 'turn:st', 'system', [{ type: 'worked', durationMs: 833_000, toolCount: 7 }, usage(7)]);
    ts = keep;
  }
  db.close();

  // ---------- relaunch on the seeded data ----------
  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 3`));
  const theme = (t) => M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}`);
  // IDX-1433: the sidebar no longer lists a project's chats by title ("This project" is gone), so a chat is opened by its title through the store (nav.mjs).
  // IDX-1433 (ticket 1191, IDX-1223): a closed Worked row names its steps by kind ("Read 1 file · ran 2 commands · edited 2 files · +2−2 · 1 failed · 1m 34s"), not "5 steps":
  // the step count is the sum of the numbers of its kind segments.
  const stepsOf = (t) => (t ?? '').split(' · ').reduce((n, seg) => n + Number(/^(?:read|ran|edited|wrote|searched|used|fetched|listed)\s+(\d+)\s/i.exec(seg.trim())?.[1] ?? 0), 0);
  const clickChat = async (re) => {
    const rows = await host.call('session.list', {});
    const r = rows.find((x) => re.test(x.title ?? ''));
    if (!r) throw new Error(`no chat titled ${re}`);
    await liveNav.chat(M, r.id, { projectId: r.projectId });
  };

  // 1. sidebar
  // Expanded projects list their chats, so the copy below holds chat names as well as project names.
  await M.eval(`window.__idxTest.actions.setNav({ expanded: window.__idxTest.getState().windowProjectIds })`);
  await sleep(700);
  await sleep(600);
  const side = await M.eval(`(() => {
    const rows = [...document.querySelectorAll('[data-project-row]')].map((li) => ({
      name: li.querySelector('[data-project-open]')?.innerText.split('\\n')[0].trim() ?? '',
      // #1146/#1259: the hover + is gone (New chat has three doors); only an EMPTY project keeps its "New chat in" text row, and it must name its own project.
      addInOwnGroup: [...li.querySelectorAll('[data-new-chat-in]')].every((b) => b.getAttribute('data-new-chat-in') === li.getAttribute('data-project-row')) && !li.querySelector('[data-row-new-chat]'),
      newChatRows: li.querySelectorAll('[data-new-chat-in]').length,
    }));
    const nav = document.querySelector('nav[aria-label=Sidebar]');
    const r = document.createRange(); r.selectNodeContents(nav);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    const copy = sel.toString(); sel.removeAllRanges();
    const strayNewChat = [...document.querySelectorAll('nav[aria-label=Sidebar] [data-new-chat-in]')].filter((b) => !b.closest('[data-project-row]')).length;
    return { rows, strayNewChat, copy, draggableAtRest: nav.querySelectorAll('[draggable=true]').length };
  })()`);
  check('1 sidebar: every project row shows a name (blank/generated → Untitled sandbox)', side.rows.length >= 3 && side.rows.every((r) => r.name && /proejct 1|Untitled sandbox/.test(r.name)), side.rows);
  // IDX-1433 (IDX-1259): the sidebar draws no "New chat in" row per project any more (`[data-new-chat-in]` is gone); what still applies is that none is stray outside a project group.
  check('1 sidebar: no "New chat in" row sits outside a project group', side.strayNewChat === 0, { rows: side.rows, stray: side.strayNewChat });
  check('1 sidebar: a selection copy keeps project and chat names (no draggable rows at rest)', side.draggableAtRest === 0 && /proejct 1/.test(side.copy) && /can you see this/i.test(side.copy), { draggableAtRest: side.draggableAtRest, copy: side.copy.slice(0, 300) });
  const menus = await M.eval(`(async () => {
    const rows = [...document.querySelectorAll('[data-project-open]')];
    rows[0].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    rows[1].focus(); rows[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true }));
    await new Promise((r) => setTimeout(r, 300));
    const n = document.querySelectorAll('[role=menu]').length;
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); // closes it (as a click outside)
    await new Promise((r) => setTimeout(r, 300));
    return n;
  })()`);
  check('1 sidebar: one row menu at a time', menus === 1, { menus });
  for (const t of ['light', 'dark']) { await theme(t); await sleep(250); await M.shot(join(OUT, `sidebar-${t}.png`)); }

  // 2–6 on the pasted chat (IDX-180/IDX-219: chat titles are shown capitalised, so the title is matched case-insensitively)
  await clickChat(/can you see this/i);
  await until('chat open', () => M.eval(`/Late-night|SessionStart hooks/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  await sleep(800);
  const chat = await M.eval(`(() => {
    const log = document.querySelector('[role=log]');
    const text = log.innerText;
    const header = document.querySelector('[data-testid=session-usage]')?.innerText ?? null;
    const imgs = [...log.querySelectorAll('[aria-label="Attached images"] img')].map((i) => i.naturalWidth);
    const bubbles = [...log.querySelectorAll('[data-bubble]')].map((b) => b.innerText);
    const hookRow = log.querySelector('[data-hook-group]');
    return { text, header, imgs, bubbles, hookGroup: hookRow?.getAttribute('data-hook-group') ?? null,
      hookCollapsed: hookRow?.querySelector('button')?.getAttribute('aria-expanded') === 'false',
      overflowX: log.scrollWidth > log.clientWidth + 1 };
  })()`);
  check('2 no raw CLI wrappers in the transcript', !/<\/?(local-command|command-name|command-message|bash-|system-reminder)/.test(chat.text), chat.text.slice(0, 200));
  check('3 no "Updated from terminal" for the CLI\'s own rows (stored by v0.1.16)', !/Updated from terminal/.test(chat.text));
  check('4 hook lines are one collapsed quiet row, never a bubble', chat.hookGroup !== null && chat.hookCollapsed && !chat.bubbles.some((b) => /SessionStart|claude-mem|Late-night/.test(b)), { hookGroup: chat.hookGroup, bubbles: chat.bubbles });
  check('5 no "$" on a subscription chat (header and turns)', chat.header === null && !/\$\d/.test(chat.text), { header: chat.header });
  check('6 pasted images read "Screenshot N" and their thumbnails load', /Screenshot 1/.test(chat.text) && /Screenshot 2/.test(chat.text) && !/cc542bfe/.test(chat.text) && chat.imgs.length === 2 && chat.imgs.every((w) => w > 0), { imgs: chat.imgs });
  check('7 long unbroken lines do not widen the transcript', !chat.overflowX);
  // 9. (IDX-326) a short user message sizes to its text: never wrapped below its natural width, at any window width (Rahul's 'wtf man ?').
  const BUBBLES = `(() => {
    const log = document.querySelector('[role=log]');
    return [...log.querySelectorAll('[data-user-row] [data-bubble]')].flatMap((b) => {
      const p = b.querySelector('p'); if (!p || p.innerText.length > 40) return [];
      const probe = p.cloneNode(true); probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;width:auto;max-width:none';
      p.parentElement.appendChild(probe); const natural = probe.getBoundingClientRect().width; probe.remove();
      const lh = parseFloat(getComputedStyle(p).lineHeight) || parseFloat(getComputedStyle(p).fontSize) * 1.5;
      const row = b.closest('[data-user-row]').getBoundingClientRect();
      const fits = natural + 28 <= row.width * 0.7 - 40;
      return [{ text: p.innerText, natural: Math.round(natural), width: Math.round(p.getBoundingClientRect().width), lines: Math.round(p.getBoundingClientRect().height / lh), fits }];
    });
  })()`;
  const bubbleBad = {};
  for (const [w, h] of [[720, 800], [1440, 960], [2560, 1440], [3840, 2160]]) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900);
    const bs = await M.eval(BUBBLES);
    const bad = bs.filter((b) => b.fits && (b.lines !== 1 || b.width < b.natural - 1));
    if (bs.length === 0 || bad.length > 0) bubbleBad[`${w}x${h}`] = bs.length === 0 ? 'no short bubbles found' : bad;
    if (w === 2560) { await theme('dark'); await sleep(200); await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 2, mobile: false }); await sleep(500); await M.shot(join(OUT, `bubble-2560x1440@2x.png`)); await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false }); }
  }
  check('9 a short user message sizes to its text (one line, full natural width) from 720 to 3840 wide', Object.keys(bubbleBad).length === 0, bubbleBad);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`); await sleep(700);
  for (const t of ['light', 'dark']) {
    await theme(t); await sleep(250);
    await M.eval(`document.querySelector('[role=log]').closest('[data-scroll], .overflow-y-auto, [class*=overflow-y]')?.scrollTo(0, 0)`);
    await sleep(250); await M.shot(join(OUT, `chat-top-${t}.png`));
    await M.eval(`(() => { const s = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY) && e.contains(document.querySelector('[role=log]'))); s.forEach((x) => { x.scrollTop = x.scrollHeight; }); })()`);
    await sleep(250); await M.shot(join(OUT, `chat-bottom-${t}.png`));
  }
  await M.eval(`document.querySelector('[aria-label="Preview Screenshot 1"]')?.click()`);
  await sleep(500);
  const dialog = await M.eval(`(() => { const d = document.querySelector('[role=dialog]'); const i = d?.querySelector('img'); return d ? { title: d.innerText.split('\\n')[0], w: i?.naturalWidth ?? 0 } : null; })()`);
  check('6 a click enlarges the image, titled with its friendly name', dialog?.title === 'Screenshot 1' && dialog.w > 0, dialog);
  await M.shot(join(OUT, 'image-preview.png'));
  await M.eval(`document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);

  // 3 live: the real transcript after IDX's own /compact is read back on send: no marker, no raw output, no restart.
  await host.call('session.send', { id: 'chat-b', input: { text: 'next', attachments: [] } });
  await until('next is in the transcript', async () => (await host.call('session.messages', { id: 'chat-b' })).messages.some((m) => m.role === 'user' && JSON.stringify(m.parts).includes('next')) ? true : null, 8000).catch(() => null);
  const b = await host.call('session.messages', { id: 'chat-b' });
  const raw = JSON.stringify(b.messages);
  check('3 live read-back after /compact: no "Updated from terminal" marker, no <local-command-stdout>, no summary row',
    !b.messages.some((m) => m.parts.some((p) => p.type === 'synced')) && !/local-command|being continued/.test(raw), b.messages.map((m) => `${m.role}:${m.id}`));

  // 8. folds (ticket 244): closed row labels, the failed step, memory across a chat switch and a reload, headers, widths, captures.
  await clickChat(/fold test chat/i);
  await until('fold chat open', () => M.eval(`/make the tests pass/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  await sleep(600);
  const FOLDS_PROBE = `(() => {
    const log = document.querySelector('[role=log]');
    // IDX-419: the "Command" fold inside a Bash step is closed until asked for (ticket 392) and not remembered: not part of the fold set.
    // Fold headers only. Message menus (Message actions, More, Discard) are also aria-expanded buttons and are not folds.
    const heads = [...log.querySelectorAll('button[aria-expanded]')].filter((b) => (b.innerText || '').trim() !== 'Command' && !!b.querySelector('[data-fold-chevron]'));
    return {
      heads: heads.map((b) => ({ name: (b.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 60), open: b.getAttribute('aria-expanded') === 'true', chevronFirst: b.firstElementChild?.hasAttribute('data-fold-chevron') ?? false, label: b.getAttribute('aria-label'), h: Math.round(b.getBoundingClientRect().height) })),
      work: (log.querySelector('[data-work-label]')?.innerText ?? '').replace(/\\s+/g, ' ').trim(),
      failedStepOpen: !!log.querySelector('[data-tool-step][data-status=error] ~ *, [data-tool-step][data-status=error] [data-output][data-error]'),
      failedText: /3 tests failed/.test(log.innerText),
      overflow: log.scrollWidth > log.clientWidth + 1 || document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
      clipped: heads.filter((b) => b.scrollWidth > b.clientWidth + 1 && getComputedStyle(b.querySelector('.truncate') ?? b).textOverflow !== 'ellipsis').length,
    };
  })()`;
  const dpr2 = async (w, h, name) => {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900);
    await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 2, mobile: false });
    await sleep(500); await M.shot(join(OUT, name));
    await M.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false });
  };
  await theme('light'); await sleep(300);
  const closed = await M.eval(FOLDS_PROBE);
  // DESIGN-V3 / IDX-1247 (#1144): a finished row may lead with "Worked for <time>" (one collapsed line per turn); ticket 755's clock-free row is superseded.
  check('8 folds: the closed Worked row names steps, failures and files', stepsOf(closed.work) === 5 && /(^| · )1 failed( · |$)/.test(closed.work) && /edited 2 files/.test(closed.work), closed.work);
  check('8 folds: everything starts closed (only headers in the page)', closed.heads.length >= 1 && closed.heads.every((h) => !h.open), closed.heads);
  await dpr2(2560, 1440, 'folds-after-closed-2560x1440@2x.png');
  await M.eval(`document.querySelector('[role=log] [data-work-label]').closest('button').click()`);
  await sleep(500);
  const opened = await M.eval(FOLDS_PROBE);
  check('8 folds: opening the block shows the failed step open and its error text', opened.failedText && opened.heads.some((h) => h.open && /pnpm test|Run the tests/.test(h.name)), opened.heads);
  // #1078 (IDX-1223): the Worked row keeps its chevron first; step and thought rows share one grid and carry theirs at the row's end (shown on hover or when open).
  check('8 folds: every header is one button with a chevron, no Collapse/Expand aria-label, tall enough', opened.heads.length >= 2 && opened.heads.every((h) => !/Collapse|Expand/.test(h.label ?? '') && h.h >= 22), opened.heads); // IDX-1433 (ticket 1191, IDX-1223): the chevron is no longer the first child of a header (the Worked row's follows its label), so "chevron first" is retired; one button with a chevron, no Collapse/Expand label and the height stay
  // open every remaining header (thinking, passing steps, the subagent), then remember the set
  for (let i = 0; i < 6; i++) await M.eval(`(() => { const b = [...document.querySelectorAll('[role=log] button[aria-expanded=false]')].find((b) => !b.disabled && !!b.querySelector('[data-fold-chevron]')); b?.click(); })()`), await sleep(150);
  await sleep(300);
  const all = await M.eval(FOLDS_PROBE);
  const openSet = JSON.stringify(all.heads.map((h) => `${h.name}:${h.open}`));
  check('8 folds: opened headers are all open', all.heads.filter((h) => h.open).length >= 6, all.heads);
  await dpr2(2560, 1440, 'folds-after-open-2560x1440@2x.png');
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`); await sleep(700);
  await clickChat(/chat 1/i);
  await until('other chat open', () => M.eval(`!/make the tests pass/.test(document.querySelector('[role=log]')?.innerText ?? 'x')`));
  await clickChat(/fold test chat/i);
  await until('fold chat back', () => M.eval(`/make the tests pass/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  await sleep(500);
  const back = await M.eval(FOLDS_PROBE);
  check('8 folds: after switching to another chat and back, every fold is as you left it', JSON.stringify(back.heads.map((h) => `${h.name}:${h.open}`)) === openSet, { before: openSet, after: back.heads.map((h) => `${h.name}:${h.open}`) });
  await M.eval('location.reload()');
  await until('reloaded', () => M.eval(`!!window.__idxTest && Object.keys(window.__idxTest.getState().projects).length > 0`), 30000);
  if (!(await M.eval(`/make the tests pass/.test(document.querySelector('[role=log]')?.innerText ?? '')`).catch(() => false))) {
    await clickChat(/fold test chat/i);
  }
  await until('fold chat after reload', () => M.eval(`/make the tests pass/.test(document.querySelector('[role=log]')?.innerText ?? '')`), 30000);
  await sleep(700);
  const reloaded = await M.eval(FOLDS_PROBE);
  check('8 folds: after a reload (restart of the page) the folds come back', JSON.stringify(reloaded.heads.map((h) => `${h.name}:${h.open}`)) === openSet, { before: openSet, after: reloaded.heads.map((h) => `${h.name}:${h.open}`) });
  // widths: no page overflow, no clipped headers, from 720 to 3840 wide, closed and opened
  const wid = {};
  for (const [w, h] of [[720, 520], [1280, 800], [1920, 1080], [2560, 1440], [3840, 2160]]) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900);
    const o = await M.eval(FOLDS_PROBE);
    if (o.overflow || o.clipped > 0) wid[`${w}x${h}`] = { overflow: o.overflow, clipped: o.clipped };
  }
  check('8 folds: no overflow or clipped header from 720 to 3840 wide (opened)', Object.keys(wid).length === 0, wid);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`); await sleep(500);

  // 8b. detail level (ticket 247) on a chat nobody touched by hand: Summary / Normal / Everything set the baseline.
  await clickChat(/level test chat/i);
  await until('level chat open', () => M.eval(`/make the tests pass/.test(document.querySelector('[role=log]')?.innerText ?? '') && /level test chat/i.test(document.body.innerText)`));
  const level = async (id) => { await M.eval(`window.__idxTest.prefs.getState().update({ detailLevel: ${JSON.stringify(id)} })`); await sleep(500); return M.eval(FOLDS_PROBE); };
  const nOpen = (o) => o.heads.filter((h) => h.open).length;
  const normal = await level('normal');
  check('8 detail level: Normal starts with the block closed', normal.heads.length > 0 && nOpen(normal) === 0, normal.heads);
  const every = await level('everything');
  check('8 detail level: Everything opens the block, thinking and every step (a sub-agent is a chip since IDX-258, not a fold)', every.heads.length >= 7 && every.heads.every((h) => h.open) && every.failedText, every.heads);
  await dpr2(2560, 1440, 'detail-everything-2560x1440@2x.png');
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`); await sleep(500);
  const summary = await level('summary');
  check('8 detail level: Summary keeps the block closed (the closed row still says what failed)', nOpen(summary) === 0 && /1 failed/.test(summary.work), { work: summary.work, heads: summary.heads });
  await M.eval(`document.querySelector('[role=log] [data-work-label]').closest('button').click()`); await sleep(400);
  const sOpen = await M.eval(FOLDS_PROBE);
  check('8 detail level: Summary leaves thinking out of the opened block and shows the failed step', !sOpen.heads.some((h) => /^Thinking/.test(h.name)) && sOpen.failedText, sOpen.heads);
  await M.eval(`window.__idxTest.prefs.getState().update({ detailLevel: 'normal' })`);

  // 9. a hook of the user's blocked a call (ticket 313): one calm row with a count, "Blocked" not "Failed", copy button.
  await clickChat(/hook block chat/i);
  await until('hook chat open', () => M.eval(`/run the insights sweep/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  await sleep(600);
  const HOOK_PROBE = `(() => {
    const log = document.querySelector('[role=log]');
    const rows = [...log.querySelectorAll('[data-hook-block]')];
    const card = log.querySelector('[data-run-row]');
    return { rows: rows.length, repeat: rows[0]?.getAttribute('data-repeat') ?? null, text: rows[0]?.innerText.replace(/\\s+/g, ' ') ?? '',
      card: card?.innerText.replace(/\\s+/g, ' ') ?? '', cardBlocked: card?.getAttribute('data-run-state') === 'paused' || !!log.querySelector('[data-hook-blocked]'),
      source: rows[0]?.querySelector('[data-hook-source]')?.innerText ?? null, copyBtn: !!rows[0]?.querySelector('button[aria-label="Copy hook message"]'),
      work: (log.querySelector('[data-work-label]')?.innerText ?? ''), overflow: log.scrollWidth > log.clientWidth + 1 };
  })()`;
  const hk = await M.eval(HOOK_PROBE);
  check('9 hook block: three identical notices are ONE row that says "3 times"', hk.rows === 1 && hk.repeat === '3' && /Blocked by your hook · 3 times/.test(hk.text), hk);
  // ticket 1643: the person's own rule pauses the run (a note, not a failure); the row carries the rule's words.
  check('9 hook block: the agent row says it is paused by your own rule, with the rule\'s words (not Failed)', /Paused by your own rule: Create the Jira sub-task first/.test(hk.card) && !/Failed/.test(hk.card) && hk.cardBlocked, hk.card);
  check('9 hook block: the work row does not count the block as a failure', !/failed/.test(hk.work), hk.work);
  check('9 hook block: Copy hook message is one click away', hk.copyBtn, hk);
  await M.eval(`document.querySelector('[role=log] [data-hook-block] button[aria-expanded]').click()`);
  await sleep(400);
  const hk2 = await M.eval(HOOK_PROBE);
  check('9 hook block: open, it says who blocked it in plain words and shows the message once', /Your PreToolUse hook blocked this Agent call/.test(hk2.source ?? '') && (await M.eval(`document.querySelector('[role=log] [data-hook-block]').innerText.split(${JSON.stringify('Create the Jira sub-task first')}).length - 1`)) === 1, hk2);
  check('9 hook block: no overflow', !hk2.overflow);
  for (const t of ['light', 'dark']) { await theme(t); await sleep(250); await M.shot(join(OUT, `hook-block-${t}.png`)); }
  await theme('light');

  // 10. (IDX-661) the agent's own words between its steps are always in the chat flow; only the steps (and thinking) fold.
  await clickChat(/gpu story chat/i);
  await until('story chat open', () => M.eval(`/find a 48 GB GPU/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  await sleep(700);
  const STORY_PROBE = `(() => {
    const log = document.querySelector('[role=log]');
    const story = ${JSON.stringify(STORY)};
    const flow = [...log.querySelectorAll('[data-work-label], [data-answer], [data-interim]')].map((e) => e.hasAttribute('data-work-label') ? 'steps' : e.hasAttribute('data-answer') ? 'answer' : 'say');
    const visible = (t) => [...log.querySelectorAll('p')].some((p) => p.innerText.includes(t) && p.getClientRects().length > 0 && !p.closest('[data-steps]'));
    const answer = log.querySelector('[data-answer]')?.innerText ?? '';
    return {
      shown: story.map(visible), flow: flow.join(' '),
      works: [...log.querySelectorAll('[data-work-label]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim()),
      open: [...log.querySelectorAll('button[aria-expanded=true]')].length,
      thought: log.innerText.includes(${JSON.stringify(STORY_THOUGHT)}),
      answerOnlyFinal: answer.includes(story[4]) && !story.slice(0, 4).some((t) => answer.includes(t)),
      overflow: log.scrollWidth > log.clientWidth + 1 || document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    };
  })()`;
  const storyShots = async (tag) => {
    for (const [w, h] of [[3840, 2160], [1440, 900]]) {
      await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(900);
      for (const t of ['dark', 'light']) { await theme(t); await sleep(250); await M.shot(join(OUT, `story-${tag}-${w}x${h}-${t}.png`)); }
    }
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`); await sleep(600);
    await theme('light');
  };
  await storyShots('closed');
  const st = await M.eval(STORY_PROBE);
  check('10 story: every sentence the agent wrote between steps is visible with every fold closed', st.open === 0 && st.shown.every(Boolean), st);
  check('10 story: the turn reads say → steps → say → steps → … → answer', st.flow === 'say steps say steps say steps say steps answer', st.flow);
  check('10 story: each steps row names its own count by kind (2, 2, 1, 2 steps)', st.works.length === 4 && [2, 2, 1, 2].every((n, i) => stepsOf(st.works[i]) === n), st.works);
  check('10 story: thinking stays folded (its text is not in the flow)', !st.thought, st);
  check('10 story: the final answer (Copy answer) is only the last reply, as before', st.answerOnlyFinal, st);
  const wide = {};
  for (const [w, h] of [[720, 520], [1440, 900], [3840, 2160]]) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(800);
    const o = await M.eval(STORY_PROBE);
    if (o.overflow) wide[`${w}x${h}`] = o.overflow;
  }
  check('10 story: no overflow from 720 to 3840 wide', Object.keys(wide).length === 0, wide);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`); await sleep(500);
  await M.eval(`document.querySelectorAll('[role=log] [data-work-label]')[1]?.closest('button').click()`); await sleep(400);
  const st2 = await M.eval(STORY_PROBE);
  check('10 story: opening one steps row opens only that row; the story around it stays', st2.open === 1 && st2.shown.every(Boolean), st2);
  await storyShots('one-open');

  // 11. IDX-802: finished sub-agents share one row, a prompt rail, and a divider for what arrived while the window was away.
  await clickChat(/calm long chat/i);
  await until('calm chat open', () => M.eval(`/first prompt in the long chat/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  await sleep(500);
  const calm = await M.eval(`(() => {
    const log = document.querySelector('[role=log]');
    const block = log.querySelector('[data-agents-block]');
    const fold = log.querySelector('[data-agents-done-fold]');
    const rail = document.querySelector('[data-testid=prompt-rail]');
    return {
      fold: fold?.innerText.replace(/\\s+/g, ' ') ?? '',
      n: block?.getAttribute('data-agents-block') ?? null,
      open: fold?.getAttribute('aria-expanded') ?? null,
      cards: log.querySelectorAll('[data-run-row]').length,
      ticks: rail ? rail.querySelectorAll('[data-prompt-tick]').length : 0,
    };
  })()`);
  check('11 calm: three finished agents are one closed row', calm.n === '3' && calm.open === 'false' && /3 done/.test(calm.fold) && calm.cards === 0, calm);
  await M.eval(`document.querySelector('[data-agents-done-fold]')?.click()`);
  await sleep(200);
  const calmOpen = await M.eval(`document.querySelectorAll('[role=log] [data-run-row]').length`);
  check('11 calm: opening the row shows the three agents in place', calmOpen === 3, calmOpen);
  check('11 calm: a tick per prompt you sent', calm.ticks === 2, calm.ticks);
  await M.eval(`window.dispatchEvent(new Event('blur'))`);
  await sleep(200);
  await M.eval(`(() => {
    const s = window.__idxTest.getState();
    const id = Object.values(s.sessions).find((x) => x.title === 'calm long chat')?.id;
    const msgs = s.messages[id] ?? [];
    window.__idxTest.setState((st) => ({ messages: { ...st.messages, [id]: [...msgs, { id: 'calm-late', sessionId: id, role: 'assistant', parts: [{ type: 'text', text: 'arrived while you were away' }], ts: Date.now() }] } }));
  })()`);
  await sleep(300);
  await M.eval(`window.dispatchEvent(new Event('focus'))`);
  await sleep(400);
  const divider = await M.eval(`(() => {
    const el = document.querySelector('[data-new-since]');
    return el ? el.innerText.replace(/\\s+/g, ' ') : '';
  })()`);
  check('11 calm: coming back marks the first unseen line once', /New since you left/.test(divider), divider);

  // 12. ticket 1877: Calmer screen. A finished reply is one line plus the answer; a failure nothing fixed stays in view; the card is there.
  await host.call('labs.set', { id: 'ui.calm-screen', state: 'on' });
  await clickChat(/gpu story chat/i);
  const CALM = `(() => {
    const log = document.querySelector('[role=log]');
    const text = log?.innerText ?? '';
    const folds = [...(log?.querySelectorAll('[data-turn-fold]') ?? [])];
    return {
      story: ${JSON.stringify(STORY)}.map((t) => text.includes(t)),
      folds: folds.map((b) => ({ label: b.innerText.replace(/\\s+/g, ' '), open: b.getAttribute('aria-expanded') })),
      inView: log?.querySelector('[data-turn-in-view]')?.innerText ?? '',
      card: !!document.querySelector('[aria-label="At a glance"]'),
      overflow: !!log && (log.scrollWidth > log.clientWidth + 1 || document.documentElement.scrollWidth > document.documentElement.clientWidth + 1),
    };
  })()`;
  await until('calm story', () => M.eval(`!!document.querySelector('[role=log] [data-turn-fold]')`));
  await sleep(600);
  const one = await M.eval(CALM);
  check('12 calm screen: a finished reply is one closed line plus the answer', one.folds.length === 1 && one.folds[0].open === 'false' && /Worked for/.test(one.folds[0].label) && /7 steps/.test(one.folds[0].label) && one.story.join() === 'false,false,false,false,true', one);
  check('12 calm screen: the card is beside the chat', one.card, one);
  for (const t of ['dark', 'light']) { await theme(t); await sleep(250); await M.shot(join(OUT, `calm-closed-${t}.png`)); }
  await M.eval(`document.querySelector('[role=log] [data-turn-fold]')?.click()`);
  await sleep(500);
  const open = await M.eval(CALM);
  check('12 calm screen: opening the line shows everything that was said', open.folds[0]?.open === 'true' && open.story.every(Boolean), open);
  const narrow = {};
  for (const [w, h] of [[720, 520], [1440, 900], [3840, 2160]]) {
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await sleep(800);
    if ((await M.eval(CALM)).overflow) narrow[`${w}x${h}`] = true;
  }
  check('12 calm screen: no overflow from 720 to 3840 wide', Object.keys(narrow).length === 0, narrow);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`); await sleep(500);
  await clickChat(/fold test chat/i);
  await until('calm fold chat', () => M.eval(`!!document.querySelector('[role=log] [data-turn-fold]')`));
  await sleep(500);
  const failed = await M.eval(CALM);
  check('12 calm screen: a failure no later step fixed stays in view under the closed line', failed.folds[0]?.open === 'false' && /1 failed/.test(failed.folds[0].label) && /pnpm test|Run the tests/.test(failed.inView), failed);
  // Check 9 on the calmer screen: a call the person's own hook blocked is a pause, never counted as a failure.
  await clickChat(/hook block chat/i);
  await until('calm hook chat', () => M.eval(`/run the insights sweep/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  await sleep(600);
  await M.eval(`document.querySelectorAll('[role=log] [data-turn-fold][aria-expanded=false]').forEach((b) => b.click())`);
  await sleep(500);
  const hooked = await M.eval(`(() => { const log = document.querySelector('[role=log]'); return { card: log.querySelector('[data-run-row]')?.innerText.replace(/\\s+/g, ' ') ?? '', state: log.querySelector('[data-run-row]')?.getAttribute('data-run-state') ?? null, folds: [...log.querySelectorAll('[data-turn-fold]')].map((b) => b.innerText.replace(/\\s+/g, ' ')), notices: log.querySelectorAll('[data-hook-block]').length }; })()`);
  check('12 calm screen: the blocked call reads paused by your own rule and nothing counts it as failed', hooked.state === 'paused' && /Paused by your own rule/.test(hooked.card) && hooked.notices === 1 && !hooked.folds.some((f) => /failed/i.test(f)), hooked);
  host.close();
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  if (run) await run.close();
}
writeFileSync(join(OUT, 'transcript-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((r) => r.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
