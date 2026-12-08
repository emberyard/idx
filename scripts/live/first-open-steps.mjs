#!/usr/bin/env node
// IDX-1572: where does the time of a FIRST open of a chat go, at heavy size (60 projects, 3,000 chats, 750k ledger rows)?
// Times every host call the window makes during the open (start, duration, reply size), the host's own event-loop pause,
// and click to first row / settled, for the 500-message chat and the 5,000-message chat, each opened once (first) and again (later).
//   pnpm build && scripts/live/live-lock.sh firstopensteps node --no-warnings scripts/live/first-open-steps.mjs [outDir]
// Hidden scratch IDX Dev, fake CLIs, scratch data and HOME, CDP only. Prints one `FIRSTOPENSTEPS {...}` line, exits 0 (a measurement, not a gate).
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, hostRpc, launch, log, rendererFor, skipIntro, sleep, until, livePorts, openAllProjects } from './lib.mjs';
import { seedHeavy } from './heavy-seed.mjs';

const OUT = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'idx-firstopensteps-'));
mkdirSync(OUT, { recursive: true });
const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-firstopensteps-scratch-')));
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true }); mkdirSync(join(DIR, 'home'), { recursive: true });
for (const [name, src] of [['claude', 'fake-claude-perm.mjs'], ['gemini', 'fake-gemini-acp.mjs']]) {
  writeFileSync(join(BIN, name), `#!${process.execPath}\n${readFileSync(join(ROOT, 'scripts/live', src), 'utf8').replace(/^#!.*\n/, '')}`);
  chmodSync(join(BIN, name), 0o755);
}
writeFileSync(join(DIR, 'fake-claude.jsonl'), '');
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), IDX_GEMINI_PATH: join(BIN, 'gemini'), PATH: `${BIN}:/usr/bin:/bin:/usr/sbin:/sbin`, GEMINI_API_KEY: 'fake-key-never-sent', FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), FAKE_CLI_MB: '20' };
const PORTS = await livePorts(['cdp', 'inspector']);
const WORDS = ['billing', 'auth', 'search', 'mobile', 'docs', 'infra', 'onboarding', 'payments', 'reports', 'sync', 'admin', 'api'];
const titles = (i) => `${WORDS[i % WORDS.length]} task ${i}`;
const result = { at: new Date().toISOString(), opens: [] };

// In the page: log every host call (method, start, duration, reply bytes) from the moment of the click.
const HOOK = `(() => {
  const h = window.__idxTest.host(); if (!h) return false; if (h.__wrapped) return true;
  const orig = h.call.bind(h); window.__calls = [];
  h.call = (m, p) => { const s = performance.now(); return orig(m, p).then((r) => { let b = 0; try { b = JSON.stringify(r)?.length ?? 0; } catch {} window.__calls.push({ m, p: JSON.stringify(p ?? null).slice(0, 80), start: s, ms: performance.now() - s, bytes: b }); return r; }, (e) => { window.__calls.push({ m, start: s, ms: performance.now() - s, bytes: -1 }); throw e; }); };
  h.__wrapped = true; return true; })()`;

const PROFILE = process.env.FIRSTOPEN_PROFILE === '1';
/** Self time per function (ms) from a CPU profile, top 14, "name file:line". */
function timeline(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n])); let t = 0; const b = [];
  profile.samples.forEach((id, i) => { const dt = (profile.timeDeltas[i] ?? 0) / 1000; t += dt; const f = byId.get(id).callFrame; const k = f.functionName === '(idle)' ? 'idle' : f.functionName === '(program)' ? 'prog' : f.functionName === '(garbage collector)' ? 'gc' : 'js'; const i50 = Math.floor(t / 50); b[i50] ??= { idle: 0, prog: 0, gc: 0, js: 0 }; b[i50][k] += dt; });
  return b.map((x, i) => `${i * 50}: js ${Math.round(x?.js ?? 0)} prog ${Math.round(x?.prog ?? 0)} gc ${Math.round(x?.gc ?? 0)} idle ${Math.round(x?.idle ?? 0)}`).slice(0, 20);
}
function selfTop(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n])); const self = new Map();
  profile.samples.forEach((id, i) => { const dt = (profile.timeDeltas[i] ?? 0) / 1000; self.set(id, (self.get(id) ?? 0) + dt); });
  const agg = new Map();
  for (const [id, ms] of self) { const f = byId.get(id).callFrame; const k = `${f.functionName || '(anon)'} ${String(f.url).split('/').slice(-2).join('/')}:${f.lineNumber}`; agg.set(k, (agg.get(k) ?? 0) + ms); }
  return [...agg].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([k, ms]) => `${Math.round(ms)} ms ${k}`);
}
let run; let host; let M;
try {
  run = await launch(DIR, PORTS, ENV);
  await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], 60000);
  host = await hostRpc(DIR);
  const projects = [];
  for (let i = 0; i < 60; i++) {
    const path = join(DIR, 'projects', `${WORDS[i % WORDS.length]}-${i}`); mkdirSync(path, { recursive: true }); writeFileSync(join(path, 'README.md'), `# ${i}\n`);
    const p = await host.call('project.create', { path }); projects.push({ id: p.id, path, name: `${WORDS[i % WORDS.length]}-${i}` });
  }
  host.close(); host = undefined; await run.close(); run = undefined;
  await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const seeded = seedHeavy(db, { projects, dir: DIR, now: Date.now(), titles });
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close();
  result.seed = { big: seeded.msgCount.get(seeded.bigId), huge: seeded.msgCount.get(seeded.hugeId) };

  for (let round = 0; round < (Number(process.env.FIRSTOPEN_ROUNDS) || 3); round++) { // three separate app starts: each gives a true first open
    run = await launch(DIR, PORTS, ENV);
    const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], 60000);
    M = await rendererFor(PORTS, first.id);
    await until('home', () => M.eval(`!!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page]') && !document.querySelector('[aria-busy=true]')`), 90000, 50).catch(() => undefined);
    await skipIntro(M).catch(() => undefined);
    await until('ready', () => M.eval(`!!window.__idxTest`), 30000);
    await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:2560,height:1440})`); await sleep(900);
    await openAllProjects(M).catch(() => undefined);
    host = await hostRpc(DIR);
    for (let i = 0; i < 40; i++) { const st = await host.call('search.status', {}).catch(() => null); if (!st || st.state !== 'building') break; await sleep(500); } // the start-up passes (search index) settle, so a step is not measured against them
    await sleep(500);
    const ids = round === 0 ? [seeded.bigId, seeded.hugeId] : round === 1 ? [seeded.hugeId, seeded.bigId] : [seeded.bigId, seeded.hugeId];
    await M.eval(HOOK);
    for (const [k, id] of ids.entries()) {
      const pid = (await host.call('session.list', {})).find((s) => s.id === id)?.projectId;
      await M.eval(`window.__idxTest.actions.openHome()`); await until('home', () => M.eval(`!!document.querySelector('[data-home-page], [data-projects-page], [data-new-chat-page]')`), 10000, 50); await sleep(500);
      const timeCall = async (m, p) => { const a = performance.now(); await host.call(m, p); return Math.round(performance.now() - a); };
      const hostOnly = { projectOpen: await timeCall('project.open', { id: pid }), projectOpen2: await timeCall('project.open', { id: pid }), frecency: await timeCall('frecency.record', { kind: 'project', key: pid }), ping: await timeCall('host.ping', {}) };
      // host alone: what the main call costs with no window around it
      const t0 = performance.now(); const r = await host.call('session.messages', { id, limit: 80 }); const hostMs = performance.now() - t0;
      const pingRest = await M.eval(`(async () => { const h = window.__idxTest.host(); const o = []; for (let i = 0; i < 5; i++) { const a = performance.now(); await h.call('host.ping', {}); o.push(Math.round(performance.now() - a)); } return o; })()`);
      if (PROFILE) { await M.send('Profiler.enable'); await M.send('Profiler.setSamplingInterval', { interval: 200 }); await M.send('Profiler.start'); }
      const hp = []; let hpOn = true; const hpT0 = { v: 0 };
      const hostLoop = (async () => { while (hpOn) { const a = performance.now(); await host.call('host.ping', {}); hp.push([Math.round(a - hpT0.v), Math.round(performance.now() - a)]); await sleep(10); } })();
      hpT0.v = performance.now();
      const rep = await M.eval(`(async () => {
        window.__calls.length = 0; const t0 = performance.now(); let firstRow = null; let composerAt = null; let last = t0;
        const mo = new MutationObserver(() => { last = performance.now(); if (composerAt === null && document.querySelector('form[aria-label=Composer]')) composerAt = performance.now() - t0; const l = document.querySelector('[role=log]'); if (firstRow === null && l && l.children.length > 0 && l.innerText.trim().length > 0) firstRow = performance.now() - t0; });
        mo.observe(document.body, { subtree: true, childList: true, characterData: true });
        let longest = 0; const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) longest = Math.max(longest, e.duration); }); try { po.observe({ type: 'longtask' }); } catch {}
        let pings = []; const pi = setInterval(() => { const a = performance.now(); window.__idxTest.host().call('host.ping', {}).then(() => pings.push([Math.round(a - t0), Math.round(performance.now() - a)])); }, 20); let storeAt = null; let activeAt = null; const unsub = window.__idxTest.subscribe((st) => { if (storeAt === null && (st.messages[${JSON.stringify(id)}]?.length ?? 0) > 0) storeAt = performance.now() - t0; if (activeAt === null && Object.values(st.activeSessionByProject).includes(${JSON.stringify(id)})) activeAt = performance.now() - t0; });
        void window.__idxTest.actions.openChat(${JSON.stringify(pid)}, ${JSON.stringify(id)});
        await new Promise((res) => { const iv = setInterval(() => { if (firstRow !== null && composerAt !== null && performance.now() - last > 400) { clearInterval(iv); res(); } }, 40); setTimeout(() => { clearInterval(iv); res(); }, 30000); });
        unsub(); clearInterval(pi); mo.disconnect(); po.disconnect();
        return { pings: pings.slice(0, 16), storeMsgsMs: storeAt, activeMs: activeAt, firstRowMs: firstRow, composerMs: composerAt, settledMs: last - t0, longestTaskMs: longest, calls: window.__calls.map((c) => ({ m: c.m, p: c.p, atMs: Math.round(c.start - t0), ms: Math.round(c.ms), kb: Math.round(c.bytes / 1024) })).sort((a, b) => a.atMs - b.atMs) };
      })()`);
      hpOn = false; await hostLoop;
      let hot;
      if (PROFILE) { const { profile } = await M.send('Profiler.stop'); hot = [...timeline(profile), ...selfTop(profile)]; writeFileSync(join(OUT, `profile-${round}-${k}.cpuprofile`), JSON.stringify(profile)); }
      const row = { hostPings: hp.filter((x) => x[1] > 15).slice(0, 12), pingRest, hostOnly, ...(hot ? { hot } : {}), round, order: k === 0 ? 'first open since start' : 'second chat', id: id === seeded.bigId ? 'c500' : 'c5000', hostSessionMessagesMs: Math.round(hostMs), replyKb: Math.round(JSON.stringify(r).length / 1024), ...rep, firstRowMs: Math.round(rep.firstRowMs), composerMs: Math.round(rep.composerMs), storeMsgsMs: Math.round(rep.storeMsgsMs), activeMs: Math.round(rep.activeMs), settledMs: Math.round(rep.settledMs), longestTaskMs: Math.round(rep.longestTaskMs) };
      result.opens.push(row); log(JSON.stringify(row));
    }
    host.close(); host = undefined; await run.close(); run = undefined;
    await until('port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, 15000);
  }
  writeFileSync(join(OUT, 'first-open-steps.json'), JSON.stringify(result, null, 2));
  console.log('FIRSTOPENSTEPS ' + JSON.stringify(result));
} catch (err) {
  console.error('FAILED', err); process.exitCode = 1;
  writeFileSync(join(OUT, 'first-open-steps.json'), JSON.stringify(result, null, 2));
} finally { if (host) host.close(); if (run) await run.close().catch(() => {}); }
