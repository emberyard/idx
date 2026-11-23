#!/usr/bin/env node
// A stand-in for the interactive `cursor-agent` TUI as IDX hosts it in a terminal chat (ticket 476). It never contacts Cursor and never
// reads a login. Like the real one (docs/adapters/cursor.md) it keeps a chat as a folder named by a UUID under
// $CURSOR_CONFIG_DIR/chats/<md5 of cwd>/ (default $HOME/.cursor), creates it a moment after a fresh start (the id is the real one's
// choice, not the caller's: FAKE_CURSOR_NEXT_ID fixes it for the harness), and `--resume <id>` needs it to exist. Flags it understands:
// --model <m>, --mode plan, --force, --resume <id>. Behaviour as fake-grok-tui.mjs (turns, idle, approval screen on "approve").
// A trust screen first in a folder not yet trusted (real text, captured 23 Oct 2026: "Workspace Trust Required ... [a] Trust this workspace / [q] Quit"; remembered
// per folder in $HOME/.fake-tui-trust-cursor). The chat folder appears only after the trust answer (the real one shows it after content).
// Every start appends one JSON line to $FAKE_TUI_LOG.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
// idx-fake-lifeline v1 (ticket 1377; canonical text: scripts/live/fake-lifeline.mjs, kept identical by packages/protocol/test/fake-lifeline.test.ts).
// This fake ends itself when its parent goes away or after IDX_FAKE_MAX_LIFE_MS (default 30 min); IDX_KEEPALIVE is the `node -e` source for a child that does the same.
const IDX_KEEPALIVE = "/*idx-fake-keepalive*/const idxP=process.ppid;setInterval(()=>{if(process.ppid!==idxP||(process.ppid===1&&process.platform==='darwin'))process.exit(0)},2000);setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||1800000)";
{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, 2000).unref(); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000).unref(); }

const argv = process.argv.slice(2);
if (argv.includes('--version') || argv.includes('-v')) { process.stdout.write('2026.01.23-916f423\n'); process.exit(0); }
// IDX-515: `cursor-agent models` is a list command; this account lists none (it must end at once, not open the TUI).
if (argv[0] === 'models') process.exit(0);
if (argv.some((a) => ['-p', '--print', 'acp', 'status'].includes(a))) { process.stderr.write(`FAKE-CURSOR-TUI refuses non-interactive args: ${argv.join(' ')}\n`); process.exit(9); }
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const resumeId = flag('--resume');
const chats = join(process.env.CURSOR_CONFIG_DIR || join(process.env.HOME ?? '', '.cursor'), 'chats', createHash('md5').update(process.cwd()).digest('hex'));
const known = () => (existsSync(chats) ? readdirSync(chats) : []);
appendFileSync(process.env.FAKE_TUI_LOG ?? '/dev/null', `${JSON.stringify({ pid: process.pid, argv, cwd: process.cwd(), model: flag('--model') ?? null, mode: flag('--mode') ?? null, force: argv.includes('--force') || argv.includes('--yolo'), resumedKnown: resumeId ? known().includes(resumeId) : null })}\n`);
if (resumeId && !known().includes(resumeId)) { process.stdout.write(`FAKE-CURSOR-TUI: no chat ${resumeId}\r\n`); process.exit(1); }
const out = (s) => process.stdout.write(s);
let chatId = resumeId;
const trustFile = join(process.env.HOME ?? '', '.fake-tui-trust-cursor');
const trusted = () => existsSync(trustFile) && readFileSync(trustFile, 'utf8').split('\n').includes(process.cwd());
const WORK_MS = Number(process.env.FAKE_TUI_WORK_MS ?? 1600);
const begin = () => {
  if (!resumeId) {
    chatId = process.env.FAKE_CURSOR_NEXT_ID || randomUUID();
    setTimeout(() => { mkdirSync(join(chats, chatId), { recursive: true }); writeFileSync(join(chats, chatId, 'store.db'), ''); }, Number(process.env.FAKE_CURSOR_ID_DELAY_MS ?? 600));
  }
  out(`FAKE-CURSOR-TUI ${resumeId ? `resumed ${resumeId}` : 'new chat'} model=${flag('--model') ?? '(default)'} cwd=${process.cwd()}\r\n> `);
};
let asking = !trusted();
if (asking) out(`\u26a0 Workspace Trust Required\r\n  Do you trust the contents of this directory?\r\n  [a] Trust this workspace  [q] Quit `); else begin();
let waiting = false;
const rl = createInterface({ input: process.stdin });
rl.on('line', (l) => {
  const line = l.trim();
  if (asking) { if (/^a/i.test(line)) { asking = false; appendFileSync(trustFile, `${process.cwd()}\n`); out('\r\n'); begin(); } else process.exit(0); return; }
  if (waiting) { waiting = false; out(`\r\nFAKE-CURSOR-TUI ${/^y/i.test(line) ? 'approved' : 'rejected'}\r\n> `); return; }
  if (line === '/exit' || line === 'bye') process.exit(0);
  const t0 = Date.now();
  const tick = setInterval(() => {
    out(`⠋ generating ${'x'.repeat(40)}\r\n`);
    if (Date.now() - t0 < WORK_MS) return;
    clearInterval(tick);
    if (/approve/i.test(line)) { waiting = true; out('\r\nRun this command?  rm -rf build\r\n  Allow once   Reject once  [y/n] '); return; }
    out(`FAKE-ANSWER to "${line}"\r\n> `);
  }, 100);
});
setInterval(() => {}, 1 << 30);
