// IDX-1181 (polish P6): shared boot for states-check.mjs and motion-check.mjs (from the IDX-850 capture harness). Scratch IDX Dev from the worktree, fake claude CLI, throwaway data dir, hidden windows, CDP only.
// Never touches /Applications/IDX*.app or its data. Same seed as wave1 (plus a few "done" chats like the Inbox lane).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
export const W = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
export const lib = await import('./lib.mjs');
export const { hostRpc, killLeftovers, launch, listLeftovers, livePorts, log, openProject, rendererFor, settled, sleep, until, untilGone } = lib;
export const u = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const C_ = { short: u(2), long: u(3), err: u(5), wait: u(6), spareA: u(9), spareB: u(10), other: u(11) };
const MIN = 60_000;

export async function boot({ streamMs = 900000, toolMs = 900000, startLive = true, size = [2560, 1440, 2], extraEnv = {}, coldTiming = false } = {}) {
  const now = Date.now();
  const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-1181-states-scratch-')));
  const PORTS = await livePorts(['cdp', 'inspector', 'renderer']);
  const BIN = join(DIR, 'bin'); mkdirSync(BIN, { recursive: true });
  writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${readFileSync(join(W, 'scripts/live/fake-claude-sendnow.mjs'), 'utf8').replace(/^#!.*\n/, '')}`); chmodSync(join(BIN, 'claude'), 0o755);
  const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_TOOL_MS: String(toolMs), FAKE_STREAM_MS: String(streamMs), FAKE_CLI_MB: '20', IDX_EMPTY_CHAT_IDLE_MS: '900000', PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, ...extraEnv };
  const ctx = { DIR, PORTS, now, live: {}, pid: null, pid2: null, run: null, host: null, M: null, first: null, ids: C_ };

  function seed(projectId, projectId2) {
    const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
    const cols = new Set(db.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name));
    const base = ['id', 'project_id', 'profile_id', 'kind', 'title', 'status', 'provider_session_id', 'created_at', 'updated_at', 'last_event_at'];
    for (const extra of ['last_activity_at', 'pinned', 'preview', 'permission_mode', 'archived']) if (cols.has(extra)) base.push(extra);
    const ins = db.prepare(`INSERT INTO sessions (${base.join(', ')}) VALUES (${base.map(() => '?').join(', ')})`);
    const sess = (id, title, status, mode, proj = projectId, ago = 5) => {
      const row = { id, project_id: proj, profile_id: 'personal', kind: 'claude', title, status, provider_session_id: `prov-${id.slice(-4)}`, created_at: now - ago * 60 * MIN, updated_at: now - ago * MIN, last_event_at: now - ago * MIN, last_activity_at: now - ago * MIN, pinned: 0, preview: title, permission_mode: mode, archived: 0 };
      ins.run(...base.map((c) => row[c]));
    };
    sess(C_.short, 'Rename the primary button', 'idle', 'ask', projectId, 20);
    sess(C_.long, 'Review the checkout flow', 'idle', 'accept-edits', projectId, 2);
    sess(C_.err, 'Failed start', 'error', 'ask', projectId, 15);
    sess(C_.wait, 'Needs a go-ahead', 'needs_you', 'ask', projectId, 12);
    sess(C_.spareA, 'Old scratch notes A', 'idle', 'ask', projectId, 90);
    sess(C_.spareB, 'Old scratch notes B', 'idle', 'ask', projectId, 95);
    sess(C_.other, 'Plan the migration', 'idle', 'ask', projectId2, 30);
    sess(u(12), 'A long chat title that keeps going past the end of the sidebar row to see how it is cut', 'idle', 'ask', projectId, 40);
    db.prepare('UPDATE sessions SET last_error = ? WHERE id = ?').run('The agent stopped before it answered. The CLI exited with code 1.', C_.err);
    let m = 0;
    const msg = (sid, role, parts, ts, id) => db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id ?? `m${++m}`, sid, role, JSON.stringify(parts), ts);
    const T = (x) => [{ type: 'text', text: x }];
    msg(C_.short, 'user', T('Rename the primary button to Save.'), now - 20 * MIN);
    msg(C_.short, 'assistant', T('Done. The button now says Save.'), now - 19 * MIN);
    msg(C_.err, 'user', T('Start the check.'), now - 15 * MIN);
    msg(C_.err, 'system', [{ type: 'error', message: 'The agent stopped before it answered. The CLI exited with code 1.' }], now - 14 * MIN);
    msg(C_.wait, 'user', T('Run the tests.'), now - 12 * MIN);
    msg(C_.wait, 'assistant', T('I need a go-ahead before I run pnpm test.'), now - 11 * MIN);
    msg(C_.other, 'user', T('Plan the database migration.'), now - 30 * MIN);
    msg(C_.other, 'assistant', T('Here is a three step plan.'), now - 29 * MIN);
    const md = `## Findings

The checkout flow has three problems. The first is the most urgent. See the [checkout guide](https://example.com/checkout) for background.

1. **Cart total drifts.** The total is recomputed in two places.
2. **Coupon field loses focus** after each keystroke.
3. **Error text** is red on red in dark mode.

| File | Issue | Severity |
| --- | --- | --- |
| \`cart.ts\` | Duplicate total logic | High |
| \`Coupon.tsx\` | Re-mounts on input | Medium |
| \`theme.css\` | Low contrast error | Low |

The fix for the total is small:

\`\`\`ts
export function cartTotal(items: Item[], coupon?: Coupon): number {
  const sum = items.reduce((acc, i) => acc + i.price * i.qty, 0);
  return coupon ? Math.max(0, sum - coupon.amount) : sum;
}
\`\`\`

- Remove the second copy in \`Summary.tsx\`
- Call \`cartTotal\` from both places
- Add a unit test for the zero floor`;
    msg(C_.long, 'user', T('Review the checkout flow and fix what is wrong.'), now - 3 * MIN);
    msg(C_.long, 'assistant', [{ type: 'text', text: 'I will read the cart code first.' }, { type: 'tool_use', id: 'toolu_R1', name: 'Read', input: { file_path: 'src/cart.ts' } }], now - 150_000);
    msg(C_.long, 'tool', [{ type: 'tool_result', id: 'toolu_R1', output: 'export function cartTotal() { /* ... */ }\n', isError: false }], now - 149_000, 'tool:toolu_R1');
    msg(C_.long, 'assistant', [{ type: 'tool_use', id: 'toolu_B1', name: 'Bash', input: { command: 'pnpm test --filter cart', description: 'Run the cart tests' } }], now - 120_000);
    msg(C_.long, 'tool', [{ type: 'tool_result', id: 'toolu_B1', output: ' PASS  src/cart.test.ts\n  cartTotal\n    ok sums line items (3 ms)\n    ok never goes below zero (1 ms)\n\nTests: 2 passed, 2 total', isError: false }], now - 110_000, 'tool:toolu_B1');
    msg(C_.long, 'assistant', [{ type: 'text', text: md }], now - 100_000);
    // done chats for the Inbox Done column (as the Inbox lane seeds them)
    const DONE = [['Add a retry to the webhook sender', 'Webhooks now retry three times with backoff.', [['src/hooks/send.ts', 28, 4]], 22], ['Tidy the sidebar spacing', 'Aligned the rows to an 8 px grid.', [['src/sidebar/Row.tsx', 12, 14]], 75]];
    DONE.forEach(([t, said, files, ago], i) => {
      const id = u(300 + i); const last = now - ago * MIN;
      sess(id, t, 'idle', 'ask', projectId, ago);
      msg(id, 'user', T(t), last - 6 * MIN); msg(id, 'assistant', T(said), last - 1000);
      msg(id, 'system', [{ type: 'worked', durationMs: 5 * MIN, toolCount: 7 }, { type: 'files_changed', diff: true, files: files.map(([path, add, del]) => ({ path, add, del })) }], last);
    });
    db.close();
  }

  ctx.theme = async (t) => {
    await ctx.M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: t }] });
    await ctx.M.eval(`document.documentElement.dataset.theme = ${JSON.stringify(t)}; try { localStorage.setItem('idx-theme', ${JSON.stringify(t)}); } catch {}; 0`);
    await sleep(450);
  };
  ctx.act = (code) => ctx.M.eval(`(async () => { const a = window.__idxTest.actions; ${code} ; return 0 })()`);
  ctx.setSize = async (w, h, dpr = 2) => { await ctx.run.main.eval(`__idxWindows.setBounds(${JSON.stringify(ctx.first.id)}, {x:0,y:0,width:${w},height:${h}})`); await ctx.M.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false }); await sleep(700); };
  ctx.openRow = async (id) => { await ctx.act('a.closeSettings()'); await ctx.act('a.closePanel()'); await ctx.act(`await a.openChat(${JSON.stringify(ctx.pid)}, ${JSON.stringify(id)})`); await sleep(1100); const ok = await ctx.M.eval(`!!document.querySelector('textarea[aria-label=Message]')`); if (!ok) throw new Error('chat not open'); };
  ctx.close = async () => {
    try { await ctx.M?.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 1, mobile: false }); } catch {}
    try { ctx.host?.close(); } catch {}
    try { await ctx.run?.close(); } catch (e) { console.error('close', e?.message); }
    try { await settled(ctx.run); } catch {}
    await untilGone('children', () => listLeftovers(DIR).some((r) => !/crashpad-handler/.test(r.command)), 20000).catch(() => {});
    const left = killLeftovers(DIR); if (left.length) console.error('LEFTOVERS', left.map((r) => r.command.slice(0, 100)));
  };

  // first launch: create projects
  ctx.run = await launch(DIR, PORTS, ENV); ctx.host = await hostRpc(DIR);
  await until('host', () => ctx.host.call('host.ping', {}).then(() => true), 60000);
  const p1 = join(DIR, 'projects', 'checkout-app'); const p2 = join(DIR, 'projects', 'billing-service'); mkdirSync(p1, { recursive: true }); mkdirSync(p2, { recursive: true });
  writeFileSync(join(p1, 'README.md'), '# Checkout app\n\nA short readme.\n'); writeFileSync(join(p1, 'cart.ts'), 'export const total = 1;\n');
  ctx.pid = (await ctx.host.call('project.create', { path: p1, name: 'Checkout app' })).id; ctx.pid2 = (await ctx.host.call('project.create', { path: p2, name: 'Billing service' })).id;
  ctx.host.close(); ctx.host = undefined; await ctx.run.close(); ctx.run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 30000);
  seed(ctx.pid, ctx.pid2);
  const t0 = Date.now(); ctx.timeline = {};
  ctx.run = await launch(DIR, PORTS, ENV); ctx.timeline.launchReturnedMs = Date.now() - t0; ctx.host = await hostRpc(DIR);
  await until('host2', () => ctx.host.call('host.ping', {}).then(() => true), 60000); ctx.timeline.hostPingMs = Date.now() - t0;
  ctx.first = await until('window', async () => (await ctx.run.main.eval('__idxWindows.list()'))[0], 60000); ctx.timeline.windowListedMs = Date.now() - t0;
  ctx.M = await rendererFor(PORTS, ctx.first.id); ctx.timeline.rendererAttachedMs = Date.now() - t0;
  await until('app', () => ctx.M.eval('!!window.__idxTest'), 60000);
  ctx.bootMs = Date.now() - t0; ctx.timeline.appReadyMs = ctx.bootMs; ctx.t0 = t0;
  await sleep(600);
  await ctx.M.eval(`[...document.querySelectorAll('[role=dialog] button')].find((b) => /Skip for now|Not now|Close/.test(b.innerText))?.click(); 0`);
  await ctx.setSize(...size);
  await openProject(ctx.M, ctx.pid); await openProject(ctx.M, ctx.pid2);
  const mk = async (text) => { const s = await ctx.host.call('session.create', { projectId: ctx.pid, kind: 'claude', profileId: 'personal', permissionMode: 'ask' }); await ctx.host.call('session.send', { id: s.id, input: { text } }); return s; };
  ctx.mk = mk;
  if (startLive) {
    const r = await mk('!stream Write the release notes for version 2.4'); ctx.live.run = r.id;
    const a = await mk('!ask Run the test suite'); ctx.live.ask = a.id;
    await until('stream working', async () => (await ctx.host.call('session.list', { projectId: ctx.pid })).find((x) => x.id === r.id)?.status === 'working', 30000);
    await until('ask waiting', async () => { const s = (await ctx.host.call('session.list', { projectId: ctx.pid })).find((x) => x.id === a.id)?.status; return s === 'needs_you' || s === 'waiting'; }, 30000).catch((e) => log('ask status not needs_you', e.message));
  }
  await sleep(1500);
  await openProject(ctx.M, ctx.pid);
  await ctx.act(`a.openProject(${JSON.stringify(ctx.pid)})`); await sleep(800);
  return ctx;
}
