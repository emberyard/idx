#!/usr/bin/env node
// Two Claude sign-ins on one Mac (IDX-1340): live, hidden scratch IDX Dev, in-memory fake agent, CDP and RPC only. Run after `pnpm build`:
//
//   scripts/live/live-lock.sh claudeaccts pnpm live:claudeaccts [outDir]
//
// The scratch HOME holds two invented Keychain slot folders (~/.claude-studio, ~/.claude-work), a spare one and a Claude folder of its own.
// Proves: the names-only scan lists them; both are added as "Claude sign-in on this Mac" accounts; with Studio limited (the fake agent's
// `!limit claude`) while its last usage reading still says 61% left, the picker shows one heading per account, Studio "Limit reached", Work
// its own percent; Switch agent opens with Work first and pre-selected ("Claude · Work · 80% left"); picking it moves the open chat to
// Work with its history and a new reply arrives; the model chip then names the account and is not cut at 1440x900; the Run without
// asking line says what to press; a chat with no reset time says "reset time not reported" once. Pictures go to outDir.
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostRpc, killLeftovers, launch, livePorts, log, openProject, quiet, rendererFor, results, sleep, until } from './lib.mjs';
import { LIMIT_CONTINUE_COPY } from '../../packages/protocol/src/config-limit-continue.ts';
import { MODEL_SWITCHER } from '../../packages/protocol/src/config.ts';
import { accountRow, agentMark, pickInTray, showAgent, trayGroups } from './picker-dom.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-claudeaccts-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-claudeaccts-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const ENV = { IDX_FAKE_DRIVER: '1' };
const { list, check } = results();
const q = JSON.stringify;
const SIZES = [{ n: '2560x1440', width: 2560, height: 1440 }, { n: '1440x900', width: 1440, height: 900 }];
// Set the window size, then wait until the page's own size stops changing (the OS may clamp it).
const resizeTo = async (z) => {
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${z.width},height:${z.height}})`);
  await quiet('window size', () => M.eval('[innerWidth, innerHeight]'), { quietMs: 300 });
};
const HOME = join(DIR, 'home');
for (const d of ['.claude-studio', '.claude-work', '.claude-side', '.claude-team/projects']) mkdirSync(join(HOME, d), { recursive: true });
writeFileSync(join(HOME, '.claude-team', 'settings.json'), '{}');

let run; let host; let M; let first;
const key = async (k, code, vk) => { await M.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code, windowsVirtualKeyCode: vk }); await M.send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); await sleep(300); };
const shot = async (name) => {
  await sleep(700); // menus and dialogs finish fading in
  const r = await Promise.race([M.send('Page.captureScreenshot', { format: 'png' }), sleep(30000).then(() => null)]);
  if (r) writeFileSync(join(OUT, name), Buffer.from(r.data, 'base64')); else log('picture skipped (capture slow)', name);
};
const trayOpen = () => M.eval(`!!document.querySelector('[data-model-tray]')`);
const closeTray = async () => { for (let i = 0; i < 3 && await trayOpen(); i++) await key('Escape', 'Escape', 27); };
const dark = () => M.eval(`localStorage.setItem('idx.theme','dark'); document.documentElement.dataset.theme='dark'; 0`);
const boot = async () => {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  M = await rendererFor(PORTS, first.id);
  await until('renderer ready', () => M.eval(`!!window.__idxTest`), 60000);
};
// Ticket 1379 (#1335): one column. The Claude mark narrows the list; each Claude account is then a heading ("Claude · Work · 80% left") over its
// models, and the chat's current row carries the "In use" check. Read through picker-dom.mjs (also run on the real picker by a renderer test).
const groups = () => M.eval(`(${trayGroups})(${q(MODEL_SWITCHER.copy.current)})`);
// Ticket 1402: an agent with several accounts lists its models ONCE, under an account row (one button per account with its limit, the
// chat's own marked in use); read through picker-dom.mjs `accountRow`.
const claudeAccounts = async () => { await until('Claude mark', () => M.eval(`(${showAgent})('claude')`), 5000); return until('Claude account row', async () => { const r = await M.eval(`(${accountRow})()`); return r.length >= 2 ? r : null; }, 5000); };

try {
  // 1. First launch: the scan, then the two accounts.
  await boot();
  const path = join(DIR, 'projects', 'harbor');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  const found = await host.call('account.claudeSignIns', {});
  check('the scan lists the slot folders and the Claude folder by path, nothing else', q(found.map((f) => [f.name, f.kind])) === q([['side', 'slot'], ['studio', 'slot'], ['team', 'config'], ['work', 'slot']]), found);
  const typedBad = await host.call('account.validateSlot', { path: '~/.claude-team' });
  const typedOk = await host.call('account.validateSlot', { path: '~/.claude-side/' });
  check('a typed folder is checked: a Claude folder of its own is refused as a slot, a slot passes in plain form', !typedBad.ok && typedOk.ok && typedOk.path === join(HOME, '.claude-side'), { typedBad, typedOk });
  const studio = await host.call('account.create', { kind: 'claude-keychain', label: 'Studio', config: { secureStorageDir: join(HOME, '.claude-studio') } });
  const work = await host.call('account.create', { kind: 'claude-keychain', label: 'Work', config: { secureStorageDir: join(HOME, '.claude-work') } });
  check('both accounts are Claude sign-ins on this Mac with their slot recorded', studio.kind === 'claude-keychain' && work.kind === 'claude-keychain' && work.config?.secureStorageDir === join(HOME, '.claude-work'), [studio, work]);
  const again = await host.call('account.claudeSignIns', {});
  check('after adding, the scan says which account uses each slot', again.find((f) => f.name === 'work')?.usedBy === 'Work', again);
  host.close(); await run.close(); run = undefined;

  // 2. Seed each account's last usage reading: Studio's is older than its limit (61% left), Work has room (80% left).
  const now = Date.now();
  const usage = (id, five, week) => ({ usage: { accountId: id, current: 'five_hour', status: 'allowed', windows: [{ id: 'five_hour', percent: five, status: 'allowed', resetsAt: now + 3 * 3600_000 }, { id: 'seven_day', percent: week, status: 'allowed', resetsAt: now + 4 * 86400_000 }], updatedAt: now - 60_000 } });
  mkdirSync(join(DIR, 'data', 'accounts'), { recursive: true });
  writeFileSync(join(DIR, 'data', 'accounts', 'account-meta.json'), q({ [studio.id]: usage(studio.id, 39, 20), [work.id]: usage(work.id, 20, 10) }));
  await boot();
  await openProject(M, project.id);
  await M.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /^Skip for now/.test(b.innerText))?.click(); 0`);
  await dark();
  const s = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: studio.id, permissionMode: 'bypass' });
  const status = async (id) => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === id)?.status;
  const calm = (id) => until('chat calm', async () => ['idle', 'done', 'error'].includes(await status(id)), 30000);
  await host.call('session.send', { id: s.id, input: { text: 'Plan the harbor docs' } }); await calm(s.id);
  await host.call('session.send', { id: s.id, input: { text: '!limit claude' } }); await calm(s.id);
  const before = (await host.call('session.messages', { id: s.id })).messages;
  const openChat = async (id) => { await M.eval(`window.__idxTest.actions.openChat(${q(project.id)}, ${q(id)}); 0`); await until('composer', () => M.eval(`!!document.querySelector('form[aria-label=Composer] textarea')`), 20000); await sleep(800); };
  await openChat(s.id);
  await until('limit bar', () => M.eval(`!!document.querySelector('[data-testid=limit-banner]')`), 20000);
  const transcript = () => M.eval(`document.querySelector('main')?.innerText ?? document.body.innerText`);
  check('the Run without asking line says what to press', (await transcript()).includes(LIMIT_CONTINUE_COPY.unattended) && !(await transcript()).includes('so it waits for you'), LIMIT_CONTINUE_COPY.unattended);

  for (const z of SIZES) {
    await resizeTo(z);
    await dark(); await openChat(s.id);
    const bar = await M.eval(`document.querySelector('[data-testid=limit-title]')?.innerText ?? ''`);
    check(`${z.n}: the limit bar names Studio and its reset time`, /Studio hit its limit · resets /.test(bar), bar);
    await shot(`after-limit-chat-${z.n}.png`);
    // The picker from the model chip: one row per Claude account, each with its own state.
    await closeTray(); await M.eval(`document.querySelector('[data-picker=model]')?.click(); 0`); await until('tray', trayOpen, 5000);
    const rows = await claudeAccounts();
    const mark = await M.eval(`(${agentMark})('claude')`);
    const st = rows.find((a) => a.id === studio.id);
    const wk = rows.find((a) => a.id === work.id);
    // ticket 1573: the account control's menu is read first; the model list is read after it is closed and the tray is open again.
    await M.eval(`document.querySelector('[data-account-menu]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); 0`);
    await until('account menu closed', () => M.eval(`!document.querySelector('[data-account-menu]')`), 5000);
    await M.eval(`document.querySelector('[data-picker=model]')?.click(); 0`); await until('tray', trayOpen, 5000);
    const listed = (await groups()).flatMap((g) => g.accounts);
    check(`${z.n}: the account control's menu lists Studio and Work, and the model list shows the models once (Studio's only)`, !!st && !!wk && listed.every((id) => id === studio.id), { rows, listed });
    check(`${z.n}: Studio says Limit reached in amber (never its old 61% left), is in use, and the account control shows the limit state`, /Limit reached/.test(st?.limit ?? '') && st?.hot === true && !/61%/.test(st?.limit ?? '') && st?.inUse === true && mark?.limit === 'limited', { st, mark });
    check(`${z.n}: Work shows Work's own percent`, /80% left/.test(wk?.limit ?? '') && !/Limit reached/.test(wk?.limit ?? ''), wk);
    await shot(`after-picker-${z.n}.png`);
    await closeTray();
    // Switch agent: Work first, pre-selected, labelled with its agent, name and room.
    const suggest = await M.eval(`document.querySelector('[data-testid=limit-handoff]')?.getAttribute('data-suggest') ?? null`);
    check(`${z.n}: Switch agent suggests Work`, suggest === work.id, suggest);
    await M.eval(`document.querySelector('[data-testid=limit-handoff]')?.click(); 0`); await until('tray from the bar', trayOpen, 5000);
    const fromBar = await until('the first row is highlighted', async () => { const g = await groups(); return g[0]?.firstSelected ? g : null; }, 5000).catch(() => groups());
    check(`${z.n}: the list opens on Work's models, the first one pre-selected`, fromBar[0]?.label === 'Claude' && fromBar[0]?.accounts.includes(work.id) && fromBar[0]?.firstSelected === true, fromBar.slice(0, 3).map((g) => ({ label: g.label, firstSelected: g.firstSelected })));
    await shot(`after-switch-agent-${z.n}.png`);
    await closeTray();
  }

  // 3. Move the open chat to Work from the Switch agent picker, with the same confirmation, then ask again on Work.
  await M.eval(`document.querySelector('[data-testid=limit-handoff]')?.click(); 0`); await until('tray', trayOpen, 5000);
  await until('Work row', () => M.eval(`(${pickInTray})(null, ${q({ id: work.id, agent: 'claude' })})`), 5000);
  const confirm = await until('switch confirmation', () => M.eval(`(() => { const d = [...document.querySelectorAll('[role=dialog]')].find((x) => x.querySelector('[data-testid=switch-warning]')); return d ? d.innerText.replace(/\\s+/g, ' ') : null; })()`), 8000);
  check('the move asks the same confirmation as an account switch', /Studio/.test(confirm) && /Work/.test(confirm), confirm.slice(0, 200));
  await shot('after-switch-confirm-1440x900.png');
  await M.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => b.innerText.trim() === 'Continue with it')?.click(); 0`);
  await until('chat on Work', async () => (await host.call('session.list', { projectId: project.id })).find((x) => x.id === s.id)?.profileId === work.id, 15000);
  await calm(s.id);
  await host.call('session.send', { id: s.id, input: { text: 'Continue on Work' } }); await calm(s.id);
  const after = (await host.call('session.messages', { id: s.id })).messages;
  const kept = before.every((m) => after.some((x) => x.id === m.id));
  const reply = after.filter((m) => m.role === 'assistant' && m.ts > before.at(-1).ts && m.parts.some((p) => p.type === 'text' && p.text.trim() !== ''));
  check('the same chat moved to Work with its whole history', kept && after.length > before.length, { before: before.length, after: after.length });
  check('a new reply arrived on Work', reply.length > 0, reply.map((m) => m.parts.find((p) => p.type === 'text')?.text?.slice(0, 60)));
  for (const z of SIZES) {
    await resizeTo(z);
    await dark(); await openChat(s.id);
    // ticket 1573: the account control (left of the model chip) names the account; the model chip names the model and nothing in either is cut.
    // Ticket 1707: the control is the Account picker word; a narrow box merges the four words into one chip (\`merged\`), which names no account.
    const chip = await M.eval(`(() => { const b = document.querySelector('[data-picker=account]') ?? document.querySelector('[data-account-chip]'); if (!b && document.querySelector('[data-picker=all]')) return { merged: true, modelHasAccount: false, labelCut: false }; const l = b?.querySelector('[data-picker-label]'); const m = document.querySelector('[data-picker=model]'); const r = b?.getBoundingClientRect(); return b ? { text: b.innerText.replace(/\\s+/g, ' ').trim(), aria: b.getAttribute('aria-label'), labelCut: !!l && l.scrollWidth > l.clientWidth + 1, modelHasAccount: !!m?.querySelector('[data-picker-account]'), rect: r ? [r.left, r.top, r.width, r.height] : null, dpr: devicePixelRatio } : null; })()`);
    check(`${z.n}: the account control names the account ("Work"), nothing in it is cut, and the model chip does not repeat it`, (chip?.merged === true || /^Work/.test(chip?.text ?? '')) && chip?.labelCut === false && chip?.modelHasAccount === false, chip);
    await shot(`after-chat-on-work-${z.n}.png`);
    writeFileSync(join(OUT, `chip-rect-${z.n}.json`), q(chip));
  }

  // 4. No reset time: the bar says "reset time not reported" once.
  const s2 = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: studio.id, permissionMode: 'ask' });
  await host.call('session.send', { id: s2.id, input: { text: 'hello' } }); await calm(s2.id);
  await host.call('session.send', { id: s2.id, input: { text: '!limit claude notime' } }); await calm(s2.id);
  await openChat(s2.id);
  await until('limit bar', () => M.eval(`!!document.querySelector('[data-testid=limit-banner]')`), 20000);
  const page = await transcript();
  const times = (page.match(/reset time not reported/g) ?? []).length;
  // IDX-1433: IDX-1328 (#1285) keeps ONE explanation of an unknown reset (the limit card's next line, `LIMIT_CONTINUE.copy`), so the old "no second sentence" check is now "at most one".
  check('no reset time: "reset time not reported" shows once and the explanation ("did not say when") at most once', times === 1 && (page.match(/did not say when/g) ?? []).length <= 1, { times });
  await shot('after-limit-notime-1440x900.png');

  // 5. Add account › Use a sign-in already on this Mac.
  for (const z of SIZES) {
    await resizeTo(z);
    await dark();
    await M.eval(`window.__idxTest.actions.openSettings('profiles'); 0`);
    await until('add account button', () => M.eval(`[...document.querySelectorAll('button')].some((b) => (b.innerText || '').trim() === 'Add account' || b.getAttribute('aria-label') === 'Add account')`), 8000);
    await M.eval(`[...document.querySelectorAll('button')].find((b) => (b.innerText || '').trim() === 'Add account' || b.getAttribute('aria-label') === 'Add account')?.click(); 0`);
    await until('add dialog', () => M.eval(`!!document.querySelector('form[aria-label="Add an account"]')`), 8000);
    await M.eval(`[...document.querySelectorAll('form[aria-label="Add an account"] [role=radio]')].find((b) => b.innerText.trim() === 'Already on this Mac')?.click(); 0`);
    await until('found list', () => M.eval(`!!document.querySelector('[data-testid=claude-signins-list] [role=option]')`), 8000);
    await M.eval(`[...document.querySelectorAll('[data-testid=claude-signins-list] [role=option]')].find((o) => o.innerText.includes('~/.claude-side'))?.click(); 0`); await sleep(500);
    const form = await M.eval(`(() => { const f = document.querySelector('form[aria-label="Add an account"]'); return { rows: [...f.querySelectorAll('[data-testid=claude-signins-list] [role=option]')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim()), name: f.querySelector('input[aria-label="Account name"]')?.value, shared: f.querySelector('[data-testid=add-account-details]')?.innerText ?? null, once: (f.innerText.match(/shares your Claude folder/g) ?? []).length, envShown: f.innerText.includes('CLAUDE_SECURESTORAGE_CONFIG_DIR'), box: (() => { const r = f.closest('[role=dialog]').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, innerWidth, innerHeight]; })(), add: !f.querySelector('button[type=submit]')?.disabled }; })()`);
    check(`${z.n}: Add account lists the sign-ins by path, marks the used ones, and a pick fills the name and says the folder is shared`, form.rows.some((t) => t.includes('~/.claude-side')) && form.rows.some((t) => /Already added as Work/.test(t)) && form.name === 'side' && /chats, memory files and settings/.test(form.shared ?? '') && form.once === 1 && !form.envShown && form.add, form);
    check(`${z.n}: the dialog is the wide form width and inside the window`, form.box[2] - form.box[0] >= 700 && form.box[0] >= 0 && form.box[2] <= form.box[4] && form.box[3] <= form.box[5] + 1, form.box);
    await shot(`after-add-account-v2-${z.n}.png`);
    await key('Escape', 'Escape', 27);
    await M.eval(`[...document.querySelectorAll('button')].find((b) => /^Back to /.test((b.innerText || '').trim()))?.click(); 0`); await sleep(600);
  }
} catch (e) {
  check('the run finished', false, String(e?.stack ?? e).slice(0, 800));
} finally {
  try { host?.close(); } catch { /* gone */ }
  try { await run?.close(); } catch { /* gone */ }
  killLeftovers(DIR);
}
const failed = list.filter((r) => !r.ok);
log(`${list.length - failed.length}/${list.length} passed; pictures in ${OUT}`);
if (failed.length) process.exitCode = 1;
