#!/usr/bin/env node
// CLI muscle memory in the message box (IDX-348..352): Up recalls prompts from every chat of the project (one press per prompt),
// Shift+Tab cycles the mode, Esc Esc / Ctrl+C clear the draft (Up brings it back), Ctrl+R searches the history.
// IDX-358 adds Ctrl+S (stash / bring back), Ctrl+G (the draft in the editor chosen in Settings, text back on save) and Option+P (model list).
//   pnpm build && pnpm live:chatkeys [outDir]
// Hidden scratch IDX Dev, fake driver, scratch data and HOME, real (trusted) key events over CDP only. Exit 0 only when every check passes.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hold, hostRpc, launch, rendererFor, results, sleep, until, openAllProjects, livePorts } from './lib.mjs';
import { press, pressNamed, typeText } from './dogfood-lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-chatkeys-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-chatkeys-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();

let run;
try {
  run = await launch(DIR, PORTS);
  let host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'keys' });
  host.close(); await run.close(); run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  const sess = (id, title, ago) => db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at) VALUES (?, ?, 'personal', 'claude', ?, 'idle', NULL, ?, ?, ?)`).run(id, proj.id, title, now - ago, now - ago, now - ago);
  let ts = now - 100000;
  const msg = (sid, id, role, text) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id, sid, role, JSON.stringify([{ type: 'text', text }]), (ts += 1000));
  sess('s1', 'first chat', 90000); sess('s2', 'second chat', 30000);
  msg('s1', 'a1', 'user', 'refactor the loader'); msg('s1', 'a2', 'assistant', 'ok');
  msg('s1', 'a3', 'user', 'run the tests\nand show failures'); msg('s1', 'a4', 'assistant', 'ok');
  msg('s2', 'b1', 'user', 'write the docs for the parser'); msg('s2', 'b2', 'assistant', 'done');
  msg('s2', 'b3', 'user', 'check the build'); msg('s2', 'b4', 'assistant', 'done');
  db.close();

  run = await launch(DIR, PORTS);
  host = await hostRpc(DIR);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:960})`);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`));
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await sleep(500);
  const box = `document.querySelector('[data-testid=composer-slot] textarea')`;
  const val = () => M.eval(`${box}?.value ?? null`);
  const setBox = (v) => M.eval(`(() => { const t = ${box}; const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(t, ${JSON.stringify(v)}); t.dispatchEvent(new Event('input', { bubbles: true })); t.setSelectionRange(${v.length}, ${v.length}); })()`);
  const focus = () => M.eval(`${box}.focus()`);
  const up = async () => { await pressNamed(M, 'ArrowUp'); await sleep(120); return val(); };
  const down = async () => { await pressNamed(M, 'ArrowDown'); await sleep(120); return val(); };

  // 1. Up across chats, one press per prompt, in the second chat
  await M.eval(`[...document.querySelectorAll('[data-chat-row] button')].find((b) => /second chat/i.test(b.innerText))?.click()`);
  await until('second chat open', () => M.eval(`/check the build/.test(document.querySelector('[role=log]')?.innerText ?? '')`));
  await focus();
  const seq = [await up(), await up(), await up(), await up(), await up()];
  // A two-line prompt: the caret first moves to its first row (the CLI does the same), the next Up steps on.
  check('1 Up walks the whole project history newest first, one press per prompt (this chat, then the other chat; a two-line prompt takes one extra press to cross its rows)',
    JSON.stringify(seq) === JSON.stringify(['check the build', 'write the docs for the parser', 'run the tests\nand show failures', 'run the tests\nand show failures', 'refactor the loader']), seq);
  await setBox('');
  await M.eval(`${box}.blur()`);

  // 2. a new chat (draft) recalls the project's prompts too
  await press(M, 't', { mods: 4 });
  // A project draft says "Message". A quick chat says "Start a chat". The old "Start a chat in <name>" line moved to the title.
  await until('draft chat', () => M.eval(`(/^(Message|Start a chat)$/.test(document.querySelector('[data-testid=composer-slot] textarea')?.placeholder ?? '') && !/check the build/.test(document.querySelector('[role=log]')?.innerText ?? ''))`));
  await sleep(400);
  await focus();
  const n1 = await up(); const n2 = await up();
  check('2 a new chat: Up recalls the newest prompt of the project, then the next one', n1 === 'check the build' && n2 === 'write the docs for the parser', [n1, n2]);
  const d1 = await down();
  check('2 Down steps forward again, one press', d1 === 'check the build', d1);
  const d2 = await down();
  check('2 Down past the newest restores the (empty) draft', d2 === '', d2);


  // 3. Shift+Tab cycles the mode (Ask first, Accept edits, Plan only)
  const modeLabel = () => M.eval(`document.querySelector('[data-picker=mode]')?.getAttribute('aria-label')`);
  await setBox(''); await focus();
  const modes = [await modeLabel()];
  for (const label of ['Mode: Plan only', 'Mode: Ask first', 'Mode: Accept edits']) {
    await press(M, 'Tab', { mods: 8, vk: 9 });
    await until(label, async () => (await modeLabel()) === label ? true : null, 4000);
    modes.push(await modeLabel());
  }
  check('3 Shift+Tab cycles Ask first, Accept edits, Plan only and round (from Accept edits: Plan, Ask, Accept)', JSON.stringify(modes) === JSON.stringify(['Mode: Accept edits', 'Mode: Plan only', 'Mode: Ask first', 'Mode: Accept edits']), modes);
  check('3 Shift+Tab keeps the focus in the message box (no jump backwards)', await M.eval(`document.activeElement === ${box}`));

  // 4. Esc Esc clears typed text and keeps it for Up
  await typeText(M, 'half written thought'); await sleep(100);
  await pressNamed(M, 'Escape'); await sleep(60);
  const afterOneEsc = await val();
  await pressNamed(M, 'Escape'); await sleep(150);
  const afterTwoEsc = await val();
  const recalled = await up();
  check('4 one Esc keeps the text; Esc Esc clears it; Up brings it back', afterOneEsc === 'half written thought' && afterTwoEsc === '' && recalled === 'half written thought', { afterOneEsc, afterTwoEsc, recalled });
  await setBox('');

  // 5. Ctrl+C clears typed text and keeps it for Up
  await typeText(M, 'second thought'); await sleep(100);
  await press(M, 'c', { mods: 2 }); await sleep(150);
  const afterCtrlC = await val();
  const recalled2 = await up();
  check('5 Ctrl+C clears the box; Up brings the text back', afterCtrlC === '' && recalled2 === 'second thought', { afterCtrlC, recalled2 });
  await setBox('');

  // 6. Ctrl+R searches earlier prompts
  await setBox('unsent draft'); await focus();
  await press(M, 'r', { mods: 2 }); await sleep(300);
  const listed = await M.eval(`[...document.querySelectorAll('[data-composer-history] [role=option]')].map((o) => o.innerText.replace(/\\s+/g, ' ').trim())`);
  check('6 Ctrl+R opens the history list, newest first (the two cleared drafts included), the box is the query', listed.length === 6 && listed[0] === 'second thought' && listed[2] === 'check the build' && (await val()) === '', listed);
  await M.shot(join(OUT, 'keys-search.png'));
  await typeText(M, 'docs'); await sleep(200);
  const filtered = await M.eval(`[...document.querySelectorAll('[data-composer-history] [role=option]')].map((o) => o.innerText.replace(/\\s+/g, ' ').trim())`);
  check('6 typing filters the list', filtered.length === 1 && /docs/.test(filtered[0]), filtered);
  await pressNamed(M, 'Enter');
  await until('history pick in the box', async () => (await val()) === 'write the docs for the parser' && !(await M.eval(`!!document.querySelector('[data-composer-history]')`)) ? true : null, 4000);
  check('6 Enter puts the prompt in the box and sends nothing', (await val()) === 'write the docs for the parser' && !(await M.eval(`!!document.querySelector('[data-composer-history]')`)), await val());
  await press(M, 'r', { mods: 2 }); await sleep(200);
  await pressNamed(M, 'Escape');
  await until('history list closed', async () => !(await M.eval(`!!document.querySelector('[data-composer-history]')`)) && (await val()) === 'write the docs for the parser' ? true : null, 4000);
  check('6 Esc closes the list and brings back what was in the box', (await val()) === 'write the docs for the parser', await val());
  await setBox('');

  // 7. Ctrl+S stashes the draft and brings it back (IDX-358)
  await setBox('half a thought'); await focus();
  await press(M, 's', { mods: 2 }); await sleep(250);
  const stashNote = await M.eval(`document.querySelector('[data-testid=stash-note]')?.innerText ?? null`);
  check('7 Ctrl+S clears the box and says one draft is stashed, with its first words', (await val()) === '' && /Stashed draft/.test(stashNote ?? '') && /half a thought/.test(stashNote), { value: await val(), stashNote });
  await press(M, 's', { mods: 2 });
  await until('stashed draft back', async () => (await val()) === 'half a thought' && !(await M.eval(`!!document.querySelector('[data-testid=stash-note]')`)) ? true : null, 4000);
  check('7 Ctrl+S on the empty box brings it back and the note goes', (await val()) === 'half a thought' && !(await M.eval(`!!document.querySelector('[data-testid=stash-note]')`)), await val());
  await setBox('');

  // 8. Ctrl+G: the draft in the editor chosen in Settings (the live run uses "System default"; nothing really opens: stealth.cjs records the path)
  await setBox('write this in my editor'); await focus();
  await press(M, 'g', { mods: 2 });
  const opened = await until('draft file opened', async () => (await run.main.eval('globalThis.__idxOpenedPaths')).find((p) => p.includes('draft-edit')), 8000);
  check('8 Ctrl+G writes the draft to a file in the data folder and opens it in the chosen editor', opened.startsWith(join(DIR, 'data', 'draft-edit')) && readFileSync(opened, 'utf8') === 'write this in my editor', { opened });
  check('8 the box says where the draft is being edited', /Editing in System default/.test(await M.eval(`document.querySelector('[data-testid=editing-note]')?.innerText ?? ''`)));
  await hold('the edit note stays up while the watcher attaches', async () => /Editing in System default/.test(await M.eval(`document.querySelector('[data-testid=editing-note]')?.innerText ?? ''`)), 1200);
  writeFileSync(opened, 'rewritten in the editor\n');
  await until('text back', async () => (await val()) === 'rewritten in the editor', 8000).catch(() => null);
  check('8 saving the file brings the text back into the box', (await val()) === 'rewritten in the editor', await val());
  await M.eval(`[...document.querySelectorAll('[data-testid=editing-note] button')].find((b) => /Done/.test(b.innerText)).click()`);
  await until('edit ended', async () => !existsSync(opened) && !(await M.eval(`!!document.querySelector('[data-testid=editing-note]')`)) ? true : null, 4000);
  check('8 Done ends the edit and the file is removed', !existsSync(opened) && !(await M.eval(`!!document.querySelector('[data-testid=editing-note]')`)), { exists: existsSync(opened) });
  await setBox('');

  // 9. Option+P opens the model list
  await focus();
  await press(M, 'p', { mods: 1, code: 'KeyP' });
  await until('model list open', async () => (await M.eval(`document.querySelector('[data-picker=model]')?.getAttribute('aria-expanded')`)) === 'true' ? true : null, 4000);
  check('9 Option+P opens the model list (the chip\'s own menu) and types nothing', (await M.eval(`document.querySelector('[data-picker=model]')?.getAttribute('aria-expanded')`)) === 'true' && (await val()) === '', { expanded: await M.eval(`document.querySelector('[data-picker=model]')?.getAttribute('aria-expanded')`), value: await val() });
  await pressNamed(M, 'Escape'); await sleep(200);

  // 10. Vim keys (IDX-359): off until the Settings switch, then Esc / motions / dd / Enter.
  await press(M, ',', { mods: 4, code: 'Comma', vk: 188 });
  await M.eval(`window.__idxTest.setState({ view: 'settings', settingsSection: 'chats' })`);
  const vimRow = await until('vim setting', () => M.eval(`!!document.querySelector('input[aria-label="Vim keys in the message box"]')`), 8000).catch(() => false);
  const vimWasOff = vimRow && await M.eval(`document.querySelector('input[aria-label="Vim keys in the message box"]').checked === false`);
  if (vimRow) await M.eval(`document.querySelector('input[aria-label="Vim keys in the message box"]').click()`);
  await sleep(500);
  const vimSaved = await host.call('settings.get', {});
  check('10 Settings shows vim keys off, and turning the switch on is saved', vimWasOff === true && vimSaved.composerVim === true, { vimRow, vimWasOff, composerVim: vimSaved.composerVim });
  await press(M, 'w', { mods: 4, code: 'KeyW', vk: 87 });
  await sleep(400);
  await focus();
  await setBox('one two\nthree');
  await focus();
  check('10 the box says Insert while typing', (await M.eval(`document.querySelector('[data-vim-mode]')?.getAttribute('data-vim-mode')`)) === 'insert');
  await pressNamed(M, 'Escape');
  await until('vim normal mode', async () => (await M.eval(`document.querySelector('[data-vim-mode]')?.getAttribute('data-vim-mode')`)) === 'normal' ? true : null, 4000);
  check('10 Esc is normal mode and does not clear the box', (await M.eval(`document.querySelector('[data-vim-mode]')?.getAttribute('data-vim-mode')`)) === 'normal' && (await val()) === 'one two\nthree', await val());
  await M.eval(`(() => { const t = ${box}; t.setSelectionRange(0, 0); })()`);
  await press(M, 'w'); await sleep(80);
  await press(M, '$'); await sleep(80);
  const moved = await M.eval(`${box}.selectionStart`);
  check('10 w then $ lands on the end of the first line', moved === 6, moved);
  await press(M, 'j'); await sleep(80);
  await press(M, 'd'); await sleep(40);
  await press(M, 'd');
  await until('second line gone', async () => (await val()) === 'one two' ? true : null, 4000);
  check('10 dd deletes the second line', (await val()) === 'one two', await val());
  await press(M, 'u');
  await until('line restored', async () => (await val()) === 'one two\nthree' ? true : null, 4000);
  check('10 u puts the line back', (await val()) === 'one two\nthree', await val());
  const beforeEnter = await val();
  await pressNamed(M, 'Enter');
  check('10 Enter in normal mode does not send', await hold('enter sends nothing', async () => (await val()) === beforeEnter, 400), await val());
  await press(M, 'i');
  await until('vim insert mode', async () => (await M.eval(`document.querySelector('[data-vim-mode]')?.getAttribute('data-vim-mode')`)) === 'insert' ? true : null, 4000);
  check('10 i is insert mode again', (await M.eval(`document.querySelector('[data-vim-mode]')?.getAttribute('data-vim-mode')`)) === 'insert');
  await setBox('');

  await M.shot(join(OUT, 'keys-final.png'));
  const leaked = await run.screenGuard();
  console.log(JSON.stringify({ leaked: leaked.dialogs.length + leaked.visible.length }));
} catch (err) {
  console.error('FAILED', err);
  process.exitCode = 1;
} finally {
  if (run) await run.close().catch(() => {});
  const bad = list.filter((r) => !r.ok);
  console.log(`${list.length - bad.length}/${list.length} checks passed`);
  if (bad.length) { console.log(JSON.stringify(bad, null, 1)); process.exitCode = 1; }
}
