#!/usr/bin/env node
// IDX-701 B1: a test client for a headless host. No IDX packages: Node's own WebSocket + JSON-RPC 2.0 frames, so it runs
// anywhere Node 22+ runs (inside the Docker container, on the CI runner).
//   node scripts/headless/smoke-client.mjs <dataDir> first <projectDir> <stateFile>
//     → host.info, secrets status, a project on <projectDir>, a chat, one turn, a sealed key; ids saved to <stateFile>
//   node scripts/headless/smoke-client.mjs <dataDir> second <projectDir> <stateFile>
//     → after a restart: same host id, the project + chat + messages + sealed key are still there, and a second turn runs
// Prints one JSON line per check; exits 1 on the first failure. Never prints the token.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const [dataDir, phase, projectDir, stateFile] = process.argv.slice(2);
if (!dataDir || !['first', 'second'].includes(phase) || !projectDir || !stateFile) {
  console.error('usage: smoke-client.mjs <dataDir> first|second <projectDir> <stateFile>');
  process.exit(2);
}
const TURN_MS = Number(process.env.IDX_SMOKE_TURN_MS ?? 60_000);
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const fail = (check, detail) => { out({ check, ok: false, detail }); process.exit(1); };
const pass = (check, detail) => out({ check, ok: true, ...(detail === undefined ? {} : { detail }) });

const lock = JSON.parse(readFileSync(join(dataDir, 'host.json'), 'utf8'));
// IDX-1334: a headless host's own token is in ~/.config/idx-host/<data folder>.token, never in host.json (an older host kept it there).
const tokenName = `${dataDir.replace(/\/+$/, '').replace(/[^A-Za-z0-9._-]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)}.token`;
let hostToken = lock.token !== lock.bridgeToken ? lock.token : undefined;
try { hostToken = JSON.parse(readFileSync(join(homedir(), '.config', 'idx-host', tokenName), 'utf8')).token; } catch { /* an older host: host.json */ }
const address = lock.address ?? '127.0.0.1';
const url = `ws://${address.includes(':') ? `[${address}]` : address}:${lock.port}/?token=${encodeURIComponent(hostToken)}`;

// A wrong token must be refused before anything else.
await new Promise((resolve) => {
  const bad = new WebSocket(url.replace(/token=[^&]+/, 'token=wrong-token-000000000000'));
  bad.onopen = () => fail('wrong token refused', 'a socket with a wrong token was accepted');
  bad.onerror = () => { pass('wrong token refused'); resolve(); };
});

const ws = new WebSocket(url);
let nextId = 1;
const pending = new Map();
ws.onmessage = (m) => {
  const f = JSON.parse(String(m.data));
  if (f.id !== undefined && pending.has(f.id)) {
    const p = pending.get(f.id);
    pending.delete(f.id);
    if (f.error) p.reject(new Error(`${f.error.code}: ${f.error.message}`)); else p.resolve(f.result);
  }
};
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('could not connect')); }).catch((e) => fail('connect', e.message));
pass('connect', { address, port: lock.port });
const call = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
});
const tryCall = async (check, method, params) => { try { return await call(method, params); } catch (e) { return fail(check, `${method}: ${e.message}`); } };

/** Waits until the chat has `n` assistant replies (a turn also adds a system usage row after the reply). */
async function turnDone(sessionId, n) {
  const until = Date.now() + TURN_MS;
  for (;;) {
    const { messages } = await call('session.messages', { id: sessionId });
    if (messages.filter((m) => m.role === 'assistant').length >= n) return messages;
    if (Date.now() > until) return fail('turn', { error: `no reply after ${TURN_MS / 1000} s`, messages: messages.map((m) => ({ role: m.role, parts: (m.parts ?? []).map((p) => p.type) })) });
    await new Promise((r) => setTimeout(r, 250));
  }
}

const info = await tryCall('host.info', 'host.info');
pass('host.info', info);
if (!info.headless) fail('host.info', 'host is not headless');
const secrets = await tryCall('secrets', 'secrets.status');
if (secrets.state === 'locked' || secrets.state === 'unavailable') fail('secrets unlocked', secrets);
pass('secrets unlocked', { state: secrets.state, sealed: secrets.sealed });

if (phase === 'first') {
  mkdirSync(projectDir, { recursive: true });
  writeFileSync(join(projectDir, 'README.md'), '# Headless demo\n');
  const project = await tryCall('project', 'project.create', { path: projectDir, name: 'Headless demo' });
  pass('project created', { id: project.id, path: project.path });
  const session = await tryCall('chat', 'session.create', { projectId: project.id, kind: 'claude' });
  pass('chat created', { id: session.id });
  await tryCall('turn', 'session.send', { id: session.id, input: { text: 'hello from a headless Linux host' } });
  const messages = await turnDone(session.id, 1);
  pass('turn 1 answered', { roles: messages.map((m) => m.role) });
  await tryCall('seal', 'profile.setEnv', { id: 'gemini', name: 'GEMINI_API_KEY', value: 'sk-headless-smoke-0001' });
  pass('key saved (sealed)');
  writeFileSync(stateFile, JSON.stringify({ hostId: info.hostId, projectId: project.id, sessionId: session.id, messages: messages.length }));
} else {
  const state = JSON.parse(readFileSync(stateFile, 'utf8'));
  if (info.hostId !== state.hostId) fail('same host id', { before: state.hostId, after: info.hostId });
  pass('same host id', info.hostId);
  const projects = await tryCall('projects', 'project.list', {});
  if (!projects.some((p) => p.id === state.projectId)) fail('project persisted', projects.map((p) => p.id));
  pass('project persisted');
  const { messages } = await tryCall('messages', 'session.messages', { id: state.sessionId });
  if (messages.length < state.messages) fail('chat persisted', { before: state.messages, after: messages.length });
  pass('chat persisted', { messages: messages.length });
  if (!secrets.sealed) fail('key persisted', secrets);
  const profile = (await tryCall('profiles', 'profile.list', {})).find((p) => p.id === 'gemini');
  if (!profile?.env?.GEMINI_API_KEY || profile.env.GEMINI_API_KEY.includes('sk-headless')) fail('key persisted', profile?.env);
  pass('key persisted (masked)', profile.env.GEMINI_API_KEY);
  await tryCall('turn', 'session.send', { id: state.sessionId, input: { text: 'still there after the restart?' } });
  const after = await turnDone(state.sessionId, 2);
  pass('turn 2 answered after restart', { roles: after.map((m) => m.role) });
}
ws.close();
out({ check: 'done', ok: true, phase });
process.exit(0);
