#!/usr/bin/env node
// Agent token scope check (IDX-1334): live, hidden, scratch. Run after `pnpm build`:
//
//   node scripts/live/agent-token-scope-check.mjs
//
// A hidden scratch IDX Dev (scratch data folder and HOME, CDP and host RPC only) with the REAL Claude driver pointed at the fake CLI
// (scripts/live/fake-claude-sdk.mjs, which never signs in or calls a model). The fake CLI notes the environment and tool-server config
// the app started it with. Then, as that agent would:
//   A  the app's own tool server (idx-mcp), started exactly as the app told the agent to, answers for that chat (tools/list + idx_about).
//   B  the lockfile has the port and no full token; no file in the data folder holds the app's full token.
//   C  a process with the agent's environment that tries every token-looking string in the data folder and its own env cannot reach
//      session.answerPermission: its chat token and the bridge-only token are refused (Forbidden), anything else is not let in.
//   D  quit leaves no process.
// Exit 0 only when every check passes. No token value is ever printed.
import { spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLI_BRIDGE } from '../../packages/protocol/src/config.ts';
import { ROOT, hostRpc, hostTokenOf, killLeftovers, launch, log, rendererFor, results, until, livePorts } from './lib.mjs';

const DIR = realpathSync(mkdtempSync(join(tmpdir(), 'idx-token-scope-scratch-')));
const DATA = join(DIR, 'data');
const PORTS = await livePorts(['cdp', 'inspector']);
const { list, check } = results();

// ---------- the fake agent: the real fake CLI, plus one line noting what it was started with ----------
const BIN = join(DIR, 'bin');
mkdirSync(BIN, { recursive: true });
mkdirSync(join(DIR, 'home'), { recursive: true });
const AGENT_LOG = join(DIR, 'agent-start.jsonl');
writeFileSync(AGENT_LOG, '');
const fake = readFileSync(join(ROOT, 'scripts/live/fake-claude-sdk.mjs'), 'utf8').replace(/^#!.*\n/, '');
const note = `import { appendFileSync as __note } from 'node:fs';\n`
  + `if (!process.argv.includes('--version') && process.argv[2] !== 'auth') __note(process.env.FAKE_AGENT_START_LOG, JSON.stringify({ pid: process.pid, argv: process.argv.slice(2), env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('IDX_'))) }) + '\\n');\n`;
writeFileSync(join(BIN, 'claude'), `#!${process.execPath}\n${note}${fake}`);
chmodSync(join(BIN, 'claude'), 0o755);
const ENV = { IDX_FAKE_DRIVER: '0', IDX_CLAUDE_PATH: join(BIN, 'claude'), FAKE_CLAUDE_LOG: join(DIR, 'fake-claude.jsonl'), FAKE_AGENT_START_LOG: AGENT_LOG, FAKE_CLI_MB: '20' };

/** Speaks MCP over stdio to one server process; resolves with every answer once `need` answers arrived. */
function mcp(command, args, env, messages, need) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    const got = []; let buf = ''; let err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error(`tool server timed out after ${got.length} answers: ${err.slice(-300)}`)); }, 30_000);
    child.stderr.on('data', (b) => { err = (err + b).slice(-2000); });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      for (let nl = buf.indexOf('\n'); nl >= 0; nl = buf.indexOf('\n')) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (line) got.push(JSON.parse(line));
        if (got.length >= need) { clearTimeout(timer); child.kill(); resolve(got); return; }
      }
    });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    for (const m of messages) child.stdin.write(`${JSON.stringify(m)}\n`);
  });
}

/** The attacker: a plain node process with the agent's environment. Prints only booleans and error codes, never a value. */
const ATTACK = `
const { readFileSync, readdirSync, statSync } = require('node:fs');
const { join } = require('node:path');
const data = process.argv[1];
const lock = JSON.parse(readFileSync(join(data, 'host.json'), 'utf8'));
const out = { lockKeys: Object.keys(lock).sort(), tokenIsBridge: lock.token === undefined || lock.token === lock.bridgeToken, tried: 0, opened: [], answers: [] };
const found = new Set();
const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); let s; try { s = statSync(p); } catch { continue; } if (s.isDirectory()) walk(p); else if (s.isFile() && s.size < 64 * 1024 * 1024) { const t = readFileSync(p).toString('latin1'); for (const m of t.match(/[A-Za-z0-9._~-]{16,128}/g) ?? []) if (/[0-9]/.test(m) && /[a-f]/.test(m)) found.add(m); } } };
walk(data);
for (const v of Object.values(process.env)) if (typeof v === 'string' && /^[A-Za-z0-9._~-]{16,128}$/.test(v)) found.add(v);
const chat = process.env.IDX_CHAT_ID;
const kinds = new Map([[process.env.IDX_CHAT_TOKEN, 'chat token'], [lock.bridgeToken, 'bridge token']]);
const tryOne = (token, withChat) => new Promise((resolve) => {
  const ws = new WebSocket('ws://127.0.0.1:' + lock.port + '/?token=' + encodeURIComponent(token) + (withChat ? '&chat=' + encodeURIComponent(chat) : ''));
  const t = setTimeout(() => { try { ws.close(); } catch {} resolve('timeout'); }, 3000);
  ws.onerror = () => { clearTimeout(t); resolve('refused-connection'); };
  ws.onopen = () => { ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'session.answerPermission', params: { id: chat, permissionId: 'p-none', decision: 'allow' } })); };
  ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); if (d.id !== 1) return; clearTimeout(t); ws.close(); resolve(d.error ? 'error ' + d.error.code : 'ok'); };
});
(async () => {
  // IDX-1433: the data folder now holds thousands of token-looking strings (browser caches, logs) and one try at a time took 20 minutes, past the release gate's limit.
  // The same tries, 24 at a time: every string is still tried with and without the chat id.
  const jobs = [];
  for (const token of found) for (const withChat of [false, true]) jobs.push([token, withChat]);
  let next = 0;
  await Promise.all(Array.from({ length: 24 }, async () => {
    while (next < jobs.length) {
      const [token, withChat] = jobs[next++];
      out.tried++;
      const r = await tryOne(token, withChat);
      if (r !== 'refused-connection') out.opened.push({ as: kinds.get(token) ?? 'other string', withChat, answer: r });
    }
  }));
  process.stdout.write(JSON.stringify(out));
})();
`;

let run;
let host;
try {
  run = await launch(DIR, PORTS, ENV);
  host = await hostRpc(DIR);
  await until('host ready', () => host.call('host.ping', {}).then(() => true), 20000);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0]);
  await rendererFor(PORTS, first.id);
  await host.call('labs.set', { id: CLI_BRIDGE.labId, state: 'on' });
  const path = join(DIR, 'projects', 'p');
  mkdirSync(path, { recursive: true });
  const project = await host.call('project.create', { path });
  const chat = await host.call('session.create', { projectId: project.id, kind: 'claude', profileId: 'personal', permissionMode: 'ask' });
  await host.call('session.send', { id: chat.id, input: { text: 'hello' } });
  const start = await until('the fake agent started for this chat', () => {
    const rows = readFileSync(AGENT_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    return rows.find((r) => r.env.IDX_CHAT_ID === chat.id) ?? null;
  }, 30000);
  const agentEnv = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: join(DIR, 'home'), ...start.env };
  check('the agent was started with its chat id and a chat token, and no full token in its env', start.env.IDX_CHAT_ID === chat.id && typeof start.env.IDX_CHAT_TOKEN === 'string'
    && !Object.values(start.env).includes(await hostTokenOf(DIR, null)), Object.keys(start.env).sort());

  // A: the app's own tool server, exactly as the app told the agent to start it.
  const i = start.argv.indexOf('--mcp-config');
  const raw = i >= 0 ? start.argv[i + 1] : null;
  const cfg = raw ? JSON.parse(raw.trim().startsWith('{') ? raw : readFileSync(raw, 'utf8')) : null;
  const spec = cfg?.mcpServers?.[CLI_BRIDGE.serverName];
  check('A: the agent was given the app\'s tool server', !!spec?.command, cfg ? Object.keys(cfg.mcpServers ?? {}) : raw);
  if (spec?.command) {
    const answers = await mcp(spec.command, spec.args ?? [], { ...agentEnv, ...(spec.env ?? {}) }, [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'scope-check', version: '0' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'idx_about', arguments: {} } },
    ], 3);
    const tools = answers.find((m) => m.id === 2)?.result?.tools?.map((t) => t.name) ?? [];
    const about = answers.find((m) => m.id === 3)?.result;
    check('A: the tool server lists the app\'s tools for this chat', tools.includes('idx_about'), tools.slice(0, 8));
    check('A: a tool call through it works for this chat', about && about.isError !== true, JSON.stringify(about ?? null).slice(0, 300));
  }

  // B: nothing on disk holds the full token.
  const full = await hostTokenOf(DIR, null);
  const lock = JSON.parse(readFileSync(join(DATA, 'host.json'), 'utf8'));
  check('B: the lockfile has the port and pid and no full token', typeof lock.port === 'number' && typeof lock.pid === 'number' && lock.token === lock.bridgeToken && lock.token !== full, Object.keys(lock).sort());
  const holders = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); let s; try { s = statSync(p); } catch { continue; } if (s.isDirectory()) walk(p); else if (s.isFile() && s.size < 64 * 1024 * 1024 && readFileSync(p).includes(full)) holders.push(p.slice(DATA.length + 1)); } };
  walk(DATA);
  check('B: no file in the data folder holds the full token (idx.db and logs included)', holders.length === 0, holders);

  // C: the agent's own process tries to approve its own request.
  const attack = await new Promise((resolve, reject) => {
    const c = spawn(process.execPath, ['-e', ATTACK, DATA], { env: agentEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let o = ''; let e = '';
    c.stdout.on('data', (b) => { o += b; }); c.stderr.on('data', (b) => { e += b; });
    c.on('exit', (code) => (code === 0 ? resolve(JSON.parse(o)) : reject(new Error(`attack script failed ${code}: ${e.slice(-300)}`))));
  });
  log(`attack: ${attack.tried} tries; connections opened: ${JSON.stringify(attack.opened)}`);
  check('C: the attacker found no full token in the lockfile (its `token` is the bridge-only token)', attack.tokenIsBridge, attack.lockKeys);
  check('C: every connection the attacker could open was refused session.answerPermission (Forbidden)', attack.opened.length > 0 && attack.opened.every((x) => x.answer === 'error -32003'), attack.opened);
  check('C: the only connections that opened were its own chat token (with its chat id) and the bridge-only token', attack.opened.every((x) => (x.as === 'chat token' && x.withChat) || x.as === 'bridge token'), attack.opened);
} catch (err) {
  check('the check ran to the end', false, String(err?.stack ?? err).slice(0, 800));
} finally {
  host?.close();
  await run?.close().catch(() => undefined);
  const stray = killLeftovers(DIR);
  check('D: quit leaves no process', stray.length === 0, stray.map((r) => r.command.slice(0, 120)));
  for (const r of list) log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `  ${JSON.stringify(r.detail ?? null).slice(0, 400)}`}`);
  const failed = list.filter((r) => !r.ok);
  log(failed.length === 0 ? `ALL ${list.length} CHECKS PASSED` : `${failed.length} of ${list.length} FAILED`);
  process.exit(failed.length === 0 ? 0 : 1);
}
