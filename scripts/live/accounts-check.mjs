#!/usr/bin/env node
// Accounts sign-in live check (ticket 274): run before a release that touches Settings ▸ Accounts, sign-in or terminals.
//
//   node scripts/live/accounts-check.mjs      (pnpm live:accounts)
//
// Hidden scratch IDX Dev (fake `claude` from scripts/live/fake-claude-auth.mjs, scratch data dir and HOME, CDP only). NO real
// sign-in, browser or Keychain: the fake "login" is a file in the account's folder. Drives the real UI:
//   a second account named "Claude account 2" (a second "Personal" and a shared folder are refused) -> Check says Not signed in
//   with a time -> Sign in opens the terminal INSIDE the row (instruction, link buttons) -> the fake login succeeds after a delay ->
//   the window checks by itself -> "Signed in as second@example.com" -> a failing login ends with a plain reason + Retry;
//   a slow status shows Timed out + Retry; Diagnose lists the facts; removing an account closes its sign-in.
// Exit 0 only when every check passes.
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ACCOUNTS } from '../../packages/protocol/src/config.ts';
import * as nav from './nav.mjs';
import { ROOT, hold, hostRpc, killLeftovers, launch, log, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-accounts-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();
// Settings is itself a dialog now: a confirm or Diagnose dialog opened on it is the last one in the page.
const TOP_DIALOG = "[...document.querySelectorAll('[role=dialog]')].at(-1)";
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live/fake-claude-auth.mjs'), 'utf8').replace(/^#!.*\n/, '')}`);
chmodSync(join(BIN, 'claude'), 0o755);
const scenario = (c) => writeFileSync(join(DIR, 'auth-control.json'), JSON.stringify(c));
scenario({ login: 'succeed', delayMs: 7000 });
// Ticket 279: a made-up user setup in the scratch HOME (never the real ~/.claude).
const USER_CLAUDE = join(DIR, 'home', '.claude');
mkdirSync(join(USER_CLAUDE, 'skills', 'mine'), { recursive: true });
writeFileSync(join(USER_CLAUDE, 'CLAUDE.md'), 'my instructions');
writeFileSync(join(USER_CLAUDE, 'settings.json'), JSON.stringify({ model: 'x', env: { ANTHROPIC_API_KEY: 'sk-ant-NOT-REAL-LIVE-FIXTURE' } }));

// IDX-287: made-up plugins folder and MCP servers of the user (one safe, one holding a token) in the scratch HOME.
mkdirSync(join(USER_CLAUDE, 'plugins', 'marketplaces'), { recursive: true });
writeFileSync(join(DIR, 'home', '.claude.json'), JSON.stringify({ oauthAccount: 'NOT-REAL-LIVE-FIXTURE', mcpServers: { fine: { command: 'node', args: ['s.js'] }, withToken: { command: 'x', env: { TOKEN: 'sk-NOT-REAL-LIVE-FIXTURE' } } } }));
// IDX-286: a made-up Gemini setup in the scratch HOME (never the real ~/.gemini): safe settings, an MCP server, and one with a token.
const USER_GEMINI = join(DIR, 'home', '.gemini');
mkdirSync(USER_GEMINI, { recursive: true });
writeFileSync(join(USER_GEMINI, 'GEMINI.md'), 'my gemini instructions');
writeFileSync(join(USER_GEMINI, 'settings.json'), JSON.stringify({ theme: 'dark', mcpServers: { fine: { command: 'node' }, withToken: { command: 'x', env: { TOKEN: 'sk-NOT-REAL-LIVE-FIXTURE' } } } }));

let run;
try {
  run = await launch(DIR, PORTS, { IDX_CLAUDE_PATH: join(BIN, 'claude') });
  const host = await hostRpc(DIR);
  // ---- host guards: names and folders
  const a = await host.call('account.create', { kind: 'claude-subscription', label: 'Claude account 2', config: {} });
  const err = (p) => host.call('account.create', p).then(() => null, (e) => String(e.message));
  check('a second "Personal" is refused', /already have an account called "Personal"/.test((await err({ kind: 'claude-subscription', label: 'personal', config: {} })) ?? ''));
  check('the same folder twice is refused', /already used by "Claude account 2"/.test((await err({ kind: 'claude-subscription', label: 'Again', config: { configDir: a.folder } })) ?? ''));
  // ticket 281: Use an existing folder is checked before it is taken
  const mine = join(DIR, 'my-claude-folder');
  mkdirSync(join(mine, 'projects'), { recursive: true });
  const vf = (path) => host.call('account.validateFolder', { provider: 'claude', path });
  check('validate: a folder that does not exist is blocked', (await vf(join(DIR, 'nope'))).ok === false);
  check('validate: your default ~/.claude (scratch HOME) is blocked', (await vf(join(DIR, 'home', '.claude'))).ok === false);
  check('validate: a folder another account uses is blocked, naming it', /Claude account 2/.test(JSON.stringify(await vf(a.folder))));
  const okv = await vf(mine);
  check('validate: a real Claude-looking folder passes with the "used as it is" table', okv.ok === true && okv.checks.some((c) => c.id === 'looks' && c.state === 'ok'));
  check('validate: checking wrote nothing into the folder', readdirSync(mine).join() === 'projects');
  check('the account folder exists with its row', existsSync(a.folder) && (await host.call('profile.list', {})).some((p) => p.id === a.id));

  // ---- IDX-287: plugins and MCP servers by reference (the account's own folder gets one small file; your .claude.json is never copied)
  const mcpFile = join(a.folder, 'idx-mcp.json');
  // IDX-1418 (#1417): a server holding a token is now SHARED with the token stripped (kept, no secret value in the file).
  check('mcp share: one small file of your servers is written in the account folder', existsSync(mcpFile) && JSON.stringify(Object.keys(JSON.parse(readFileSync(mcpFile, 'utf8')).mcpServers)) === '["fine","withToken"]', existsSync(mcpFile) ? readFileSync(mcpFile, 'utf8') : 'no file');
  check('mcp share: nothing of your sign-in state and no secret value is in it; the token-holding server is kept without its token', existsSync(mcpFile) && !/NOT-REAL|oauthAccount|TOKEN/.test(readFileSync(mcpFile, 'utf8')) && !!JSON.parse(readFileSync(mcpFile, 'utf8')).mcpServers.withToken && !JSON.parse(readFileSync(mcpFile, 'utf8')).mcpServers.withToken.env);
  check('mcp share: the file is private (0600) and your .claude.json is not linked into the account', existsSync(mcpFile) && (lstatSync(mcpFile).mode & 0o777) === 0o600 && !existsSync(join(a.folder, '.claude.json')));
  const ash = await host.call('account.sharing', { id: a.id });
  check('inherits table: plugins read from your folder, MCP rebuilt at each start with the left-out server named', ash.rows.some((r) => r.id === 'plugins' && r.state === 'linked') && ash.rows.some((r) => r.id === 'mcp' && r.state === 'refreshed' && /withToken/.test(r.detail ?? '')), JSON.stringify(ash.rows.map((r) => [r.id, r.state])));
  await host.call('account.setSharing', { id: a.id, mode: 'clean', selected: [] });
  check('Start clean takes the MCP file away again', !existsSync(mcpFile));
  await host.call('account.setSharing', { id: a.id, mode: 'share', selected: [] });
  check('Share my setup brings it back', existsSync(mcpFile));

  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  const M = await rendererFor(PORTS, first.id);
  await until('app ready', () => M.eval(`!document.querySelector('[aria-label^="Starting"]')`));
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined); // another live run's window can take focus and close a ⋯ menu at once
  await M.eval(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: true, bubbles: true }))`);
  await sleep(600);
  const click = (re) => M.eval(`(() => { const b = [...document.querySelectorAll('button')].find((b) => new RegExp(${JSON.stringify(re)}).test((b.getAttribute('aria-label') || b.innerText || '').trim())); if (b) b.click(); return !!b; })()`);
  await nav.settings(M, 'profiles'); // IDX-1433: the page is now "Agents and accounts" (section 'profiles')
  await sleep(800); // let the Settings dialog finish opening (a ⋯ menu pressed during its focus move closes at once)
  await until('Accounts page', async () => M.eval(`!!document.querySelector('[data-account]')`), 10000);
  const rowOf = `[...document.querySelectorAll('[data-account]')].find((r) => r.querySelector('[data-testid=account-name]')?.innerText === 'Claude account 2')`;
  const inRow = (expr) => M.eval(`(() => { const row = ${rowOf}; return row ? (${expr}) : null; })()`);
  const rowText = () => inRow(`row.innerText.replace(/\\s+/g, ' ')`);
  const clickInRow = (re) => inRow(`(() => { const b = [...row.querySelectorAll('button, a')].find((b) => new RegExp(${JSON.stringify(re)}).test((b.getAttribute('aria-label') || b.innerText || '').trim())); if (b) b.click(); return !!b; })()`);
  const clickMenu = async (re) => {
    // The row re-renders while its first check runs; press the ⋯ again until the menu is really open (it opens, never toggles, when closed).
    await until('menu', async () => { if (!(await M.eval(`!!document.querySelector('[role=menuitem]')`))) { await inRow(`[...row.querySelectorAll('button')].find((x) => x.getAttribute('aria-label') === 'Claude account 2: more')?.scrollIntoView({ block: 'center' })`); await clickInRow('Claude account 2: more'); } await sleep(300); return M.eval(`!!document.querySelector('[role=menuitem]')`); }, 8000, 100).catch(async (e) => { log('DIAG', await inRow(`JSON.stringify([[...row.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') || b.innerText), [...document.querySelectorAll('[role^=menu]')].map((m) => m.getAttribute('role') + ':' + m.innerText.slice(0, 80))])`)); throw e; });
    return M.eval(`(() => { const e = [...document.querySelectorAll('[role=menuitem]')].find((x) => new RegExp(${JSON.stringify(re)}).test(x.innerText.trim())); if (e) e.click(); return !!e; })()`);
  };

  // ---- Check
  await until('first check done', async () => /Not signed in/.test((await rowText()) ?? ''), 15000);
  check('Check: Not signed in, with when it was checked and how long', /Not signed in · checked .+ in \d/.test(await rowText()), await rowText());
  await clickMenu('^Check$');
  const sawChecking = await until('checking visible', async () => (await inRow(`!!row.querySelector('[data-testid=account-checking]')`)) || /checked/.test((await rowText()) ?? '') && false, 1500, 40).catch(() => false);
  log('checking state seen while running:', !!sawChecking); // a 0.1 s fake can finish first; the renderer test pins it
  check('Check answers again (never silent)', await until('answered', async () => /Not signed in · checked/.test((await rowText()) ?? ''), 8000).catch(() => false));

  // ---- Sign in (succeeds after 2.5 s)
  await clickInRow('^Sign in Claude account 2$');
  const panel = await until('sign-in panel in the row', async () => inRow(`row.querySelector('[data-testid=signin-panel]')?.innerText.replace(/\\s+/g, ' ') ?? null`), 8000).catch(() => null);
  check('Sign in opens the panel inside the row with the instruction', !!panel && panel.includes(ACCOUNTS.signIn.claudeInstruction), panel);
  const termId = await inRow(`row.querySelector('[data-testid=signin-panel]')?.getAttribute('data-terminal-id') ?? null`);
  const screenText = () => M.eval(`(window.__idxTerm?.inspect(${JSON.stringify(termId)})?.lines ?? []).join('\\n')`);
  const seen = await until('fake CLI output in the terminal', async () => /Opening browser|Paste code/.test((await screenText()) ?? ''), 10000).catch(() => false);
  const term = await screenText();
  check('the terminal runs the fake `claude auth login` and shows its output', !!seen, term);
  check('the terminal is visible in the row, not in a hidden panel', await inRow(`(() => { const r = row.querySelector('[data-testid=terminal-view]')?.getBoundingClientRect(); return !!r && r.width > 100 && r.height > 50; })()`));
  const link = await until('link button enabled', () => inRow(`(() => { const b = [...row.querySelectorAll('button')].find((b) => /Open sign-in link in my browser/.test(b.innerText)); return !!b && !b.disabled; })()`), 8000).catch(() => false);
  check('"Open sign-in link in my browser" is offered once the CLI printed a link', !!link);
  check('"Show sign-in terminal" / "Hide terminal" is reachable', (await inRow(`/Hide terminal|Show sign-in terminal/.test(row.innerText)`)) === true);
  const ok = await until('Signed in as', async () => /Signed in as second@example\.com/.test((await inRow(`row.querySelector('[data-testid=signin-phase]')?.innerText ?? ''`)) ?? ''), 20000).catch(() => false);
  check('after the login process exits: "Signed in as second@example.com" (automatic re-check)', !!ok, await rowText());
  check('the credentials really landed in the account folder, not elsewhere', existsSync(join(a.folder, '.fake-auth.json')));
  await clickInRow('^Done$');
  check('the row now says Signed in with plan and email', await until('row signed in', async () => /Signed in/.test((await rowText()) ?? '') && /sec…@example\.com/.test((await rowText()) ?? ''), 8000).catch(() => false), await rowText());

  // ---- Sign out then a failing login
  await clickInRow('Claude account 2: more');
  await until('menu', () => M.eval(`!!document.querySelector('[role=menuitem]')`), 4000);
  await M.eval(`[...document.querySelectorAll('[role=menuitem]')].find((e) => /Sign out/.test(e.innerText))?.click()`);
  check('Sign out: signed out by the CLI\'s own logout, panel says so', await until('signed out', async () => /Signed out\./.test((await inRow(`row.querySelector('[data-testid=signin-phase]')?.innerText ?? ''`)) ?? ''), 15000).catch(() => false));
  await clickInRow('^Done$');
  scenario({ login: 'fail', delayMs: 800 });
  await until('Sign in button back', async () => (await clickInRow('^Sign in Claude account 2$')), 8000);
  const failed = await until('failure shown', async () => /code 1\) but the agent still says not signed in/.test((await inRow(`row.querySelector('[data-testid=signin-phase]')?.innerText ?? ''`)) ?? ''), 20000).catch(() => false);
  check('a failing login ends with a plain reason, exit code, Retry and Diagnose', !!failed && (await inRow(`/Retry/.test(row.innerText) && /Diagnose/.test(row.innerText)`)) === true, await rowText());
  const failedId = await inRow(`row.querySelector('[data-testid=signin-panel]')?.getAttribute('data-terminal-id') ?? null`);
  check('the failed login\'s terminal stays so its message can be read', /Login failed: access denied/.test((await M.eval(`(window.__idxTerm?.inspect(${JSON.stringify(failedId)})?.lines ?? []).join('\\n')`)) ?? ''));
  scenario({ login: 'succeed', delayMs: 800 });
  await clickInRow('^Retry$');
  check('Retry runs the sign-in again and succeeds', await until('retry ok', async () => /Signed in as second@example\.com/.test((await inRow(`row.querySelector('[data-testid=signin-phase]')?.innerText ?? ''`)) ?? ''), 20000).catch(() => false));
  await clickInRow('^Done$');

  // ---- slow status -> Timed out + Retry
  scenario({ login: 'succeed', statusHangMs: 12000 });
  await clickMenu('^Check$');
  const slow = await until('timed out shown', async () => /Timed out/.test((await rowText()) ?? '') && /did not answer in 8 s/.test((await rowText()) ?? ''), 20000).catch(() => false);
  check('a slow status shows "Timed out … did not answer in 8 s" with Retry', !!slow && (await inRow(`!![...row.querySelectorAll('button')].find((b) => /Retry check/.test(b.getAttribute('aria-label') ?? ''))`)) === true, await rowText());
  scenario({ login: 'succeed' });
  await clickInRow('^Retry check Claude account 2');
  check('Retry (patient) then answers', await until('retry answered', async () => /Signed in/.test((await rowText()) ?? '') && !/Timed out/.test((await rowText()) ?? ''), 20000).catch(() => false));

  // ---- Diagnose (IDX-787: the summary is the page; the raw report is behind Details)
  await clickMenu('^Diagnose');
  const summary = await until('diagnose summary', () => M.eval(`document.querySelector('[data-testid=diagnose-summary]')?.innerText ?? null`), 20000).catch(() => null);
  check('Diagnose summary names the folder and says it only reads', !!summary && summary.includes(a.folder) && /Folder/.test(summary) && /It only reads/.test(await M.eval(`document.body.innerText`)), summary);
  await M.eval(`${TOP_DIALOG}?.querySelectorAll('button') && [...${TOP_DIALOG}.querySelectorAll('button')].find((b) => /^Details$/.test(b.innerText.trim()))?.click()`);
  const diag = await until('diagnose text', () => M.eval(`document.querySelector('[data-testid=diagnose-text]')?.innerText ?? null`), 8000).catch(() => null);
  check('Diagnose details list CLI version, status exit code and where the login lives, with no secrets', !!diag && diag.includes(a.folder) && /version 2\.1\.295/.test(diag) && /Status check: exit 0/.test(diag) && /Keychain/.test(diag) && !/sk-ant|Bearer/.test(diag), diag);
  await M.eval(`[...${TOP_DIALOG}.querySelectorAll('button')].find((b) => /^Close$/.test(b.innerText))?.click()`);

  // ---- IDX-277: the folder is shown on the row (Reveal is never clicked here: it would open Finder on a real screen)
  check('the row shows its folder with Reveal in Finder, Copy path and the facts', await inRow(`(() => { const f = row.querySelector('[data-testid=account-folder]'); return !!f && f.querySelector('[data-testid=account-folder-path]')?.innerText === ${JSON.stringify(a.folder)} && /Made by IDX/.test(f.innerText) && /Reveal in Finder/.test(f.innerText) && /Copy path/.test(f.innerText) && /last checked/.test(f.innerText); })()`), await inRow(`row.querySelector('[data-testid=account-folder]')?.innerText ?? 'none'`));

  // ---- ticket 279: Share my setup (default for an added account): links by reference, risky settings stripped, reversible
  const isLink = (rel) => { try { return lstatSync(join(a.folder, rel)).isSymbolicLink(); } catch { return false; } };
  check('a new account shares by default: CLAUDE.md and skills are links to the user\'s own', isLink('CLAUDE.md') && isLink('skills'));
  const copy = existsSync(join(a.folder, 'settings.json')) ? readFileSync(join(a.folder, 'settings.json'), 'utf8') : '';
  check('settings with an env key are NOT linked: an own copy without the risky keys', !isLink('settings.json') && copy.includes('"model"') && !copy.includes('sk-ant'), copy);
  check('no sign-in file was shared into the account', !existsSync(join(a.folder, '.credentials.json')) || !isLink('.credentials.json'));
  // Share setup left the account card for Settings ▸ Accounts ▸ Advanced (ticket 1165). The proof is the same table and the same two modes.
  await M.eval(`document.querySelector('[data-advanced-toggle]')?.click()`);
  await until('share setup', () => M.eval(`!!document.querySelector('[data-share-account]')`), 8000);
  await M.eval(`(() => { const card = [...document.querySelectorAll('[data-share-account]')].find((c) => c.innerText.includes('Claude account 2')); const b = card?.querySelector('[data-testid=share-setup] button'); if (b) b.click(); return !!b; })()`);
  const inhText = () => M.eval(`(() => { const card = [...document.querySelectorAll('[data-share-account]')].find((c) => c.innerText.includes('Claude account 2')); return card?.querySelector('[data-testid=share-setup]')?.innerText.replace(/\\s+/g, ' ') ?? null; })()`);
  const inh = await until('inherits table', async () => { const t = await inhText(); return t && /risky keys left out/.test(t) ? t : null; }, 8000).catch(() => inhText());
  check('"What this account inherits" lists Linked items and the stripped settings copy', !!inh && /What this account inherits/.test(inh) && /Linked/.test(inh) && /risky keys left out/.test(inh), inh);
  const shareRadio = (re) => M.eval(`(() => { const card = [...document.querySelectorAll('[data-share-account]')].find((c) => c.innerText.includes('Claude account 2')); const b = [...(card?.querySelectorAll('[role=radio]') ?? [])].find((x) => new RegExp(${JSON.stringify(re)}).test(x.innerText)); if (b) b.click(); return !!b; })()`);
  await shareRadio('Start clean');
  check('Start clean removes the links it made, and the user\'s own files stay', await until('links removed', async () => !isLink('CLAUDE.md') && !isLink('skills'), 6000).catch(() => false) && existsSync(join(USER_CLAUDE, 'CLAUDE.md')) && existsSync(join(USER_CLAUDE, 'skills', 'mine')));
  await shareRadio('Share my setup');
  check('Share my setup links them again (reversible)', await until('links back', async () => isLink('CLAUDE.md') && isLink('skills'), 6000).catch(() => false));

  // ---- IDX-278: the capability fold reads the one table (a subscription login: every feature on, flat plan, plan meters not a tokens line)
  await clickInRow('^What this account can do');
  const fold = await until('capability fold', () => inRow(`row.querySelector('[data-testid=capability-fold]')?.innerText.replace(/\\s+/g, ' ') ?? null`), 4000).catch(() => null);
  check('the row lists what the account can do from the table (flat plan, five features, none greyed)', !!fold && /Flat plan/.test(fold) && /Phone access/.test(fold) && /Routines/.test(fold) && (await inRow(`row.querySelectorAll('[data-capability][aria-disabled=true]').length === 0 && row.querySelectorAll('[data-capability]').length === 5`)) === true, fold);
  check('a subscription account shows no tokens-and-cost line in place of its plan meters', (await inRow(`!row.querySelector('[data-testid=usage-style-note]')`)) === true);

  // ---- removing an account closes its sign-in
  scenario({ login: 'succeed', delayMs: 30000 });
  await clickInRow('Claude account 2: more');
  await until('menu', () => M.eval(`!!document.querySelector('[role=menuitem]')`), 4000);
  await M.eval(`[...document.querySelectorAll('[role=menuitem]')].find((e) => /Switch account/.test(e.innerText))?.click()`);
  await until('second sign-in running', async () => /Waiting for you/.test((await inRow(`row.querySelector('[data-testid=signin-phase]')?.innerText ?? ''`)) ?? ''), 10000);
  await clickMenu('^Remove');
  await until('Remove button', () => M.eval(`!!document.querySelector('[role=dialog]')`), 5000);
  await until('confirm dialog', () => M.eval(`!!document.querySelector('[role=dialog]')`), 5000);
  await M.eval(`[...${TOP_DIALOG}.querySelectorAll('button')].find((b) => /^Remove from /.test(b.innerText))?.click()`);
  await until('row gone', async () => !(await M.eval(`!!(${rowOf})`)), 12000).catch(() => null);
  check('removing the account removes its sign-in panel too (no orphan terminal)', !(await M.eval(`!!document.querySelector('[data-testid=signin-panel]')`)));
  check('the account is gone from the host as well', !(await host.call('profile.list', {})).some((p) => p.id === a.id));
  // ---- IDX-277: Remove from IDX deleted nothing; the folder is listed as one IDX no longer uses; Also delete files needs the name
  check('Remove from IDX left the folder on disk', existsSync(a.folder) && existsSync(join(a.folder, '.fake-auth.json')));
  check('the folder is on the "Folders IDX no longer uses" list', (await host.call('account.retiredFolders', {})).some((f) => f.path === a.folder && f.label === 'Claude account 2'));
  await until('retired fold', () => click('^Folders IDX no longer uses'), 8000);
  await until('retired item', () => M.eval(`!!document.querySelector('[data-testid=retired-folder]')`), 5000);
  await M.eval(`[...document.querySelectorAll('[data-testid=retired-folder] button')].find((b) => /Also delete files/.test(b.getAttribute('aria-label') ?? ''))?.click()`);
  await until('delete dialog', () => M.eval(`!!document.querySelector('[role=dialog]')`), 5000);
  const delDisabled = () => M.eval(`[...${TOP_DIALOG}.querySelectorAll('button')].find((b) => /^Delete files$/.test(b.innerText))?.disabled`);
  check('Delete files is disabled until the name is typed', (await delDisabled()) === true);
  await M.eval(`(() => { const i = ${TOP_DIALOG}.querySelector('input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'Claude account 2'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  check('...and enabled once it matches', await until('enabled', async () => (await delDisabled()) === false, 3000).catch(() => false));
  await M.eval(`[...${TOP_DIALOG}.querySelectorAll('button')].find((b) => /^Delete files$/.test(b.innerText))?.click()`);
  check('Delete files removed the folder, and the list is empty again', await until('folder gone', async () => !existsSync(a.folder) && (await host.call('account.retiredFolders', {})).length === 0, 8000).catch(() => false));
  // ---- IDX-284: the add-account wizard names the six kinds, says which sign-in opens the browser, and warns on Gemini Google sign-in
  await until('Add account button', () => click('^Add account$'), 5000);
  await until('wizard', () => M.eval(`!!document.querySelector('[data-testid=wizard-choices]')`), 5000);
  const radios = () => M.eval(`[...document.querySelectorAll('[data-testid=wizard-choices] [role=radio]')].map((r) => r.dataset.choice)`);
  check('wizard: six plain choices', JSON.stringify(await radios()) === JSON.stringify(['claude-subscription', 'claude-api-key', 'gemini-api-key', 'gemini-google', 'cloud', 'antigravity-google']), JSON.stringify(await radios()));
  const pick = (id) => M.eval(`document.querySelector('[data-choice=${id}]')?.click()`);
  const said = () => M.eval(`document.querySelector('[data-testid=wizard-signin]')?.innerText ?? ''`);
  check('wizard: the subscription sign-in opens the browser', /opens your browser/i.test(await said()), await said());
  await pick('claude-api-key');
  check('wizard: an API key opens no browser', await until('no browser', async () => /Nothing opens in your browser/.test(await said()), 3000).catch(() => false), await said());
  await pick('gemini-google');
  check('wizard: Gemini Google sign-in says free / AI Pro / AI Ultra moved to Antigravity (18 Jun 2026)', await until('warn', () => M.eval(`/18 Jun 2026/.test(document.querySelector('[data-testid=wizard-warn]')?.innerText ?? '')`), 3000).catch(() => false));
  await pick('antigravity-google');
  check('wizard: Antigravity says terminal only, no switching', await until('agy', () => M.eval(`/Terminal only/.test(document.querySelector('[data-testid=wizard-warn]')?.innerText ?? '')`), 3000).catch(() => false));
  await M.eval(`[...${TOP_DIALOG}.querySelectorAll('button')].find((b) => /^Compare what each can do$/.test(b.innerText))?.click()`);
  check('wizard: the comparison table lists every capability for all six', await until('table', () => M.eval(`document.querySelectorAll('[data-testid=wizard-compare] tr[data-capability]').length === 5 && document.querySelectorAll('[data-testid=wizard-compare] thead th').length === 7`), 3000).catch(() => false));
  await M.eval(`[...${TOP_DIALOG}.querySelectorAll('button')].find((b) => /^Cancel$/.test(b.innerText))?.click()`);
  // ---- IDX-285: Google routes are said plainly; an unconfirmed Gemini Google sign-in is not promised
  // Added through the real wizard (which also refreshes the list on screen).
  const addViaUi = async (choice, name, licence) => {
    await until('no dialog open', () => M.eval(`document.querySelectorAll('[role=dialog]').length <= 1`), 5000);
    await until('Add account button', () => click('^Add account$'), 5000);
    await until('wizard', () => M.eval(`!!document.querySelector('[data-testid=wizard-choices]')`), 5000);
    await M.eval(`document.querySelector('[data-choice=${choice}]')?.click()`);
    await M.eval(`(() => { const i = document.querySelector('input[aria-label="Account name"]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(name)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    if (licence) await M.eval(`[...document.querySelectorAll('[data-testid=licence-field] input')].forEach((c) => c.click())`);
    await sleep(200);
    await M.eval(`[...document.querySelectorAll('form[aria-label="Add an account"] button')].find((b) => b.innerText === 'Add')?.click()`);
    await until(`${name} added`, async () => (await host.call('profile.list', {})).some((p) => p.label === name), 8000).catch(async (e) => { throw new Error(`${e.message} :: dialog says ${await M.eval(`${TOP_DIALOG}?.innerText?.slice(0, 400) ?? 'no dialog'`)}`); });
  };
  await addViaUi('gemini-google', 'Acme Gemini', false);
  await addViaUi('gemini-google', 'Acme Licenced', true);
  const byLabel = async (l) => (await host.call('profile.list', {})).find((p) => p.label === l);
  const gg = await byLabel('Acme Gemini');
  const gl = await byLabel('Acme Licenced');
  const gk = await host.call('account.create', { kind: 'gemini-api-key', label: 'Gem Key', config: { apiKey: 'AIza-NOT-REAL-FIXTURE' } });
  await sleep(800);
  // A CLI that is not on this machine is folded under "Not installed", and its accounts are not in the page until that fold is open.
  await M.eval(`[...document.querySelectorAll('button')].find((b) => /^Not installed/.test(b.innerText.trim()))?.click()`);
  const badgeOf = (label) => M.eval(`(() => { const names = [...document.querySelectorAll('[data-testid=account-name]')]; const r = [...document.querySelectorAll('[data-account]')].find((row) => (row.querySelector('[data-testid=account-name]')?.textContent ?? '').includes(${JSON.stringify(label)})); if (r) { r.scrollIntoView({ block: 'center' }); return r.querySelector('[data-testid=route-badge]')?.innerText ?? ''; } return 'MISSING:' + names.map((e) => e.textContent).join('|'); })()`);
  check('route: an unconfirmed Gemini Google sign-in shows "Route not confirmed"', await until('badge', async () => (await badgeOf('Acme Gemini')) === 'Route not confirmed', 8000).catch(() => false), String(await badgeOf('Acme Gemini')));
  check('route: with the licence note there is no such badge, and the API key route is Gemini CLI', (await badgeOf('Acme Licenced')) === '' && gk.kind === 'gemini-api-key');
  // ---- IDX-286: Gemini sharing is a copy rebuilt at start (the documented system-defaults layer is refused by Gemini CLI for user-owned folders)
  const gs = existsSync(join(gg.folder, '.gemini', 'settings.json')) ? JSON.parse(readFileSync(join(gg.folder, '.gemini', 'settings.json'), 'utf8')) : null;
  check('gemini share: settings were copied without the server that holds a token', !!gs && gs.theme === 'dark' && !!gs.mcpServers?.fine && !gs.mcpServers?.withToken && !JSON.stringify(gs).includes('NOT-REAL'), JSON.stringify(gs));
  check('gemini share: the account keeps its own sign-in choice', gs?.security?.auth?.selectedType === 'oauth-personal');
  check('gemini share: GEMINI.md is linked to the user\'s file, not copied', existsSync(join(gg.folder, '.gemini', 'GEMINI.md')) && lstatSync(join(gg.folder, '.gemini', 'GEMINI.md')).isSymbolicLink());
  const gsh = await host.call('account.sharing', { id: gg.id });
  check('gemini share: the inherits table says "refreshed" for settings and names what was left out', gsh.rows.some((r) => r.id === 'settingsLayer' && r.state === 'refreshed' && /mcpServers\.withToken/.test(r.detail ?? '')), JSON.stringify(gsh.rows.map((r) => [r.id, r.state])));

  check('route: the licence note was saved as typed', (await host.call('profile.list', {})).find((p) => p.id === gl.id)?.config?.codeAssistLicence === 'yes' && gg.id !== gk.id);
  // ---- IDX-288: moving a started chat is the person's call, one agent only, and a pay-per-token target needs its project confirm
  mkdirSync(join(DIR, 'projects', 'alpha'), { recursive: true });
  const proj = await host.call('project.create', { path: join(DIR, 'projects', 'alpha') });
  const sa = await host.call('account.create', { kind: 'claude-subscription', label: 'Switch A', config: {} });
  const sb = await host.call('account.create', { kind: 'claude-subscription', label: 'Switch B', config: {} });
  const sk = await host.call('account.create', { kind: 'claude-api-key', label: 'Switch Key', config: { apiKey: 'sk-ant-NOT-REAL-FIXTURE' } });
  const chat = await host.call('session.create', { projectId: proj.id, kind: 'claude', profileId: sa.id });
  const sessOf = async (id) => (await host.call('session.list', { includeArchived: true })).find((x) => x.id === id);
  const refused = (p) => host.call('session.setAccount', p).then(() => null, (e) => String(e.message));
  check('switch: a Gemini account cannot take a Claude chat (a different CLI is a new chat)', /not a Claude account/.test((await refused({ id: chat.id, profileId: gg.id })) ?? ''), String(await refused({ id: chat.id, profileId: gg.id })));
  check('switch: a pay-per-token account is refused until its project confirm', /confirm|billed per token|metered/i.test((await refused({ id: chat.id, profileId: sk.id })) ?? ''), String(await refused({ id: chat.id, profileId: sk.id })));
  check('switch: nothing moved by those refusals', (await sessOf(chat.id)).profileId === sa.id);
  await host.call('session.setAccount', { id: chat.id, profileId: sb.id }).catch(() => null); // the fake CLI cannot resume a chat; the account still moves
  check('switch: by hand to another subscription account, the chat now belongs to it', (await sessOf(chat.id)).profileId === sb.id);
  check('switch: and it stays there (no automatic rotation back or on)', await hold('profile stays', async () => (await sessOf(chat.id)).profileId === sb.id, 500));
  // ---- IDX-290: names are unique through the guard, so no account carries the old-duplicate prompt on screen
  check('migration: no account shows the duplicate-name prompt when every name is unique', (await M.eval(`document.querySelectorAll('[data-testid=account-duplicate-name]').length`)) === 0);
  host.close();
} catch (e) {
  check('script ran to the end', false, String(e.stack ?? e).slice(0, 600));
} finally {
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('no process left behind', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
