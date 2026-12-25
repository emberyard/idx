// A fake `claude` for live checks (IDX-117): behaves enough like the real TUI for IDX's terminal paths, never signs in,
// never calls a model. Raw-mode input, colours and Unicode in its banner, `--resume <id>` (fails like the real CLI when
// there is no conversation) and `--session-id <id>`, a transcript in $HOME/.claude/projects (the format the Agent SDK
// reads), and IDX's hooks from `--settings` (HTTP, headers from env) for SessionStart, prompts, permission dialogs and Stop.
// Every start is appended to $FAKE_CLAUDE_LOG (one JSON line: args, cwd, ids, time) so a harness can check resumes.
//
// Typed commands (Enter): `ask` = a permission dialog (answer y/n); `spam` = 200 bells + 50 idle-prompt notifications
// (must never alert); `/clear` = a new conversation id; `exit` = quit; anything else = a prompt with a one-line reply.
import { randomUUID } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
if (argv.includes('--version')) { process.stdout.write('2.1.295 (Claude Code)\n'); process.exit(0); }
if (argv[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'fake@example.invalid' }) + '\n'); process.exit(0); }

const cwd = process.cwd();
const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude');
const projDir = join(configDir, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
const transcript = (id) => join(projDir, `${id}.jsonl`);
const resume = flag('--resume');
let sessionId = resume ?? flag('--session-id') ?? randomUUID();
const log = (o) => { if (process.env.FAKE_CLAUDE_LOG) appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ t: Date.now(), pid: process.pid, terminalId: process.env.IDX_TERMINAL_ID ?? null, ...o }) + '\n'); };
log({ event: 'start', args: argv, cwd, sessionId, configDir, mode: resume ? 'resume' : 'new', hooks: !!flag('--settings') });

// IDX-375: the real CLI's refusals. FAKE_CLAUDE_REFUSE_FILE: while that file exists the CLI refuses the chat ('inuse' or
// 'noconv' inside it). FAKE_CLAUDE_REAL_STORE=1: `--session-id` over an existing transcript is "already in use"; a fresh start
// writes start-up lines at once (mode, hook, system, last-prompt: no conversation); `--resume` needs a user or assistant record.
const refusal = process.env.FAKE_CLAUDE_REFUSE_FILE && existsSync(process.env.FAKE_CLAUDE_REFUSE_FILE) ? readFileSync(process.env.FAKE_CLAUDE_REFUSE_FILE, 'utf8').trim() : '';
const inUse = (id) => { process.stdout.write(`Error: Session ID ${id} is already in use.\n`); log({ event: 'refused', why: 'in-use', sessionId: id }); process.exit(1); };
const noConv = (id) => { process.stdout.write(`No conversation found with session ID: ${id}\n`); log({ event: 'refused', why: 'no-conversation', sessionId: id }); process.exit(1); };
if (refusal) (refusal === 'noconv' ? noConv : inUse)(resume ?? sessionId);
if (process.env.FAKE_CLAUDE_REAL_STORE === '1') {
  const hasConversation = (id) => { try { return readFileSync(transcript(id), 'utf8').split('\n').some((l) => /"type":"(user|assistant)"/.test(l)); } catch { return false; } };
  if (resume && !hasConversation(resume)) noConv(resume);
  if (!resume && flag('--session-id')) {
    if (existsSync(transcript(sessionId))) inUse(sessionId);
    mkdirSync(projDir, { recursive: true });
    writeFileSync(transcript(sessionId), ['{"type":"mode","mode":"normal"}', '{"type":"attachment","attachment":{"type":"hook_success"}}', '{"type":"system","subtype":"init"}', '{"type":"last-prompt","lastPrompt":""}'].join('\n') + '\n');
  }
}

if (resume && !existsSync(transcript(resume))) {
  process.stdout.write(`No conversation found with session ID: ${resume}\n`);
  log({ event: 'resume-failed', sessionId: resume });
  process.exit(1);
}

// The CLI's own note about the conversation a running process has open (`<config>/sessions/<pid>.json`).
const openNote = join(configDir, 'sessions', `${process.pid}.json`);
const procStart = (pid) => execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { env: { LC_ALL: 'C', TZ: 'UTC' } }).toString().trim();
const note = (pid, id, entrypoint) => { mkdirSync(join(configDir, 'sessions'), { recursive: true }); writeFileSync(join(configDir, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: id, cwd, kind: 'interactive', entrypoint, procStart: procStart(pid) })); };
const noteOpen = () => note(process.pid, sessionId, 'cli');
noteOpen();
process.on('exit', () => rmSync(openNote, { force: true }));

// Ticket 1977: a file at $HOME/no-claude-hooks = a CLI whose hooks never arrive.
let hook = null;
let startHook = null;
try {
  const s = JSON.parse(readFileSync(flag('--settings'), 'utf8'));
  const h = s.hooks?.UserPromptSubmit?.[0]?.hooks?.[0];
  if (h?.type === 'http' && !existsSync(join(homedir(), 'no-claude-hooks'))) { hook = h; startHook = s.hooks?.SessionStart?.[0]?.hooks?.[0] ?? null; }
} catch { /* no settings: no hooks, like a hand-typed claude */ }
const expand = (v) => v.replace(/\$\{?([A-Z_][A-Z0-9_]*)\}?/g, (_, k) => (hook.allowedEnvVars ?? []).includes(k) ? process.env[k] ?? '' : '');
const post = (hook_event_name, extra = {}) => {
  if (!hook) return Promise.resolve();
  // Like the real CLI, SessionStart runs a command hook only (an HTTP one is skipped).
  if (hook_event_name === 'SessionStart') {
    if (startHook?.type === 'command') spawnSync('/bin/sh', ['-c', startHook.command], { input: JSON.stringify({ session_id: sessionId, cwd, hook_event_name, ...extra }), timeout: 5000 });
    return Promise.resolve();
  }
  const headers = { 'content-type': 'application/json', ...Object.fromEntries(Object.entries(hook.headers ?? {}).map(([k, v]) => [k, expand(v)])) };
  return fetch(hook.url, { method: 'POST', headers, body: JSON.stringify({ session_id: sessionId, cwd, hook_event_name, ...extra }), signal: AbortSignal.timeout((hook.timeout ?? 2) * 1000) })
    .then(() => log({ event: 'hook', name: hook_event_name, ...extra }), () => log({ event: 'hook-failed', name: hook_event_name }));
};

let parent = null;
const writeTurn = (prompt, reply) => {
  mkdirSync(projDir, { recursive: true });
  const ts = new Date().toISOString();
  const base = { sessionId, cwd, timestamp: ts, isSidechain: false, userType: 'external', version: '2.1.295', entrypoint: 'cli' };
  const u = { ...base, type: 'user', uuid: randomUUID(), parentUuid: parent, message: { role: 'user', content: prompt } };
  const a = { ...base, type: 'assistant', uuid: randomUUID(), parentUuid: u.uuid, message: { id: randomUUID(), type: 'message', role: 'assistant', model: 'fake', content: [{ type: 'text', text: reply }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } };
  parent = a.uuid;
  appendFileSync(transcript(sessionId), JSON.stringify(u) + '\n' + JSON.stringify(a) + '\n');
};

const out = (s) => process.stdout.write(s);
const banner = () => {
  const { columns = 80, rows = 24 } = process.stdout;
  out('\x1b[38;5;208m╭─── ✻ Fake Claude Code ───────────────╮\x1b[0m\r\n');
  out(`\x1b[38;5;208m│\x1b[0m session \x1b[1m${sessionId}\x1b[0m (${resume ? 'resumed' : 'new'})\r\n`);
  out(`\x1b[38;5;208m│\x1b[0m cwd ${cwd}\r\n`);
  out(`\x1b[38;5;208m│\x1b[0m size ${columns}x${rows} · 🚀 日本語 ✓ ─ │ ┼\r\n`);
  out('\x1b[38;5;208m╰──────────────────────────────────────╯\x1b[0m\r\n');
};
const prompt = () => out('\r\n\x1b[2m>\x1b[0m ');

banner();
void post('SessionStart', { source: resume ? 'resume' : 'startup' });
prompt();
process.stdout.on('resize', () => log({ event: 'resize', cols: process.stdout.columns, rows: process.stdout.rows }));

if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.setEncoding('utf8');
let line = '';
let asking = false;
let pasting = false;
let pasted = 0;
const handle = async (text) => {
  const t = text.trim();
  if (asking) {
    asking = false;
    if (t === 'y') { await post('PostToolUse', { tool_name: 'Bash' }); out('\r\n● Ran Bash(rm -rf build)'); }
    else out('\r\n● Denied');
    writeTurn('ask', 'asked');
    await post('Stop', { last_assistant_message: 'done' });
    return prompt();
  }
  if (t === 'exit') { log({ event: 'exit' }); process.exit(0); }
  if (t === 'ask') {
    await post('UserPromptSubmit', { prompt: t });
    await post('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission to use Bash' });
    asking = true;
    return out('\r\n\x1b[33m? Allow Bash(rm -rf build)? (y/n)\x1b[0m ');
  }
  if (t === 'spam') {
    out('\x07'.repeat(200));
    for (let i = 0; i < 50; i++) await post('Notification', { notification_type: 'idle_prompt', message: 'Claude is waiting for your input' });
    out('\r\n● spammed 200 bells + 50 idle prompts');
    return prompt();
  }
  if (t === '/clear') {
    sessionId = randomUUID();
    parent = null;
    noteOpen();
    await post('SessionStart', { source: 'clear' });
    log({ event: 'clear', sessionId });
    out(`\r\n● cleared, new session ${sessionId}`);
    return prompt();
  }
  // Ticket 1977: a program this CLI starts (a helper, `claude -p`): it keeps its own note and its own conversation, and goes on running.
  if (t === 'helper') {
    const id = randomUUID();
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    note(child.pid, id, 'sdk-cli');
    writeFileSync(transcript(id), JSON.stringify({ type: 'user', sessionId: id, cwd, entrypoint: 'sdk-cli', timestamp: new Date().toISOString(), uuid: randomUUID(), message: { role: 'user', content: 'helper work' } }) + '\n');
    log({ event: 'helper', sessionId: id });
    return prompt();
  }
  // Ticket 1986: a workflow's agent writes its own file under the conversation.
  if (t === 'agents') {
    const dir = join(projDir, sessionId, 'subagents', 'workflows', 'wf_1');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'agent-a1.jsonl'), JSON.stringify({ type: 'assistant', sessionId, agentId: 'a1', isSidechain: true, cwd, timestamp: new Date().toISOString(), uuid: randomUUID(), message: { id: randomUUID(), role: 'assistant', model: 'fake', content: [], usage: { input_tokens: 7, output_tokens: 7 } } }) + '\n');
    return prompt();
  }
  if (t.startsWith('/resume ')) {
    sessionId = t.slice('/resume '.length).trim();
    parent = null;
    noteOpen();
    await post('SessionStart', { source: 'resume' });
    out(`\r\n● resumed ${sessionId}`);
    return prompt();
  }
  if (t.length === 0) return prompt();
  await post('UserPromptSubmit', { prompt: t });
  const reply = `reply to: ${t.slice(0, 60)}`;
  writeTurn(t, reply);
  out(`\r\n\x1b[32m●\x1b[0m ${reply}`);
  log({ event: 'turn', prompt: t.slice(0, 80) });
  await post('Stop', { last_assistant_message: reply });
  prompt();
};
let chain = Promise.resolve();
process.stdin.on('data', (d) => {
  let s = d;
  // Bracketed paste: count it, never echo megabytes.
  if (s.includes('\x1b[200~')) { pasting = true; s = s.replace('\x1b[200~', ''); }
  if (pasting) {
    const end = s.indexOf('\x1b[201~');
    pasted += end >= 0 ? end : s.length;
    if (end < 0) return;
    pasting = false;
    out(`[pasted ${pasted} chars]`);
    log({ event: 'paste', chars: pasted });
    line += `[paste ${pasted}]`;
    pasted = 0;
    s = s.slice(end + 6);
  }
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\x1b' && s[i + 1] === '\r') { line += '\n'; out('↵\r\n  '); i++; continue; } // Shift+Enter
    if (c === '\r') { const l = line; line = ''; chain = chain.then(() => handle(l)); continue; }
    if (c === '\x7f') { if (line) { line = line.slice(0, -1); out('\b \b'); } continue; }
    if (c === '\x03') { out('^C'); continue; }
    line += c;
    out(c);
  }
});
process.on('SIGHUP', () => { log({ event: 'hup' }); process.exit(129); });
// IDX-572: keys sent before this point (raw mode on, reader attached) can be dropped by the tty, like a person typing before the real TUI is up. A harness that types waits for this.
log({ event: 'ready' });
