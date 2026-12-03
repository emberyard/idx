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
//   Root flags before `acp` (--mode plan, --resume <id>, --force, IDX-711 --auto-review from the 2026.10.22 --help) are parsed like the real CLI's; --resume reloads that chat's store.
//   IDX-515: FAKE_CURSOR_SHAPE=new (default `old`) speaks cursor-agent 2026.10.22 as captured on 24 Oct 2026: `session/new` answers
//   modes {agent, plan, ask} + models {currentModelId 'composer-2.5[fast=true]', 46 availableModels with option suffixes} + configOptions
//   (mode and model selects); `session/set_mode` accepts ONLY agent/plan/ask and REJECTS a model id with the real -32603 "Invalid mode ID:
//   <id>. Valid modes: agent, plan, ask"; `agent models` prints "id - Name" lines (the old-style ids). The call that switches the model
//   is NOT proven for Cursor, so FAKE_CURSOR_SWITCH=config (default: session/set_config_option, as Grok Build's capture) | model
//   (session/set_model only; set_config_option answers -32601) | none (both answer -32601: the model cannot be switched).
//   `models` also works on the old shape (the 2026.01.23 ids). FAKE_CURSOR_MODELS_EMPTY=1: `models` prints only the header.
// Control: FAKE_CURSOR_STATE=signed_out|signed_in (default signed_in), FAKE_CURSOR_DEFAULT_MODEL (default `default`, the router),
//          FAKE_CURSOR_NO_INCLUDED=1 (the account lists billed models only), FAKE_CURSOR_NOT_CURSOR=1 (--version prints "grok ..."),
//          FAKE_CURSOR_VERSION=<build id> (IDX-475: an old build for the old-build notice).
//          IDX-713: FAKE_CURSOR_START=hang|garbage|silent|garbage-exit (or FAKE_CURSOR_START_FILE) = a start fault, see below.
//          FAKE_CURSOR_LOG=<file> gets one JSON line per start / set_mode / prompt. FAKE_CURSOR_HOME=<dir> holds chat stores.
// Prompts: "!permission <cmd>" asks to run a shell command; "!edit <abs path>" asks to edit a file; "!hold" waits for session/cancel;
//          "!blocked" ends with the real "Please sign in to continue" reply; "!crash" exits 3; anything else streams a short reply.
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
// idx-fake-lifeline v1 (ticket 1377; canonical text: scripts/live/fake-lifeline.mjs, kept identical by packages/protocol/test/fake-lifeline.test.ts).
// This fake ends itself when its parent goes away or after IDX_FAKE_MAX_LIFE_MS (default 30 min); IDX_KEEPALIVE is the `node -e` source for a child that does the same.
const IDX_KEEPALIVE = "/*idx-fake-keepalive*/const idxP=process.ppid;setInterval(()=>{if(process.ppid!==idxP||(process.ppid===1&&process.platform==='darwin'))process.exit(0)},2000);setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||1800000)";
{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, 2000).unref(); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000).unref(); }

const argv = process.argv.slice(2);
const badPrompt = (pr) => !Array.isArray(pr) || pr.length === 0 || pr.some((b) => !b || typeof b.type !== 'string' || (b.type === 'text' && typeof b.text !== 'string') || (b.type === 'text' && MERGED_SHAPE.test(b.text)));
// IDX-1626: the person's messages are never joined with a bare `---` line (the old Esc shape): the agent refuses it.
var MERGED_SHAPE = /(^|\n)---(\n|$)/;
const blocksOf = (pr) => (pr ?? []).map((b) => (b?.type === 'text' ? { type: 'text', text: String(b.text).slice(0, 4000) } : { type: b?.type }));
const log = (o) => { if (process.env.FAKE_CURSOR_LOG) appendFileSync(process.env.FAKE_CURSOR_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, ...o }) + '\n'); };
if (argv.includes('--version') || argv.includes('-v')) { process.stdout.write(process.env.FAKE_CURSOR_NOT_CURSOR === '1' ? 'grok 1.0.67 (2fe064390d07) [stable]\n' : (process.env.FAKE_CURSOR_VERSION ?? '2026.01.23-916f423') + '\n'); process.exit(0); }
const signedIn = process.env.FAKE_CURSOR_STATE !== 'signed_out' || !!process.env.CURSOR_API_KEY;
if (argv.includes('status') || argv.includes('whoami')) {
  const spin = ' Starting login process...\n\n\u001b[2K\u001b[1A\u001b[2K\u001b[1A\u001b[2K\u001b[1A\u001b[2K\u001b[GChecking authentication status...\n\u001b[2K\u001b[1A\u001b[2K\u001b[G\n';
  process.stdout.write(signedIn ? `${spin} Logged in as fake@example.com\n\n` : `${spin} Not logged in\n\n`);
  process.exit(0);
}
if (argv.includes('models') && !argv.includes('acp')) { // IDX-515: the list command (2026.10.22 text: header, blank line, "id - Name")
  const oldList = [{ id: 'auto', name: 'Auto (default)' }, { id: 'gpt-5.3-codex', name: 'Codex 5.3' }, { id: 'composer-2.5', name: 'Composer 2.5 (current)' }, { id: 'claude-opus-5-thinking-high', name: 'Claude Opus 5 1M Thinking' }, { id: 'cursor-grok-4.5-high', name: 'Grok 4.5' }, { id: 'grok-4.7-low', name: 'Grok 4.7  Low' }, { id: 'gemini-3.7-flash-high', name: 'Gemini 3.7 Flash' }];
  const rows = process.env.FAKE_CURSOR_NO_INCLUDED === '1' ? oldList.filter((r) => !/composer|grok/.test(r.id)) : oldList;
  log({ event: 'models_cmd' });
  process.stdout.write(`Available models\n\n${process.env.FAKE_CURSOR_MODELS_EMPTY === '1' ? '' : rows.map((r) => `${r.id} - ${r.name}`).join('\n') + '\n'}`);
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

// IDX-713 START FAULTS (same modes as fake-grok.mjs, IDX-551): `FAKE_CURSOR_START=<mode>` or `FAKE_CURSOR_START_FILE=<file holding a mode>`, read at each spawn.
//   hang = stays up and says nothing · garbage = prints non-protocol lines, then stays up · silent = exits 0 at once, printing nothing ·
//   garbage-exit = prints non-protocol lines and exits 0 · (anything else / absent = normal).
{
  const f = process.env.FAKE_CURSOR_START_FILE;
  const mode = (f && existsSync(f) ? readFileSync(f, 'utf8').trim() : '') || process.env.FAKE_CURSOR_START || '';
  if (mode) log({ event: 'start_fault', mode });
  if (mode === 'silent') process.exit(0);
  if (mode === 'garbage' || mode === 'garbage-exit') {
    process.stdout.write('Welcome to Cursor Agent v9.9 (fake)\nloading your workspace... ok\nsegmentation fault (core dumped)\n');
    if (mode === 'garbage-exit') process.exit(0);
  }
  if (mode === 'hang' || mode === 'garbage') { process.on('SIGTERM', () => process.exit(143)); setInterval(() => undefined, 1 << 30); await new Promise(() => undefined); } // a live process that never speaks
}

const flag = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const startMode = flag('--mode') ?? (argv.includes('--plan') ? 'plan' : 'agent');
const resumeId = flag('--resume');
const HOME = process.env.FAKE_CURSOR_HOME ?? join(process.env.TMPDIR ?? '/tmp', 'fake-cursor-home');
mkdirSync(join(HOME, 'chats'), { recursive: true });
const storeOf = (id) => join(HOME, 'chats', `${id}.json`);
const readStore = (id) => (existsSync(storeOf(id)) ? JSON.parse(readFileSync(storeOf(id), 'utf8')) : { turns: [], model: undefined });

const NEW_MODELS = [
  ['default[]', 'Auto'],
  ['grok-4.7[context=256k,reasoning_effort=high,fast=true]', 'grok-4.7'],
  ['grok-4.6[effort=high,fast=true]', 'grok-4.6'],
  ['composer-2.5[fast=true]', 'composer-2.5'],
  ['claude-opus-5-5[context=300k,effort=medium,fast=false]', 'claude-opus-5-5'],
  ['claude-opus-5[thinking=true,context=300k,effort=high,fast=false]', 'claude-opus-5'],
  ['claude-opus-4-8[thinking=true,context=300k,effort=high,fast=false]', 'claude-opus-4-8'],
  ['gemini-4-argon[reasoning_effort=medium]', 'gemini-4-argon'],
  ['muse-wonder-1.0[context=300k,reasoning_effort=high]', 'muse-wonder-1.0'],
  ['gpt-5.6-sol[context=272k,reasoning=medium,fast=false]', 'gpt-5.6-sol'],
  ['gpt-5.5[context=272k,reasoning=medium,fast=false]', 'gpt-5.5'],
  ['claude-fable-5-1[thinking=true,context=300k,effort=high]', 'claude-fable-5-1'],
  ['claude-fable-5[thinking=true,context=300k,effort=high]', 'claude-fable-5'],
  ['grok-4.5[effort=high,fast=true]', 'grok-4.5'],
  ['gemini-3.8-flash[reasoning_effort=high]', 'gemini-3.8-flash'],
  ['gemini-3.7-flash[effort=high]', 'gemini-3.7-flash'],
  ['muse-spark-1.3[context=300k,effort=high]', 'muse-spark-1.3'],
  ['gpt-5.6-terra[context=272k,reasoning=medium,fast=false]', 'gpt-5.6-terra'],
  ['claude-sonnet-5-5[context=300k,reasoning_effort=high]', 'claude-sonnet-5-5'],
  ['claude-sonnet-5[thinking=true,context=300k,effort=high]', 'claude-sonnet-5'],
  ['claude-sonnet-4-6[thinking=true,context=200k,effort=medium]', 'claude-sonnet-4-6'],
  ['gpt-5.3-codex[reasoning=medium,fast=false]', 'gpt-5.3-codex'],
  ['claude-opus-4-7[thinking=true,context=300k,effort=xhigh,fast=false]', 'claude-opus-4-7'],
  ['gpt-5.4[context=272k,reasoning=medium,fast=false]', 'gpt-5.4'],
  ['claude-opus-4-6[thinking=true,context=200k,effort=high]', 'claude-opus-4-6'],
  ['claude-opus-4-5[thinking=true]', 'claude-opus-4-5'],
  ['gpt-5.2[reasoning=medium,fast=false]', 'gpt-5.2'],
  ['gpt-5.6-luna[context=272k,reasoning=medium,fast=false]', 'gpt-5.6-luna'],
  ['gemini-3.6-flash[effort=high]', 'gemini-3.6-flash'],
  ['gemini-3.1-pro[]', 'gemini-3.1-pro'],
  ['gpt-5.4-mini[reasoning=medium]', 'gpt-5.4-mini'],
  ['gpt-5.4-nano[reasoning=medium]', 'gpt-5.4-nano'],
  ['claude-haiku-5-5[thinking=true,context=300k,reasoning_effort=high]', 'claude-haiku-5-5'],
  ['claude-haiku-4-5[thinking=true]', 'claude-haiku-4-5'],
  ['claude-sonnet-4-5[thinking=true,context=200k]', 'claude-sonnet-4-5'],
  ['gpt-5.1[reasoning=medium]', 'gpt-5.1'],
  ['gemini-3-flash[]', 'gemini-3-flash'],
  ['gemini-3.5-flash[]', 'gemini-3.5-flash'],
  ['claude-sonnet-4[thinking=false,context=200k]', 'claude-sonnet-4'],
  ['gpt-5-mini[]', 'gpt-5-mini'],
  ['gemini-2.5-flash[]', 'gemini-2.5-flash'],
  ['kimi-k3[reasoning=max]', 'kimi-k3'],
  ['kimi-k2.7-code[]', 'kimi-k2.7-code'],
  ['glm-5.2[reasoning=high]', 'glm-5.2'],
  ['glm-5p3[reasoning=high]', 'glm-5p3'],
  ['glm-5p3-flash[reasoning=high]', 'glm-5p3-flash'],
]; // the 46 rows of the real 2026.10.22 session/new (captured 24 Oct 2026), in order
const NEW = process.env.FAKE_CURSOR_SHAPE === 'new';
const ROUTER = { modelId: 'default', name: 'auto' };
const BILLED = [{ modelId: 'gpt-5.3-codex', name: 'gpt-5.3-codex' }, { modelId: 'gpt-5.2', name: 'gpt-5.2' }, { modelId: 'claude-opus-5-thinking-high', name: 'claude-opus-5-thinking-high' }, { modelId: 'gemini-3.7-flash-high', name: 'gemini-3.7-flash-high' }, { modelId: 'claude-sonnet-5-thinking-high', name: 'claude-sonnet-5-thinking-high' }];
const INCLUDED = [{ modelId: 'composer-2.5', name: 'composer-2.5' }, { modelId: 'cursor-grok-4.5-high', name: 'cursor-grok-4.5-high' }, { modelId: 'cursor-grok-4.5-high-fast', name: 'cursor-grok-4.5-high-fast' }, { modelId: 'grok-4.7-low', name: 'grok-4.7-low' }, { modelId: 'composer-2.5-fast', name: 'composer-2.5-fast' }];
const OLD_MODELS = process.env.FAKE_CURSOR_NO_INCLUDED === '1' ? [ROUTER, ...BILLED] : [ROUTER, ...BILLED.slice(0, 2), INCLUDED[0], ...BILLED.slice(2), ...INCLUDED.slice(1)];
const NEW_ROWS = NEW_MODELS.map(([modelId, name]) => ({ modelId, name })).filter((x) => process.env.FAKE_CURSOR_NO_INCLUDED !== '1' || !/^(composer|grok)/.test(x.name));
const MODELS = NEW ? NEW_ROWS : OLD_MODELS;
const MODES = [{ id: 'agent', name: 'Agent', description: 'Full agent capabilities with tool access' }, { id: 'plan', name: 'Plan', description: 'Read-only mode for planning and designing before implementation' }, { id: 'ask', name: 'Ask', description: 'Q&A mode - no edits or command execution' }];
const configOptions = (s) => [
  { id: 'mode', name: 'Mode', description: 'Controls how the agent executes tasks', category: 'mode', type: 'select', currentValue: s.mode, options: MODES.map((x) => ({ value: x.id, name: x.name, description: x.description })) },
  { id: 'model', name: 'Model', description: 'Controls which model variant is used for responses', category: 'model', type: 'select', currentValue: s.model, options: MODELS.map((x) => ({ value: x.modelId, name: x.name })) },
];
const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
const sessions = new Map(); // sessionId -> { chatId, model }
const asked = new Map();
let askId = 9000;
const held = new Map();
// IDX-949: `!question` makes the fake ask Cursor's multiple-choice question (shape from cursor.com/docs/cli/acp, 5 Nov 2026) and logs the answer.
const askedQuestion = new Map();
const askQuestion = (sessionId) => new Promise((resolve) => {
  const id = ++askId;
  askedQuestion.set(id, resolve);
  send({ id, method: 'cursor/ask_question', params: { sessionId, toolCallId: `call_q${id}`, title: 'Need input', questions: [
    { id: 'q1', prompt: 'Which mode should I use?', options: [{ id: 'fast', label: 'Fast' }, { id: 'safe', label: 'Safe' }] },
    { id: 'q2', prompt: 'Which checks?', allowMultiple: true, options: [{ id: 'lint', label: 'Lint' }, { id: 'test', label: 'Tests' }] }] } });
});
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
  if (m.id !== undefined && !m.method && askedQuestion.has(m.id)) { askedQuestion.get(m.id)(m.result); askedQuestion.delete(m.id); return; }
  if (m.id !== undefined && !m.method) {
    // IDX-660: only an option this request offered (Cursor: never allow-always), or cancelled; anything else is a wrong shape.
    const o = m.result?.outcome; const ok = !!o && (o.outcome === 'cancelled' || (o.outcome === 'selected' && ['allow-once','reject-once'].includes(o.optionId)));
    if (asked.has(m.id) && !ok) { log({ event: 'bad_answer', answer: m.result }); process.stderr.write(`fake: wrong permission answer shape ${JSON.stringify(m.result)}\n`); }
    asked.get(m.id)?.(m.result); asked.delete(m.id); return;
  }
  if (m.method === 'session/cancel') {
    if (process.env.FAKE_CURSOR_IGNORE_CANCEL === '1') { log({ event: 'cancel_ignored' }); return }
    held.get(m.params?.sessionId)?.('cancelled'); return
  }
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
      const model = store.model ?? process.env.FAKE_CURSOR_DEFAULT_MODEL ?? (NEW ? 'composer-2.5[fast=true]' : 'default');
      sessions.set(sessionId, { chatId, model, mode: startMode });
      log({ event: 'start', argv, mode: startMode, resumeId: resumeId ?? null, chatId, sessionId, earlierTurns: store.turns.length, model, force: argv.includes('--force'), autoReview: argv.includes('--auto-review') });
      if (NEW) send({ id: m.id, result: { sessionId, modes: { currentModeId: startMode, availableModes: MODES }, configOptions: configOptions({ mode: startMode, model }), models: { currentModelId: model, availableModels: MODELS } } });
      else send({ id: m.id, result: { sessionId, modes: { currentModeId: model, availableModes: MODELS.map((x) => ({ id: x.modelId, name: x.name })) } } });
      setTimeout(() => commands(sessionId), 0);
      break;
    }
    case 'session/set_mode': {
      const s = sessions.get(p.sessionId);
      if (NEW) { // 2026.10.22: real modes only; a model id is rejected with the captured error
        if (!s || !MODES.some((x) => x.id === p.modeId)) { send({ id: m.id, error: { code: -32603, message: 'Internal error', data: { details: `Invalid mode ID: ${p.modeId}. Valid modes: agent, plan, ask` } } }); log({ event: 'set_mode_rejected', modeId: p.modeId }); break; }
        s.mode = p.modeId;
        log({ event: 'set_mode', modeId: p.modeId });
        send({ id: m.id, result: {} });
        break;
      }
      if (!s || !MODELS.some((x) => x.modelId === p.modeId)) { send({ id: m.id, error: { code: -32603, message: `Invalid model ID: ${p.modeId}` } }); break; } // the real 2026.01.23 CLI: modeId IS a model id
      s.model = p.modeId;
      writeFileSync(storeOf(s.chatId), JSON.stringify({ ...readStore(s.chatId), model: s.model }));
      log({ event: 'set_mode', modeId: p.modeId });
      commands(p.sessionId); // the real CLI re-sends the commands update before the result
      send({ id: m.id, result: {} });
      break;
    }
    case 'session/set_config_option':
    case 'session/set_model': { // 2026.10.22 only; which of the two works is FAKE_CURSOR_SWITCH (NOT proven for the real CLI)
      const way = process.env.FAKE_CURSOR_SWITCH ?? 'config';
      const s = sessions.get(p.sessionId);
      const value = m.method === 'session/set_model' ? p.modelId : p.value;
      const works = NEW && ((m.method === 'session/set_config_option' && way === 'config') || (m.method === 'session/set_model' && way === 'model'));
      if (!works) { send({ id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } }); log({ event: 'switch_unsupported', method: m.method }); break; }
      if (!s || (m.method === 'session/set_config_option' && p.configId !== 'model') || !MODELS.some((x) => x.modelId === value)) { send({ id: m.id, error: { code: -32602, message: 'Invalid params', data: { details: `Invalid model: ${value}` } } }); log({ event: 'switch_invalid', method: m.method, value }); break; }
      s.model = value;
      writeFileSync(storeOf(s.chatId), JSON.stringify({ ...readStore(s.chatId), model: s.model }));
      log({ event: m.method === 'session/set_model' ? 'set_model' : 'set_config_option', value });
      send({ id: m.id, result: m.method === 'session/set_config_option' ? { configOptions: configOptions(s) } : {} });
      break;
    }
    case 'session/prompt': {
      // IDX-547: a malformed prompt is refused, as the real agent does.
      if (badPrompt(p.prompt)) { log({ event: 'prompt_rejected' }); send({ id: m.id, error: { code: -32602, message: 'Invalid params: prompt must be an array of content blocks' } }); break; }
      const s = sessions.get(p.sessionId);
      // IDX-547: IDX puts hidden context (Working rules, shell runs) in blocks AHEAD of the user's text; the commands are in the last text block.
      const textBlocks = (p.prompt ?? []).filter((b) => b?.type === 'text');
      const text = String(textBlocks.at(-1)?.text ?? '');
      log({ event: 'prompt', blocks: blocksOf(p.prompt), text: text.slice(0, 80), model: s?.model, images: (p.prompt ?? []).filter((b) => b?.type === 'image').length });
      if (text.startsWith('!crash')) process.exit(3);
      // IDX-728: `!quota` fails the prompt the way a Cursor account over its usage does (matched by classifyCursorError as plan_blocked).
      if (text.startsWith('!quota')) { log({ event: 'quota' }); send({ id: m.id, error: { code: -32603, message: 'Internal error: You have hit your usage limit. Upgrade your plan to continue.' } }); break; }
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
      } else if (text.startsWith('!titledperm')) {
        // IDX-1411: one shared title over different commands (`!titledperm <title> :: <command>`): the card shows the command, the title is generic.
        const [title, cmd] = text.slice('!titledperm'.length).split('::').map((x) => x.trim());
        const callId = `call_${Date.now()}`;
        upd(p.sessionId, { sessionUpdate: 'tool_call', toolCallId: callId, title, kind: 'execute', status: 'pending', rawInput: { command: cmd } });
        const r = await ask(p.sessionId, { toolCallId: callId, title, kind: 'execute', status: 'pending', content: [], rawInput: { command: cmd } });
        const ok = r?.outcome?.outcome === 'selected' && String(r.outcome.optionId).startsWith('allow');
        log({ event: 'permission_answer', outcome: r?.outcome ?? null, command: cmd });
        upd(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: ok ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: ok ? 'ok' : 'rejected' } }] });
        chunk(p.sessionId, ok ? 'Ran it.' : 'Not run.');
      } else if (text.startsWith('!lateedit')) {
        // The path shows up on tool_call_update, not the first tool_call. IDX must still snapshot before the write.
        const path = text.slice('!lateedit'.length).trim();
        const callId = `call_${Date.now()}`;
        upd(p.sessionId, { sessionUpdate: 'tool_call', toolCallId: callId, title: `Edit \`${path}\``, kind: 'edit', status: 'pending' });
        const diff = { type: 'diff', path, oldText: 'old line\n', newText: 'new line\n' };
        upd(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'in_progress', content: [diff] });
        upd(p.sessionId, { sessionUpdate: 'tool_call_update', toolCallId: callId, status: 'completed', content: [diff] });
        chunk(p.sessionId, 'Edited.');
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
      } else if (text.startsWith('!question')) {
        const r = await askQuestion(p.sessionId);
        log({ event: 'question_answer', outcome: r?.outcome ?? null });
        chunk(p.sessionId, r?.outcome?.outcome === 'answered' ? 'Got your answers.' : 'No answers.');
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
