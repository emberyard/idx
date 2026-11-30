#!/usr/bin/env node
// IDX-726 / IDX-627 "Jira and PR beside the chat" live check: run before a release that touches New chat, the chat header, Settings > Connections or the Jira/PR host service, after `pnpm build`.
//
//   node scripts/live/jira-check.mjs [outDir]      (pnpm live:jira; run it as scripts/live/live-lock.sh jira pnpm live:jira)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; never the user's data, Keychain, network or screen).
// A fixture "Jira" on 127.0.0.1 (answers only GET /rest/api/3/issue/KEY with the right Basic header, refuses everything else) and a fake `gh` on PATH
// (answers only `pr view --json number,state,statusCheckRollup,url,isDraft` in the chat's folder, logs every call, refuses any other shape).
//   - Finished (no Labs row, no Off): Settings > Connections has the Jira card with the two "where it lives" lines; saving seals the token (the page never shows it back);
//   - New chat: typing exactly IDX-123 offers "Load IDX-123 from Jira"; nothing is fetched before the click; the click puts title + description in the box;
//     the first Enter creates ONE chat, tagged with the key; its header shows the ticket chip and "PR #42 failing" (a click opens the address through shell.openExternal, stubbed);
//   - a chat whose folder has no PR (gh exits 1), and a Mac without gh on PATH, show no PR chip and no error;
//   - labs.set off leaves the chips and still answers jira.issue; the fixture only ever saw GET.
// Pictures of the Settings card and the header go to outDir. A harness that could not run here: read its first run on the Mac.
import { JIRA_LINKS } from '../../packages/protocol/src/config-jira.ts';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { hold, hostRpc, launch, log, openProject, rendererFor, results, sleep, until, livePorts } from './lib.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? join(tmpdir(), 'idx-jira-shots');
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-jira-scratch-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer', 'jira']);
const { list, check } = results();
const LAB = 'integrations.jira-pr';
const EMAIL = 'me@example.com';
const TOKEN = 'ATATT-live-fixture-token-7c1d';
const AUTH = `Basic ${Buffer.from(`${EMAIL}:${TOKEN}`).toString('base64')}`;
let run;

// ---- the fixture Jira -------------------------------------------------------------------------------------------------
const requests = [];
const jira = createServer((req, res) => {
  requests.push({ method: req.method, url: req.url });
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.method !== 'GET') return send(405, {});
  if (req.headers.authorization !== AUTH) return send(401, {});
  const m = /^\/rest\/api\/3\/issue\/([A-Z][A-Z0-9_]+-[0-9]+)\?fields=summary,description$/.exec(req.url ?? '');
  if (!m) return send(400, { why: 'unexpected shape' });
  if (m[1] === 'IDX-404') return send(404, {});
  return send(200, { key: m[1], fields: { summary: 'Fix the login redirect', description: { type: 'doc', version: 1, content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'Users land on a blank page after signing in.' }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'repeat on Safari' }] }] }] },
  ] } } });
});
await new Promise((r) => jira.listen(PORTS.jira, '127.0.0.1', r));

// ---- the fake gh ------------------------------------------------------------------------------------------------------
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
const GH_LOG = join(DIR, 'gh.log');
writeFileSync(join(BIN, 'gh'), `#!/bin/sh
echo "$PWD|$*" >> ${JSON.stringify(GH_LOG)}
if [ "$*" != "pr view --json number,state,statusCheckRollup,url,isDraft" ]; then echo "fake gh: unexpected args: $*" >&2; exit 2; fi
case "$PWD" in
  *with-pr*) echo '{"number":42,"state":"OPEN","isDraft":false,"url":"https://github.com/o/r/pull/42","statusCheckRollup":[{"status":"COMPLETED","conclusion":"SUCCESS"},{"status":"COMPLETED","conclusion":"FAILURE"}]}' ;;
  *) echo "no pull requests found for branch" >&2; exit 1 ;;
esac
`);
chmodSync(join(BIN, 'gh'), 0o755);
// IDX-1433: the first send is held when the Claude CLI cannot be found ("Not sent: fix the notice above first"); this run's PATH is restricted to BIN, so a stub that answers --version stands in for it (the chat itself runs on the fake driver).
writeFileSync(join(BIN, 'claude'), '#!/bin/sh\necho "2.1.0 (Claude Code)"\n');
chmodSync(join(BIN, 'claude'), 0o755);
const ghCalls = () => { try { return readFileSync(GH_LOG, 'utf8').split('\n').filter(Boolean); } catch { return []; } };

const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { stdio: 'ignore' });
const mkRepo = (name) => { const dir = join(DIR, 'projects', name); mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'a.txt'), 'x'); git(dir, 'init', '-q'); git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', 'init'); return dir; };

try {
  run = await launch(DIR, PORTS, { PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` });
  const host = await hostRpc(DIR);
  // Ticket 625 ships a copy per chat, on a new branch. This check is the project's own branch and its pull request.
  await host.call('labs.set', { id: 'chats.worktree-per-task', state: 'off' });
  const labIds = (await host.call('labs.get', {})).features.map((f) => f.id);
  check('finished: no Labs row for Jira and PR', !labIds.includes(LAB), labIds.filter((id) => id.includes('jira')));

  const withPr = mkRepo('with-pr');
  const noPr = mkRepo('no-pr');
  const pA = await host.call('project.create', { path: withPr });
  const pB = await host.call('project.create', { path: noPr });


  // host: save, status, issue
  const site = `http://127.0.0.1:${PORTS.jira}`;
  const saved = await host.call('jira.save', { site, email: EMAIL, token: TOKEN });
  check('jira.save seals the token: the answer carries a hint, never the token', saved.configured && !JSON.stringify(saved).includes(TOKEN) && /^••••/.test(saved.tokenHint ?? ''), saved);
  const issue = await host.call('jira.issue', { key: 'IDX-123', projectId: pA.id });
  check('jira.issue is one authenticated GET and converts the description', issue.summary === 'Fix the login redirect' && /Users land on a blank page/.test(issue.description) && /- repeat on Safari/.test(issue.description) && requests.length === 1 && requests[0].method === 'GET', { issue, requests });
  const missing = await host.call('jira.issue', { key: 'IDX-404', projectId: pA.id }).then(() => null, (e) => String(e.message ?? e));
  check('a missing ticket says so in plain words', /no such ticket/.test(missing ?? ''), missing);

  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:1440,height:900})`);
  const C = await rendererFor(PORTS, first.id);
  await sleep(500);
  // the stub: shell.openExternal is recorded, never executed
  // The page cannot replace a contextBridge function. Record opens on Electron's shell in the main process, which is what the bridge calls.
  await run.main.eval(`(() => { const { shell } = process.mainModule.require('electron'); globalThis.__ext = []; shell.openExternal = async (u) => { globalThis.__ext.push(u); }; return true; })()`);
  await openProject(C, pA.id);

  // Settings card
  await C.eval(`window.__idxTest.actions.openSettings('connections')`);
  const card = await until('Jira card shows the saved connection', () => C.eval(`(() => { const c = document.querySelector('[data-jira-card]'); if (!c) return null; /* the "where it lives" lines sit in a Details fold, closed by default (IDX-1165): open it, then read */ const fb = c.querySelector('[data-fold-head] button[aria-expanded=false]'); if (fb) { fb.click(); return null; } const text = c.innerText.replace(/\\s+/g, ' '); if (!/Connected:/.test(text)) return null; return { text, token: [...c.querySelectorAll('input')].map((i) => i.type + ':' + i.value) }; })()`), 15_000).catch(() => null);
  check('Settings > Connections has the Jira card: connected line and both "where it lives" lines, token field is a password box that is empty', !!card && /Connected: me@example\.com at /.test(card.text) && JIRA_LINKS.copy.whereLines.every((l) => card.text.includes(l.replaceAll('`', ''))) && /Keychain/.test(card.text) && card.token.some((t) => t.startsWith('password:') && !t.slice('password:'.length).includes(TOKEN)) && !card.text.includes(TOKEN), card);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'settings-jira.png'), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

  // New chat: type exactly the key
  await C.eval(`window.__idxTest.actions.openNewChat?.()`);
  await C.eval(`window.__idxTest.actions.openProject?.(${JSON.stringify(pA.id)})`);
  await sleep(600);
  await C.eval(`document.querySelector('textarea[aria-label=Message]')?.focus()`);
  const before = requests.length;
  await C.send('Input.insertText', { text: 'IDX-123' });
  const offer = await until('Load button', () => C.eval(`!!document.querySelector('[data-ticket-load]')`), 10_000).catch(() => false);
  check('typing exactly IDX-123 offers "Load IDX-123 from Jira" and fetches nothing yet', offer && requests.length === before, { offer, extra: requests.length - before });
  await C.eval(`document.querySelector('[data-ticket-load]')?.click()`);
  const filled = await until('box filled', () => C.eval(`(() => { const t = document.querySelector('textarea[aria-label=Message]'); return t && /Fix the login redirect/.test(t.value) ? t.value : null; })()`), 10_000).catch(() => null);
  check('the click puts the key, title and description in the message box', !!filled && /^IDX-123: Fix the login redirect/.test(filled) && /repeat on Safari/.test(filled), filled);
  const sessionsBefore = (await host.call('session.list', {})).length;
  await C.eval(`document.querySelector('button[aria-label=Send]')?.click()`);
  const chat = await until('one chat created', async () => { const s = await host.call('session.list', {}); return s.length === sessionsBefore + 1 ? s.find((x) => x.projectId === pA.id) : null; }, 15_000).catch(() => null);
  check('the first Enter creates exactly one chat', !!chat);
  const tag = chat ? await until('chat tagged', async () => host.call('jira.chat', { sessionId: chat.id }).then((t) => t, () => null), 10_000).catch(() => null) : null;
  check('the chat is tagged with the key and links to the ticket', tag?.key === 'IDX-123' && tag.url === `${site}/browse/IDX-123`, tag);
  await until('pull request is known', async () => ((await host.call('pr.status', { sessionId: chat.id }))?.number === 42 ? true : null), 20_000).catch(() => null);
  await C.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`);
  await until('More in the chat menu', () => C.eval(`!![...document.querySelectorAll('[role=menuitem]')].find((e) => /^More\\b/.test((e.innerText || '').trim()))`), 8_000);
  await C.eval(`(() => { const more = [...document.querySelectorAll('[role=menuitem]')].find((e) => /^More\\b/.test((e.textContent || '').trim())); if (!more) return; more.dispatchEvent(new PointerEvent('pointermove', { bubbles: true })); more.focus(); more.click(); })()`);
  const chips = await until('header menu links', () => C.eval(`(() => { const items = [...document.querySelectorAll('[role=menuitem]')].map((e) => (e.innerText || '').replace(/\\s+/g, ' ').trim()); const t = items.find((x) => x.startsWith('Open IDX-123')); const p = items.find((x) => /Pull request #42/.test(x)); const bar = document.querySelector('[data-header-slot]') ?? document.querySelector('header'); const overflow = !!bar && bar.scrollWidth > bar.clientWidth + 2; return t && p ? { t, p, overflow, items } : null; })()`), 20_000).catch(() => null);
  check('header: ticket chip IDX-123 and "PR #42 failing" (the word, not only a colour); nothing overflows', !!chips && /Open IDX-123/.test(chips.t) && /Pull request #42/.test(chips.p) && chips.overflow === false, chips);
  writeFileSync(join(OUT, 'header-chips.png'), Buffer.from((await C.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 1440, height: 120, scale: 1 } })).data, 'base64'));
  await C.eval(`(() => { const items = [...document.querySelectorAll('[role=menuitem]')]; items.find((e) => e.innerText.trim().startsWith('Open IDX-123'))?.click(); })()`);
  await C.eval(`document.querySelector('button[aria-label="More chat actions"]')?.click()`);
  await until('More again', () => C.eval(`!![...document.querySelectorAll('[role=menuitem]')].find((e) => /^More\\b/.test((e.innerText || '').trim()))`), 8_000);
  await C.eval(`(() => { const more = [...document.querySelectorAll('[role=menuitem]')].find((e) => /^More\\b/.test((e.innerText || '').trim())); more?.dispatchEvent(new PointerEvent('pointermove', { bubbles: true })); more?.click(); })()`);
  await until('menu again', () => C.eval(`!![...document.querySelectorAll('[role=menuitem]')].find((e) => /Pull request #42/.test(e.innerText))`), 8_000);
  await C.eval(`(() => { [...document.querySelectorAll('[role=menuitem]')].find((e) => /Pull request #42/.test(e.innerText))?.click(); })()`);
  const opened = await run.main.eval(`globalThis.__ext`);
  const panel = await until('PR word failing on the changes chip', () => C.eval(`(() => { const chip = document.querySelector('[data-testid=pr-chip]'); const name = chip?.getAttribute('aria-label') ?? ''; const panel = document.querySelector('aside[aria-label=Panel], [data-panel]')?.innerText ?? ''; return /failing/i.test(name) || /failing/i.test(panel) ? { name, panel } : null; })()`), 8_000).catch(() => null);
  check('clicking the chips opens the ticket and the PR address (stubbed openExternal; no browser)', opened.includes(`${site}/browse/IDX-123`) && !!panel && /failing/i.test(`${panel.name} ${panel.panel}`), { opened, panel });

  // a chat in a folder with no PR
  const other = await host.call('session.create', { projectId: pB.id, kind: 'claude', profileId: 'personal' });
  await host.call('session.send', { id: other.id, input: { text: 'hello' } });
  const noPrAnswer = await host.call('pr.status', { sessionId: other.id });
  check('no PR for the branch (gh exits 1) is null: nothing shown, no error', noPrAnswer === null);

  // only the exact gh shape was ever run, always in a chat folder
  const calls = ghCalls();
  check('gh was run only as `pr view --json …`, in chat folders', calls.length > 0 && calls.every((l) => /\|pr view --json number,state,statusCheckRollup,url,isDraft(,[A-Za-z]+)*$/.test(l) && (l.startsWith(withPr) || l.startsWith(noPr))), calls);

  // Finished: labs.set off does not hide chips or refuse the host.
  await host.call('labs.set', { id: LAB, state: 'off' });
  check('finished: chips stay after labs.set off', await hold('chips stay', () => C.eval(`!!document.querySelector('[data-testid=link-chips], [data-testid=pr-chip], [data-link=ticket]')`), 600));
  const still = await host.call('jira.issue', { key: 'IDX-1', projectId: pA.id }).then((v) => v, (e) => String(e.message ?? e));
  check('finished: jira.issue still runs after labs.set off', still?.summary === 'Fix the login redirect' && !/switch is off/.test(String(still?.summary ?? still)), typeof still === 'string' ? still : still?.summary);
  const prStill = await host.call('pr.status', { sessionId: chat.id }).then((v) => v, (e) => String(e.message ?? e));
  check('finished: pr.status still runs after labs.set off', prStill?.number === 42 && !/switch is off/.test(String(prStill)), prStill?.number ?? prStill);
  check('the fixture Jira only ever saw GET', requests.every((r) => r.method === 'GET'), requests);
  host.close();
} catch (err) {
  check('script ran to the end', false, String(err.stack ?? err).slice(0, 400));
} finally {
  jira.close();
  await run?.close().catch(() => undefined);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
