#!/usr/bin/env node
// DeepSeek Harness live check (IDX-971): run before a release that touches the dsh driver, its host service or the CLI picker.
//
//   node scripts/live/dsh-check.mjs      (pnpm live:dsh)
//
// Drives scripts/live/fake-dsh.mjs over real stdio, exactly as the host's AcpHarnessDriver would, with NO model, key, network, window or user data
// (the fake answers the bytes captured from dsh 0.2.2-rc.1). Checks: `--version`; the captured `initialize` and `session/new` come back byte for byte;
// wrong shapes are refused (relative cwd, missing mcpServers, unknown method, an image block, a second prompt while one runs); a prompt streams text,
// asks permission for an edit and ends with a usage_update; a missing key fails the way the classifier expects. The Electron window path is covered
// by the unit tests of the driver and host service; it is not run here.
// Exit 0 only when every check passes.
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { results } from './lib.mjs';

const FAKE = fileURLToPath(new URL('./fake-dsh.mjs', import.meta.url));
const FIXTURE = readFileSync(fileURLToPath(new URL('../../packages/adapter-dsh/src/fixtures/dsh-0.2.2-rc.1-handshake.jsonl', import.meta.url)), 'utf8')
  .split('\n').filter((l) => l.startsWith('< ')).map((l) => JSON.parse(l.slice(2)));
const { list, check } = results();

function session(env = {}) {
  const p = spawn(process.execPath, [FAKE, 'acp'], { stdio: ['pipe', 'pipe', 'ignore'], env: { ...process.env, ...env } });
  const waiters = new Map();
  const notes = [];
  let n = 0;
  createInterface({ input: p.stdout }).on('line', (l) => {
    const m = JSON.parse(l);
    if (m.method === 'session/request_permission') { notes.push(m); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { outcome: { outcome: 'selected', optionId: 'allow' } } })}\n`); return; }
    if (m.method) { notes.push(m); return; }
    waiters.get(m.id)?.(m);
  });
  const call = (method, params) => new Promise((r) => { const id = ++n; waiters.set(id, r); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  const notify = (method, params) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  return { call, notify, notes, close: () => p.kill() };
}

check('--version prints the bare version', execFileSync(process.execPath, [FAKE, '--version'], { encoding: 'utf8' }).trim() === '0.2.2-rc.1');
const s = session();
const init = await s.call('initialize', { protocolVersion: 1, clientCapabilities: {} });
check('initialize answers the captured bytes', JSON.stringify(init.result) === JSON.stringify(FIXTURE[0].result));
check('initialize without a protocol version is refused', (await s.call('initialize', {})).error?.code === -32602);
check('session/new with a relative cwd is refused', (await s.call('session/new', { cwd: 'x', mcpServers: [] })).error?.code === -32602);
check('session/new without mcpServers is refused', (await s.call('session/new', { cwd: '/tmp' })).error?.code === -32602);
check('an unknown method is -32601', (await s.call('session/load', {})).error?.code === -32601);
const made = await s.call('session/new', { cwd: '/tmp', mcpServers: [] });
const sid = made.result.sessionId;
check('session/new lists the captured model and effort selects', JSON.stringify(made.result.configOptions) === JSON.stringify(FIXTURE[1].result.configOptions));
check('an unlisted model is refused', (await s.call('session/set_config_option', { sessionId: sid, configId: 'model', value: 'nope' })).error?.code === -32602);
check('an image block is refused', (await s.call('session/prompt', { sessionId: sid, prompt: [{ type: 'image', data: 'x', mimeType: 'image/png' }] })).error?.code === -32602);
const slow = s.call('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: 'slow please' }] });
check('a second prompt while one runs is refused', (await s.call('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: 'again' }] })).error?.code === -32602);
s.notify('session/cancel', { sessionId: sid });
const cancelled = await Promise.race([slow, new Promise((r) => setTimeout(() => r(null), 3000))]);
check('session/cancel ends the running turn', cancelled?.result?.stopReason === 'cancelled');
const edit = await s.call('session/prompt', { sessionId: sid, prompt: [{ type: 'text', text: 'edit it' }] });
check('an edit asks for permission and ends the turn', s.notes.some((m) => m.method === 'session/request_permission') && edit.result?.stopReason === 'end_turn');
check('the turn reports context with usage_update', s.notes.some((m) => m.method === 'session/update' && m.params.update.sessionUpdate === 'usage_update' && m.params.update.size > 0));
s.close();
const nokey = session({ FAKE_DSH_NOKEY: '1' });
const sid2 = (await nokey.call('session/new', { cwd: '/tmp', mcpServers: [] })).result.sessionId;
check('a missing key is a plain error naming the key', /DEEPSEEK_API_KEY/.test((await nokey.call('session/prompt', { sessionId: sid2, prompt: [{ type: 'text', text: 'hi' }] })).error?.message ?? ''));
nokey.close();
process.exit(list.every((r) => r.ok) ? 0 : 1);
