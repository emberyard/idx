// IDX-1877 prototype pictures (not a gate): one busy scene on a hidden scratch app, the same scene with each prototype switch off and on.
//   scripts/live/live-lock.sh proto1877 node --no-warnings scripts/live/proto1877-shots.mjs <outDir> [--only=a,b] [--quick]
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { hostRpc, killLeftovers, launch, listLeftovers, livePorts, log, openProject, rendererFor, settled, skipIntro, sleep, stallWatch, until, untilGone } from './lib.mjs';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--'));
if (!OUT) throw new Error('an output folder is needed');
mkdirSync(OUT, { recursive: true });
const ONLY = args.find((a) => a.startsWith('--only='))?.slice(7).split(',') ?? null;
const NEAR = args.includes('--near');
const W = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1877-proto-')));
const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
const BIN = join(DIR, 'bin'); mkdirSync(BIN, { recursive: true });
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(W, 'scripts/live/proto1877-fake.mjs'), 'utf8').replace(/^#!.*\n/, '')}`); chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin` };
const MIN = 60_000; const now = Date.now();
const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let run; let host; let M; let first;
const close = async () => {
  try { host?.close(); } catch { /* gone */ }
  try { await run?.close(); } catch (e) { console.error('close', e?.message); }
  try { await settled(run); } catch { /* gone */ }
  await untilGone('children', () => listLeftovers(DIR).some((r) => !/crashpad-handler/.test(r.command)), 20000).catch(() => {});
  const left = killLeftovers(DIR); if (left.length) console.error('LEFTOVERS killed', left.length);
};
stallWatch(180000, close);

const FILES = [['src/cart/total.ts', 34, 12], ['src/cart/Summary.tsx', 8, 41], ['src/cart/CouponField.tsx', 22, 17], ['src/cart/total.test.ts', 58, 0], ['src/theme/errors.css', 6, 4], ['src/orders/createOrder.ts', 11, 9], ['src/orders/createOrder.test.ts', 27, 3], ['docs/checkout.md', 14, 2]];
const PROJECTS = [['checkout-app', 'Checkout app'], ['billing-service', 'Billing service'], ['docs-site', 'Docs site'], ['mobile-client', 'Mobile client']];
const git = (cwd, ...a) => execFileSync('/usr/bin/git', ['-C', cwd, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.invalid', ...a], { stdio: 'pipe' });
function makeFolder(name) {
  const p = join(DIR, 'projects', name); mkdirSync(p, { recursive: true });
  writeFileSync(join(p, 'README.md'), `# ${name}\n\nA sample project.\n`);
  const main = name === 'checkout-app';
  if (main) for (const [f, , del] of FILES) { mkdirSync(dirname(join(p, f)), { recursive: true }); writeFileSync(join(p, f), Array.from({ length: Math.max(del, 1) + 6 }, (_, i) => `// old line ${i}`).join('\n') + '\n'); }
  git(p, 'init', '-q', '-b', 'main'); git(p, 'add', '-A'); git(p, 'commit', '-q', '-m', 'Start');
  if (main) { git(p, 'checkout', '-q', '-b', 'fix/cart-total'); for (const [f, add, del] of FILES) writeFileSync(join(p, f), [...Array.from({ length: 6 }, (_, i) => `// old line ${i}`), ...Array.from({ length: add }, (_, i) => `export const line${i} = ${i};`), ...(del === 0 ? ['// old line 6'] : [])].join('\n') + '\n'); }
  return p;
}
const T = (text) => ({ type: 'text', text });
const use = (id, name, input) => ({ type: 'tool_use', id, name, input });
const ANSWER = `The checkout total is right now. The order page and the cart page use the same function, so they can no longer disagree.

**What was wrong**

- The total was worked out in two places, and only one of them took the coupon off.
- The coupon field lost focus after every key, because it was rebuilt on each change.
- Error text was red on red in the dark theme.

**What I changed**

- \`cartTotal\` in \`src/cart/total.ts\` is the one place that adds up a cart. It never goes below zero.
- \`Summary.tsx\` and \`createOrder.ts\` call it, and the second copy is gone.
- The coupon field keeps its place in the page, so typing works.

All 48 cart and order tests pass. One thing for you to decide: an order made before today keeps its old total. I left those alone.`;

function seed(pids) {
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const cols = new Set(db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name));
  const base = ['id', 'project_id', 'profile_id', 'kind', 'title', 'status', 'provider_session_id', 'created_at', 'updated_at', 'last_event_at'];
  for (const extra of ['last_activity_at', 'pinned', 'preview', 'permission_mode', 'archived', 'model']) if (cols.has(extra)) base.push(extra);
  const ins = db.prepare(`INSERT INTO sessions (${base.join(', ')}) VALUES (${base.map(() => '?').join(', ')})`);
  let m = 0;
  const msg = (sid, role, parts, ts, id) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id ?? `m${String(++m).padStart(4, '0')}`, sid, role, JSON.stringify(parts), ts);
  const sess = (n, p, title, ago, o = {}) => {
    const id = u(n); const t = now - ago * MIN;
    const row = { id, project_id: pids[p], profile_id: 'personal', kind: o.kind ?? 'claude', title, status: o.status ?? 'idle', provider_session_id: `prov-${n}`, created_at: t - 30 * MIN, updated_at: t, last_event_at: t, last_activity_at: t, pinned: o.pinned ? 1 : 0, preview: title, permission_mode: 'accept-edits', archived: 0, model: (o.kind ?? 'claude') === 'claude' ? 'claude-opus-5-5' : null };
    ins.run(...base.map((c) => row[c]));
    if (o.said) { msg(id, 'user', [T(`${title}.`)], t - 6 * MIN); msg(id, 'assistant', [T(o.said)], t); }
    return id;
  };
  // The chat in front: one long finished turn, 45 minutes ago.
  const main = sess(1, 0, 'Review the checkout flow and fix the total', 45);
  let t = now - 52 * MIN; const at = (s) => (t += s * 1000);
  msg(main, 'user', [T('Review the checkout flow and fix the total. Customers say the cart and the order page show different amounts.')], t);
  const step = (id, name, input, output, isError = false) => { msg(main, 'assistant', [use(id, name, input)], at(6)); msg(main, 'tool', [{ type: 'tool_result', id, output, isError }], at(9), `tool:${id}`); };
  msg(main, 'assistant', [T('I will read the cart and order code first, then reproduce the difference.')], at(4));
  step('t1', 'Read', { file_path: 'src/cart/total.ts' }, 'export const line0 = 0;'); step('t2', 'Read', { file_path: 'src/cart/Summary.tsx' }, 'export const line0 = 0;'); step('t3', 'Grep', { pattern: 'reduce\\(', path: 'src' }, 'src/cart/total.ts\nsrc/cart/Summary.tsx');
  msg(main, 'assistant', [T('The total is worked out twice. `Summary.tsx` does not take the coupon off. I will move both to one function.')], at(5));
  step('t4', 'Edit', { file_path: 'src/cart/total.ts', old_string: 'a', new_string: 'b' }, 'The file src/cart/total.ts has been updated.'); step('t5', 'Edit', { file_path: 'src/cart/Summary.tsx', old_string: 'a', new_string: 'b' }, 'The file src/cart/Summary.tsx has been updated.');
  step('t6', 'Bash', { command: 'pnpm vitest run src/orders', description: 'Run the order tests' }, ' FAIL  src/orders/createOrder.test.ts\n  expected 42.50 to be 40.00\n\nTests: 1 failed, 11 passed', true);
  msg(main, 'assistant', [T('One order test still expects the old total. The order code has its own copy too, so I will use the shared function there as well.')], at(5));
  step('t7', 'Edit', { file_path: 'src/orders/createOrder.ts', old_string: 'a', new_string: 'b' }, 'The file has been updated.'); step('t8', 'Edit', { file_path: 'src/cart/CouponField.tsx', old_string: 'a', new_string: 'b' }, 'The file has been updated.');
  msg(main, 'assistant', [T('The coupon field and the error colour are fixed too. Now the full cart and order tests.')], at(5));
  step('t9', 'Bash', { command: 'pnpm vitest run src/cart src/orders', description: 'Run the cart and order tests' }, 'Tests: 48 passed, 48 total');
  msg(main, 'assistant', [T(ANSWER)], at(12));
  msg(main, 'system', [{ type: 'worked', durationMs: 166_000, toolCount: 9 }, { type: 'usage', inputTokens: 58200, outputTokens: 3100, durationMs: 166000, costUsd: null, totalCostUsd: null, totalTokens: 61300, lastInputTokens: 58200, model: 'claude-opus-5-5', profileId: 'personal' }, { type: 'files_changed', diff: true, files: FILES.map(([path, add, del]) => ({ path, add, del })) }], at(1));
  msg(main, 'system', [{ type: 'context', usedTokens: 62000, maxTokens: 200000, percentage: 31 }], at(1));
  sess(2, 0, 'Add retry to the payment webhook sender', 190, { said: 'Webhooks now retry three times.' });
  sess(3, 0, 'Explain the discount rules to the support team', 1500, { said: 'Here is a one page note.', kind: 'gemini' });
  sess(4, 0, 'Rename the primary button on the address form', 4300, { said: 'Done.' });
  sess(5, 1, 'Move invoices to the new number format', 70, { said: 'The new format is in place.' });
  const bad = sess(6, 1, 'Export last month of refunds as a CSV file', 95, { status: 'error', kind: 'codex' });
  db.prepare('UPDATE sessions SET last_error = ? WHERE id = ?').run('The agent stopped before it answered. The CLI exited with code 1.', bad);
  msg(bad, 'user', [T('Export last month of refunds as a CSV file.')], now - 96 * MIN); msg(bad, 'system', [{ type: 'error', message: 'The CLI exited with code 1.' }], now - 95 * MIN);
  sess(7, 1, 'Check the tax rounding on Swiss invoices', 2900, { said: 'Rounding is right.' });
  sess(8, 2, 'Rewrite the getting started page in plain words', 30, { said: 'The page is ready to read.', pinned: true });
  sess(9, 2, 'Find broken links in the reference section', 600, { said: 'Four links were broken.', kind: 'cursor' });
  sess(10, 3, 'Make the offline banner less jumpy', 260, { said: 'The banner holds its place.' });
  sess(11, 3, 'Compare two image cache libraries', 3100, { said: 'Both are fine.', kind: 'grok' });
  db.close();
  mkdirSync(join(DIR, 'data', 'accounts'), { recursive: true });
  writeFileSync(join(DIR, 'data', 'accounts', 'account-meta.json'), JSON.stringify({ personal: { usage: { accountId: 'personal', current: 'five_hour', status: 'allowed', updatedAt: now, windows: [{ id: 'five_hour', percent: NEAR ? 93 : 38, status: 'allowed', resetsAt: now + 2.4 * 3600_000 }, { id: 'seven_day', percent: 22, status: 'allowed', resetsAt: now + 4 * 86_400_000 }] } } }));
}

const act = (code) => M.eval(`(async () => { const a = window.__idxTest.actions; ${code}; return 0; })()`);
const theme = async (t) => { await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] }); await M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}; 0`); await sleep(400); };
const size = async (w, h, dpr) => { await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:${w},height:${h}})`); await M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false }); await sleep(900); };
/** The prototype switches: a space separated list on <html data-proto>, read live. */
const proto = async (list) => { await M.eval(`(() => { const d = document.documentElement.dataset; ${list ? `d.proto = ${JSON.stringify(list)}` : 'delete d.proto'}; window.dispatchEvent(new Event('idx-proto')); return 0; })()`); await sleep(700); };
const open = async (pid, id, top = false) => { await act(`a.closePanel(); await a.openChat(${JSON.stringify(pid)}, ${JSON.stringify(id)})`); await until('chat', () => M.eval(`!!document.querySelector('textarea[aria-label=Message]') && !!document.querySelector('[data-row-id]')`), 15000); await sleep(1300); await M.eval(`(() => { document.activeElement?.blur?.(); const s = document.querySelector('[data-transcript-scroller]'); if (s) s.scrollTop = ${top} ? 0 : s.scrollHeight; return 0; })()`); await sleep(400); };
const MEASURE = `(() => {
  const vis = (e) => { const r = e.getBoundingClientRect(); const c = getComputedStyle(e); if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth || c.visibility === 'hidden') return false; for (let x = e; x; x = x.parentElement) if (Number(getComputedStyle(x).opacity) < 0.05) return false; const h = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.x + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, r.y + r.height / 2))); return !h || e.contains(h) || h.contains(e); };
  const ctl = (root) => root ? [...root.querySelectorAll('button, a[href], [role=radio], [role=tab], textarea, input:not([type=file])')].filter(vis).length : 0;
  const form = document.querySelector('[data-testid=composer]');
  const strip = document.querySelector('[data-composer-strip]');
  const figs = strip ? [...strip.querySelectorAll('[data-figure]')].filter((e) => vis(e) && !e.querySelector('button')).length : 0;
  const rows = [...document.querySelectorAll('[data-chat-row] [data-row-title]')].filter(vis);
  const side = document.querySelector('[data-chat-row]')?.closest('aside, nav, [data-sidebar]') ?? null;
  const sx = side ? side.getBoundingClientRect() : { x: 0, width: 0 };
  const titles = rows.map((e) => { const r = document.createRange(); r.selectNodeContents(e); const b = e.getBoundingClientRect(); return { text: e.textContent, startX: Math.round(b.x - sx.x), room: Math.round(b.width), drawn: Math.round(Math.min(b.width, r.getBoundingClientRect().width)), cut: (() => { const c = getComputedStyle(e); const s = document.createElement('span'); s.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap'; s.style.font = c.font; s.style.letterSpacing = c.letterSpacing; s.textContent = e.textContent; document.body.append(s); const w = s.getBoundingClientRect().width; s.remove(); return w > b.width + 1; })() }; });
  const mean = (k) => titles.length ? Math.round(titles.reduce((n, x) => n + x[k], 0) / titles.length) : null;
  const log = document.querySelector('[data-transcript-log]');
  let after = null;
  if (log) { const kids = [...log.children].filter((e) => e.getBoundingClientRect().height > 2); const last = kids.findLastIndex((e) => e.querySelector('[data-answer]')); if (last >= 0) after = kids.slice(last + 1).filter((e) => !/pointer-events-none/.test(e.className)).length; }
  const turnBlocks = log ? [...log.querySelectorAll(':scope > [data-row-id]')].filter((e) => e.getBoundingClientRect().height > 2).length : null;
  return { controls: ctl(document), composerItems: ctl(form) + figs, sidebarWidth: Math.round(sx.width), rows: rows.length, titleStart: mean('startX'), titleRoom: mean('room'), titleDrawn: mean('drawn'), titlesCut: titles.filter((x) => x.cut).length, blocksAfterReply: after, transcriptRows: turnBlocks };
})()`;
const facts = {};
const shot = async (name) => { const r = await M.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.data, 'base64')); facts[name] = await M.eval(MEASURE); log('shot', name, JSON.stringify(facts[name])); };

try {
  run = await launch(DIR, PORTS, ENV); host = await hostRpc(DIR);
  await until('host', () => host.call('host.ping', {}).then(() => true), 60000);
  const pids = [];
  for (const [folder, name] of PROJECTS) pids.push((await host.call('project.create', { path: makeFolder(folder), name })).id);
  host.close(); host = undefined; await run.close(); run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 30000);
  seed(pids);
  run = await launch(DIR, PORTS, ENV); host = await hostRpc(DIR);
  await until('host again', () => host.call('host.ping', {}).then(() => true), 60000);
  first = await until('window', async () => (await run.main.eval('__idxWindows.list()'))[0], 60000);
  M = await rendererFor(PORTS, first.id);
  await until('app', () => M.eval('!!window.__idxTest'), 60000);
  await skipIntro(M);
  await M.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => undefined);
  await size(1440, 900, 2); await theme('dark');
  for (const p of [...pids]) await openProject(M, p);
  const mk = async (p, text, mode = 'accept-edits') => { const s = await host.call('session.create', { projectId: pids[p], kind: 'claude', profileId: 'personal', model: 'claude-opus-5-5', permissionMode: mode }); await host.call('session.send', { id: s.id, input: { text } }); await sleep(1200); return s.id; };
  const work = await mk(0, 'Speed up the test run. It takes over five minutes.');
  const ask = await mk(1, 'Write and run the migration for the customer index.', 'ask');
  const other = await mk(3, 'Write the release notes for version 2.4');
  await until('ask waiting', async () => (await host.call('session.list', { projectId: pids[1] })).find((x) => x.id === ask)?.status === 'needs_you', 30000);
  await sleep(4500);
  for (const [id, title] of [[work, 'Speed up the test run'], [ask, 'Add an index for customer orders'], [other, 'Write the release notes for version 2.4']]) await act(`await a.renameSession(${JSON.stringify(id)}, ${JSON.stringify(title)})`);
  await act(`a.setNav({ expanded: ${JSON.stringify(pids)} })`);
  await M.eval(`(() => { const p = window.__idxTest.prefs.getState(); return JSON.stringify({ rowLine: p.rowLine }); })()`);
  const CHAT = { done: [pids[0], u(1)], work: [pids[0], work], ask: [pids[1], ask] };
  const ALL = 'details turn sidebar box';
  // [name, switches after, chat]; before is always no switches.
  const SETS = [['details', 'details', 'work'], ['details-finished', 'details', 'done'], ['turn', 'turn', 'done'], ['turn-working', 'turn', 'work'], ['sidebar', 'sidebar', 'done'], ['box', 'box', 'done'], ['all', ALL, 'done'], ['all-working', ALL, 'work'], ['all-approval', ALL, 'ask']];
  const TOP = new Set(['turn', 'details-finished']); // these two are about the whole turn, so they show it from its start
  const SIZES = [[1440, 900, 2], [2560, 1440, 1]];
  for (const [w, h, dpr] of SIZES) {
    await size(w, h, dpr);
    for (const [name, flags, chat] of SETS) {
      if (ONLY && !ONLY.includes(name)) continue;
      await proto(''); await open(...CHAT[chat], TOP.has(name)); await shot(`${name}-before-${w}`);
      await proto(flags); await open(...CHAT[chat], TOP.has(name)); await shot(`${name}-after-${w}`);
    }
    if (!ONLY || ONLY.includes('sidebar')) { await proto('sidebar marks'); await open(...CHAT.done); await shot(`sidebar-marks-after-${w}`); }
  }
  if (!ONLY || ONLY.includes('light')) {
    await size(1440, 900, 2); await theme('light');
    for (const [n, c] of [['all', 'done'], ['all-working', 'work'], ['all-approval', 'ask']]) { await proto(ALL); await open(...CHAT[c]); await shot(`${n}-after-1440-light`); }
  }
  writeFileSync(join(OUT, ONLY ? 'facts-partial.json' : 'facts.json'), JSON.stringify(facts, null, 1));
  if (args.includes('--explore')) { const { default: fn } = await import(join(OUT, 'explore.mjs')); await fn({ M, shot, proto, open, CHAT, size, theme, act, ALL, sleep }); }
} catch (e) { console.error('FAILED', e); process.exitCode = 1; } finally { await close(); }
