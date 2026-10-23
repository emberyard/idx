#!/usr/bin/env node
// A fake `cursor-agent` (IDX-459). Output formats are copied from the REAL cursor-agent 2026.01.23-916f423:
//   `--version`  -> "2026.01.23-916f423"
//   `status`     -> the spinner lines + " Not logged in" (signed out; the signed-in text is NOT verified, ours is a guess)
//   `acp`        -> `initialize` answers loadSession:false + authMethods[cursor_login] exactly as captured live;
//                   `session/new` signed out answers error -32000 "Authentication required" (data.message has the hint);
//                   signed in, `session/new` answers { sessionId, modes: { currentModeId, availableModes } } where the "modes"
//                   ARE THE MODELS and `session/set_mode` sets the model (read from the 2026.01.23 bundle, cursor-acp-agent.ts);
//                   updates are agent_message_chunk / tool_call / tool_call_update / available_commands_update only;
//                   permission options are allow-once / allow-always / reject-once (session-resources.ts).
//   Signed in, the model ids/names are the REAL ones captured live on 23 Oct 2026 (the router row is id `default` named `auto`;
//   `composer-2.5`, `cursor-grok-4.5-high`, `grok-4.7-low`, billed `gpt-*` / `claude-*` / `gemini-*`), `session/set_mode` answers {} after
//   re-sending available_commands_update, and a new session starts on `default` (Cursor's router, which may pick a billed model).
//   Root flags before `acp` (--mode plan, --resume <id>, --force) are parsed like the real CLI's; --resume reloads that chat's store.
// Control: FAKE_CURSOR_STATE=signed_out|signed_in (default signed_in), FAKE_CURSOR_DEFAULT_MODEL (default `default`, the router),
//          FAKE_CURSOR_NO_INCLUDED=1 (the account lists billed models only), FAKE_CURSOR_NOT_CURSOR=1 (--version prints "grok ..."),
//          FAKE_CURSOR_VERSION=<build id> (IDX-475: an old build for the old-build notice).
//          FAKE_CURSOR_LOG=<file> gets one JSON line per start / set_mode / prompt. FAKE_CURSOR_HOME=<dir> holds chat stores.
// Prompts: "!permission <cmd>" asks to run a shell command; "!edit <abs path>" asks to edit a file; "!hold" waits for session/cancel;
//          "!blocked" ends with the real "Please sign in to continue" reply; "!crash" exits 3; anything else streams a short reply.
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const argv = process.argv.slice(2);
const log = (o) => { if (process.env.FAKE_CURSOR_LOG) appendFileSync(process.env.FAKE_CURSOR_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, ...o }) + '\n'); };
if (argv.includes('--version') || argv.includes('-v')) { process.stdout.write(process.env.FAKE_CURSOR_NOT_CURSOR === '1' ? 'grok 1.0.67 (2fe064390d07) [stable]\n' : (process.env.FAKE_CURSOR_VERSION ?? '2026.01.23-916f423') + '\n'); process.exit(0); }
const signedIn = process.env.FAKE_CURSOR_STATE !== 'signed_out' || !!process.env.CURSOR_API_KEY;
if (argv.includes('status') || argv.includes('whoami')) {
  const spin = ' Starting login process...\n\n\u001b[2K\u001b[1A\u001b[2K\u001b[1A\u001b[2K\u001b[1A\u001b[2K\u001b[GChecking authentication status...\n\u001b[2K\u001b[1A\u001b[2K\u001b[G\n';
  process.stdout.write(signedIn ? `${spin} Logged in as fake@example.com\n\n` : `${spin} Not logged in\n\n`);
  process.exit(0);
}
// IDX-468: TERMINAL MODE: `cursor-agent --resume <chat id> [--mode plan]` is what a chat's Terminal switch runs (the real TUI, here a
// stand-in). It writes to the SAME chat store the ACP side reads, so a later `--resume ... acp` has the turns typed here. The argv is
// logged scrubbed (the chat id becomes <id>, plus a short hash to compare with the id the ACP side used); no key or token is read.
if (!argv.includes('acp') && argv.includes('--resume')) {
  const rid = argv[argv.indexOf('--resume') + 1];
  const sha = (x) => createHash('sha1').update(String(x)).digest('hex').slice(0, 10);
  const HOMEDIR = process.env.FAKE_CURSOR_HOME ?? join(process.env.TMPDIR ?? '/tmp', 'fake-cursor-home');
  mkdirSync(join(HOMEDIR, 'chats'), { recursive: true });
  const file = join(HOMEDIR, 'chats', `${rid}.json`);
  const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { turns: [] });
  log({ event: 'terminal', argv: argv.map((a) => (a === rid ? '<id>' : a)), resumeIdSha: sha(rid), earlierTurns: read().turns.length, force: argv.includes('--force'), cwd: process.cwd().replace(/^.*\/(?=[^/]+$)/, '<cwd>/') });
  process.on('SIGTERM', () => { log({ event: 'terminal_exit', how: 'SIGTERM' }); process.exit(143); });
  process.on('SIGHUP', () => { log({ event: 'terminal_exit', how: 'SIGHUP' }); process.exit(129); });
  process.stdout.write(`FAKE-CURSOR-TUI resumed=yes args=[${argv.map((a) => (a === rid ? '<id>' : a)).join(' ')}]\n> `);
  createInterface({ input: process.stdin }).on('line', (l) => {
    log({ event: 'terminal_typed', text: l });
    if (l.trim() === 'bye') { log({ event: 'terminal_exit', how: 'bye' }); process.exit(0); }
    const st = read(); st.turns.push(`terminal: ${l.slice(0, 30)}`); writeFileSync(file, JSON.stringify(st));
    // ~900 bytes inside the start window: OutputIdle reads 400 bytes after Enter as a turn starting, and 4 s of silence as it ending.
    let n = 0; const t = setInterval(() => { process.stdout.write(`FAKE-CURSOR-TUI answer part ${++n} ${'.'.repeat(50)}\n`); if (n >= 16) { clearInterval(t); process.stdout.write('> '); } }, 60);
  });
  await new Promise(() => undefined);
}
if (!argv.includes('acp')) { process.stderr.write('fake cursor-agent: only --version, status, acp and --resume (terminal) are faked\n'); process.exit(2); }

const flag = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const startMode = flag('--mode') ?? (argv.includes('--plan') ? 'plan' : 'agent');
const resumeId = flag('--resume');
const HOME = process.env.FAKE_CURSOR_HOME ?? join(process.env.TMPDIR ?? '/tmp', 'fake-cursor-home');
mkdirSync(join(HOME, 'chats'), { recursive: true });
const storeOf = (id) => join(HOME, 'chats', `${id}.json`);
const readStore = (id) => (existsSync(storeOf(id)) ? JSON.parse(readFileSync(storeOf(id), 'utf8')) : { turns: [], model: undefined });

const ROUTER = { modelId: 'default', name: 'auto' };
const BILLED = [{ modelId: 'gpt-5.3-codex', name: 'gpt-5.3-codex' }, { modelId: 'gpt-5.2', name: 'gpt-5.2' }, { modelId: 'claude-opus-5-thinking-high', name: 'claude-opus-5-thinking-high' }, { modelId: 'gemini-3.7-flash-high', name: 'gemini-3.7-flash-high' }, { modelId: 'claude-sonnet-5-thinking-high', name: 'claude-sonnet-5-thinking-high' }];
const INCLUDED = [{ modelId: 'composer-2.5', name: 'composer-2.5' }, { modelId: 'cursor-grok-4.5-high', name: 'cursor-grok-4.5-high' }, { modelId: 'cursor-grok-4.5-high-fast', name: 'cursor-grok-4.5-high-fast' }, { modelId: 'grok-4.7-low', name: 'grok-4.7-low' }, { modelId: 'composer-2.5-fast', name: 'composer-2.5-fast' }];
const MODELS = process.env.FAKE_CURSOR_NO_INCLUDED === '1' ? [ROUTER, ...BILLED] : [ROUTER, ...BILLED.slice(0, 2), INCLUDED[0], ...BILLED.slice(2), ...INCLUDED.slice(1)];
const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
const sessions = new Map(); // sessionId -> { chatId, model }
const asked = new Map();
let askId = 9000;
const held = new Map();
const ask = (sessionId, toolCall) => new Promise((resolve) => {
  const id = ++askId;
  asked.set(id, resolve);
  send({ id, method: 'session/request_permission', params: { sessionId, toolCall,
    options: [{ optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'allow-always', name: 'Allow always', kind: 'allow_always' }, { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' }] } });
});
const chunk = (sessionId, text) => send({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
const upd = (sessionId, update) => send({ method: 'session/update', params: { sessionId, update } });
const commands = (sessionId) => upd(sessionId, { sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'copy-request-id', description: 'Copy the last request ID to clipboard' }] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

createInterface({ input: process.stdin }).on('line', async (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id !== undefined && !m.method) { asked.get(m.id)?.(m.result); asked.delete(m.id); return; }
  if (m.method === 'session/cancel') { held.get(m.params?.sessionId)?.('cancelled'); return; }
  if (m.id === undefined || !m.method) return;
  const p = m.params ?? {};
  switch (m.method) {
    case 'initialize':
      send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: false, promptCapabilities: { image: true } },
        authMethods: [{ id: 'cursor_login', name: 'Cursor Login', description: "Authenticate using existing Cursor login credentials. Run 'agent login' first if not logged in." }] } });
      break;
    case 'session/new': {
      if (!signedIn) { send({ id: m.id, error: { code: -32000, message: 'Authentication required', data: { message: "Authentication required. Please run 'agent login' first, then call authenticate() with methodId 'cursor_login'." } } }); break; }
      const sessionId = randomUUID();
      const chatId = resumeId ?? sessionId; // the store id: a new chat is its first session id; --resume names it
      const store = readStore(chatId);
      const model = store.model ?? process.env.FAKE_CURSOR_DEFAULT_MODEL ?? 'default';
      sessions.set(sessionId, { chatId, model });
      log({ event: 'start', argv, mode: startMode, resumeId: resumeId ?? null, chatId, sessionId, earlierTurns: store.turns.length, model, force: argv.includes('--force') });
      send({ id: m.id, result: { sessionId, modes: { currentModeId: model, availableModes: MODELS.map((x) => ({ id: x.modelId, name: x.name })) } } });
      setTimeout(() => commands(sessionId), 0);
      break;
    }
    case 'session/set_mode': { // the real CLI: modeId IS a model id
      const s = sessions.get(p.sessionId);
      if (!s || !MODELS.some((x) => x.modelId === p.modeId)) { send({ id: m.id, error: { code: -32603, message: `Invalid model ID: ${p.modeId}` } }); break; }
      s.model = p.modeId;
      writeFileSync(storeOf(s.chatId), JSON.stringify({ ...readStore(s.chatId), model: s.model }));
      log({ event: 'set_mode', modeId: p.modeId });
      commands(p.sessionId); // the real CLI re-sends the commands update before the result
      send({ id: m.id, result: {} });
      break;
    }
    case 'session/prompt': {
      const s = sessions.get(p.sessionId);
      const text = (p.prompt ?? []).map((b) => b?.text ?? '').join('\n');
      log({ event: 'prompt', text: text.slice(0, 80), model: s?.model, images: (p.prompt ?? []).filter((b) => b?.type === 'image').length });
      if (text.startsWith('!crash')) process.exit(3);
      const store = readStore(s.chatId);
      let stop = 'end_turn';
      if (text.startsWith('!hold')) {
        chunk(p.sessionId, 'Working on it');
        stop = await new Promise((r) => { held.set(p.sessionId, r); });
        held.delete(p.sessionId);
      } else if (text.startsWith('!permission')) {
        const cmd = text.slice('!permission'.length).trim() || 'ls';
        const callId = `call_${Date.now()}`;
        upd(p.sessionId, { sessionUpdate: 'tool_call', toolCallId: callId, title: `\`${cmd}\``, kind: 'execute', status: 'pending', rawInput: { command: cmd } });
        const r = await ask(p.sessionId, { toolCallId: callId, title: `\`${cmd}\``, kind: 'execute', status: 'pending', content: [] });
        const ok = r?.outcome?.outcome === 'selected' && String(r.outcome.optionId).startsWith('allow');
        log({ event: 'permission_answer', outcome: r?.outcome ?? null });
        if (ok) upd(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'ok' } }] });
        else upd(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'failed', content: [{ type: 'content', content: { type: 'text', text: 'rejected' } }] });
        chunk(p.sessionId, ok ? 'Ran it.' : 'Not run.');
      } else if (text.startsWith('!edit')) {
        const path = text.slice('!edit'.length).trim();
        const callId = `call_${Date.now()}`;
        upd(p.sessionId, { sessionUpdate: 'tool_call', toolCallId: callId, title: `Edit \`${path}\``, kind: 'edit', status: 'pending', locations: [{ path }] });
        const diff = { type: 'diff', path, oldText: 'old line\n', newText: 'new line\nsecond line\n' };
        const r = await ask(p.sessionId, { toolCallId: callId, title: `Edit \`${path}\``, kind: 'edit', status: 'pending', content: [diff] });
        const ok = r?.outcome?.outcome === 'selected' && String(r.outcome.optionId).startsWith('allow');
        log({ event: 'permission_answer', outcome: r?.outcome ?? null });
        upd(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: ok ? 'completed' : 'failed', content: ok ? [diff] : [] });
        chunk(p.sessionId, ok ? 'Edited.' : 'Skipped the edit.');
      } else if (text.startsWith('!blocked')) {
        chunk(p.sessionId, '\n\nPlease sign in to continue');
      } else {
        const callId = `call_${Date.now()}`;
        upd(p.sessionId, { sessionUpdate: 'tool_call', toolCallId: callId, title: 'Read `README.md`', kind: 'read', status: 'pending', rawInput: { path: 'README.md' } });
        await sleep(20);
        upd(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: '# readme' } }] });
        for (const part of ['Hello ', 'from ', `fake Cursor (${s.model}`, `${resumeId ? `, resumed after ${store.turns.length} earlier turn(s)` : ''}).`]) { chunk(p.sessionId, part); await sleep(10); }
      }
      store.turns.push(text.slice(0, 40));
      writeFileSync(storeOf(s.chatId), JSON.stringify(store));
      send({ id: m.id, result: { stopReason: stop } });
      break;
    }
    default:
      send({ id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
  }
});
