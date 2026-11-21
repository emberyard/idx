#!/usr/bin/env node
// IDX-1270: `pnpm check:models`. Asks every agent installed on this Mac for its own model list, exactly the way the app does
// (Claude: the Agent SDK's supportedModels() with no turn; ACP agents: initialize + session/new in an empty temp folder, no prompt;
// Codex: app-server model/list), then compares that with the model facts still written down in packages/protocol/src/config.ts
// (MODELS.early, MODEL_MENU.families, PRICE_TABLE, the Antigravity effort fallback). No prompt is sent, so no tokens are spent;
// nothing signs in. It uses this shell's plain setup of each agent (the app's "your setup" account); other accounts are not probed.
//
//   pnpm check:models            print the lists and the findings (exit 0)
//   pnpm check:models --strict   exit 1 when a written-down fact is out of date (a "warn" finding)
//   pnpm check:models --json     print the raw result as JSON instead
//
// How to refresh after a finding: docs/adapters/README.md "Model lists".
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compareModels } from './check-models-lib.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const C = await import(pathToFileURL(join(root, 'packages/protocol/src/config.ts')).href);
const strict = process.argv.includes('--strict');
const asJson = process.argv.includes('--json');
const TIMEOUT = 45_000;

const which = (bin) => { try { return execFileSync('/bin/sh', ['-c', `command -v ${bin}`], { encoding: 'utf8' }).trim() || undefined; } catch { return undefined; } };
const version = (bin) => { try { return /\d+\.\d+\.\d+\S*/.exec(execFileSync(bin, ['--version'], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }))?.[0]; } catch { return undefined; } };

/** One JSON-RPC exchange over stdio: initialize, then session/new (ACP) or model/list (Codex). Never a prompt. */
async function rpc(bin, args, steps) {
  const cwd = mkdtempSync(join(tmpdir(), 'idx-check-models-'));
  const child = spawn(bin, args, { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, GEMINI_CLI_TRUST_WORKSPACE: 'true' } });
  let id = 0; const wait = new Map();
  child.stderr.on('data', () => {});
  createInterface({ input: child.stdout }).on('line', (l) => {
    let m; try { m = JSON.parse(l); } catch { return; }
    if (m.id !== undefined && m.method === undefined && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); }
    else if (m.method !== undefined && m.id !== undefined) child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: null })}\n`);
  });
  const exited = new Promise((_, reject) => child.once('exit', (code) => reject(new Error(`${bin} exited (${code})`))));
  const send = (method, params) => Promise.race([exited, new Promise((res) => { const i = ++id; wait.set(i, res); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: i, method, params })}\n`); })]);
  const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT);
  try { return await steps(send, cwd); } finally { clearTimeout(timer); child.kill('SIGKILL'); rmSync(cwd, { recursive: true, force: true }); }
}

const choices = (o) => (o?.options ?? []).flatMap((x) => (x.options ? x.options : [x])).map((x) => x.value).filter((v) => typeof v === 'string');

async function acp(bin, args, effortId) {
  return rpc(bin, args, async (send, cwd) => {
    await send('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
    const s = await send('session/new', { cwd, mcpServers: [] });
    if (s.error) return { ok: false, reason: s.error.message ?? 'session/new failed' };
    const r = s.result ?? {};
    const block = (r.models?.availableModels ?? []).map((m) => m.modelId);
    const opts = r.configOptions ?? [];
    const select = choices(opts.find((o) => o.category === 'model'));
    const efforts = effortId ? choices(opts.find((o) => o.id === effortId)) : choices(opts.find((o) => o.category === 'thought_level'));
    return { ok: true, models: [...new Set([...block, ...select])], ...(efforts.length ? { efforts } : {}) };
  });
}

async function claude(bin) {
  const req = createRequire(join(root, 'packages/adapter-claude/package.json'));
  const sdk = await import(pathToFileURL(req.resolve('@anthropic-ai/claude-agent-sdk')).href);
  async function* never() { await new Promise(() => {}); }
  const cwd = mkdtempSync(join(tmpdir(), 'idx-check-models-'));
  const q = sdk.query({ prompt: never(), options: { cwd, pathToClaudeCodeExecutable: bin, settingSources: ['user'], persistSession: false, strictMcpConfig: true, mcpServers: {} } });
  (async () => { try { for await (const _ of q) { /* no turn runs */ } } catch { /* closed */ } })();
  try {
    const list = await Promise.race([q.supportedModels(), new Promise((_, rej) => setTimeout(() => rej(new Error('timed out')), TIMEOUT))]);
    const efforts = [...new Set(list.flatMap((m) => m.supportedEffortLevels ?? []))];
    return { ok: true, models: list.map((m) => m.value), resolved: list.map((m) => m.resolvedModel).filter(Boolean), efforts };
  } finally { q.close?.(); rmSync(cwd, { recursive: true, force: true }); }
}

async function codex(bin) {
  return rpc(bin, [...C.CODEX_CLI.appServerArgs], async (send) => {
    await send('initialize', { clientInfo: { name: C.CODEX_CLI.clientName, title: 'IDX check', version: '0' }, capabilities: { experimentalApi: false } });
    const r = await send('model/list', {});
    if (r.error) return { ok: false, reason: r.error.message ?? 'model/list failed' };
    const data = r.result?.data ?? r.result?.models ?? [];
    return { ok: true, models: data.map((m) => m.id ?? m.model).filter(Boolean), efforts: [...new Set(data.flatMap((m) => (m.supportedReasoningEfforts ?? []).map((e) => e.reasoningEffort ?? e)))] };
  });
}

const AGENTS = [
  { agent: 'claude', bin: 'claude', run: claude, verified: `${C.HARNESS_VERIFIED.claudeCode.min} to ${C.HARNESS_VERIFIED.claudeCode.max}` },
  { agent: 'gemini', bin: 'gemini', run: (b) => acp(b, [...C.GEMINI_CLI.acpArgs]), verified: `${C.GEMINI_CLI.verified.min} to ${C.GEMINI_CLI.verified.max}` },
  { agent: 'antigravity', bin: 'agy', run: (b) => acp(b, ['acp'], 'thought_level'), verified: C.HARNESS_VERIFIED.agy },
  { agent: 'cursor', bin: 'cursor-agent', run: (b) => acp(b, [...C.CURSOR_CLI.acpArgs]), verified: C.HARNESS_VERIFIED.cursor },
  { agent: 'grok', bin: 'grok', run: (b) => acp(b, [...C.GROK_CLI.acpArgs]), verified: C.HARNESS_VERIFIED.grok },
  { agent: 'kimi', bin: 'kimi', run: (b) => acp(b, [...C.KIMI_CLI.acpArgs]) },
  { agent: 'opencode', bin: 'opencode', run: (b) => acp(b, [...C.OPENCODE_CLI.acpArgs]) },
  { agent: 'dsh', bin: 'dsh', run: (b) => acp(b, [...C.DSH_CLI.acpArgs]) },
  { agent: 'codex', bin: 'codex', run: codex, verified: `${C.CODEX_CLI.minVersion} or later` },
];

const started = new Date();
const live = Object.fromEntries(await Promise.all(AGENTS.map(async (a) => {
  const path = which(a.bin);
  if (!path) return [a.agent, { ok: false, reason: 'not installed' }];
  const v = version(path);
  try { return [a.agent, { ...(await a.run(path)), version: v, verified: a.verified }]; } catch (e) { return [a.agent, { ok: false, reason: String(e.message ?? e), version: v, verified: a.verified }]; }
})));

const findings = compareModels({
  early: C.MODELS.early ? Object.fromEntries(Object.entries(C.MODELS.early).filter(([k]) => k !== 'tag')) : {},
  families: C.MODEL_MENU.families,
  variantWords: [...C.MODEL_MENU.variantWords],
  priceRows: [...C.PRICE_TABLE.rows],
  priceChecked: C.PRICE_TABLE.checked,
  menuVerifiedOn: C.MODEL_MENU.verifiedOn,
  effortFallback: { antigravity: ['low', 'medium', 'high'] },
  today: started.toISOString().slice(0, 10),
}, live);

// Installed newer than the version the app was last checked against: a prompt to re-run the gate and live checks, never to bump blindly.
const num = (v) => (/(\d+)\.(\d+)\.(\d+)/.exec(v ?? '') ?? []).slice(1).map(Number);
const newer = (a, b) => { const x = num(a), y = num(b); if (x.length < 3 || y.length < 3) return false; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
for (const a of AGENTS) {
  const r = live[a.agent]; const top = String(a.verified ?? '').split(' to ').pop().replace(' or later', '');
  if (r.version && top && !a.verified.endsWith('or later') && newer(r.version, top)) findings.push({ level: 'info', agent: a.agent, what: 'version', detail: `installed ${r.version} is newer than verified ${a.verified}: re-run the gate and its live check before bumping` });
}

if (asJson) { console.log(JSON.stringify({ at: started.toISOString(), live, findings }, null, 1)); process.exit(strict && findings.some((f) => f.level === 'warn') ? 1 : 0); }

console.log(`IDX model lists, asked ${started.toISOString().slice(0, 16)}Z (this shell's plain setup of each agent)\n`);
for (const a of AGENTS) {
  const r = live[a.agent];
  const head = `${a.agent.padEnd(12)} ${String(r.version ?? '-').padEnd(22)} verified ${a.verified ?? '-'}`;
  if (!r.ok) { console.log(`${head}\n  not listed: ${r.reason}`); continue; }
  console.log(`${head}\n  ${r.models.length} models: ${r.models.join(', ')}${r.efforts?.length ? `\n  effort: ${r.efforts.join(', ')}` : ''}`);
}
console.log('\nFindings');
for (const f of findings) console.log(`  ${f.level === 'warn' ? 'WARN' : 'info'}  ${f.agent.padEnd(11)} ${f.what}: ${f.detail}`);
const warns = findings.filter((f) => f.level === 'warn').length;
console.log(warns ? `\n${warns} written-down model fact(s) out of date. Refresh: docs/adapters/README.md "Model lists".` : '\nNo written-down model fact is out of date.');
process.exit(strict && warns ? 1 : 0);
