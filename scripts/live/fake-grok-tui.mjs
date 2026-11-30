#!/usr/bin/env node
// A stand-in for the interactive `grok` TUI as IDX hosts it in a terminal chat (ticket 476). It never contacts xAI and never reads a
// login. Like the real one (per its source, xai-org/grok-build, pager cli.rs) it takes `--session-id <uuid>` for a NEW conversation and
// `--resume <id>` for a stored one, stores a conversation as a folder named by the id under $GROK_HOME/sessions/<encoded cwd>/ (default
// $HOME/.grok), and `--permission-mode <m>`. What it prints is invented; only its behaviour matters to the harness:
//   a trust screen first in a folder not yet trusted (real text, captured 23 Oct 2026: "Do you trust the contents of this directory? ... Yes, proceed y / No, quit n"; the answer is remembered per folder in $HOME/.fake-tui-trust) ·
//   banner + `> ` prompt · a typed line starts a "turn" (a stream of spinner output for FAKE_TUI_WORK_MS, default 1600) then an answer and
//   the prompt again, then silence (= idle) · a line containing "approve" ends the turn with an approval-looking screen and waits for y/n.
// Every start appends one JSON line to $FAKE_TUI_LOG: { argv, cwd, env (only the Grok switches), resumedKnown }.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
// idx-fake-lifeline v1 (ticket 1377; canonical text: scripts/live/fake-lifeline.mjs, kept identical by packages/protocol/test/fake-lifeline.test.ts).
// This fake ends itself when its parent goes away or after IDX_FAKE_MAX_LIFE_MS (default 30 min); IDX_KEEPALIVE is the `node -e` source for a child that does the same.
const IDX_KEEPALIVE = "/*idx-fake-keepalive*/const idxP=process.ppid;setInterval(()=>{if(process.ppid!==idxP||(process.ppid===1&&process.platform==='darwin'))process.exit(0)},2000);setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||1800000)";
{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, 2000).unref(); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000).unref(); }

const argv = process.argv.slice(2);
if (argv.includes('--version')) { process.stdout.write('grok 1.0.67 (fake tui)\n'); process.exit(0); }
if (argv.some((a) => ['-p', '--print', 'agent'].includes(a))) { process.stderr.write(`FAKE-GROK-TUI refuses headless/agent args: ${argv.join(' ')}\n`); process.exit(9); }
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const sessionId = flag('--session-id');
const resumeId = flag('--resume');
const root = join(process.env.GROK_HOME || join(process.env.HOME ?? '', '.grok'), 'sessions');
const encoded = process.cwd().replace(/[^A-Za-z0-9]/g, '-');
const known = () => (existsSync(root) ? readdirSync(root).flatMap((d) => (existsSync(join(root, d)) ? readdirSync(join(root, d)) : [])) : []);
const switches = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('GROK_')));
appendFileSync(process.env.FAKE_TUI_LOG ?? '/dev/null', `${JSON.stringify({ pid: process.pid, argv, cwd: process.cwd(), env: switches, resumedKnown: resumeId ? known().includes(resumeId) : null })}\n`);
if (resumeId && !known().includes(resumeId)) { process.stdout.write(`FAKE-GROK-TUI: no session ${resumeId}\r\n`); process.exit(1); }
if (sessionId) {
  if (known().includes(sessionId)) { process.stdout.write(`FAKE-GROK-TUI: session ${sessionId} already exists\r\n`); process.exit(1); }
  mkdirSync(join(root, encoded, sessionId), { recursive: true });
  writeFileSync(join(root, encoded, sessionId, 'meta.json'), '{}'); // a stand-in: IDX lists names only and never opens it
}
const mode = flag('--permission-mode') ?? 'default';
const WORK_MS = Number(process.env.FAKE_TUI_WORK_MS ?? 1600);
const out = (s) => process.stdout.write(s);
const trustFile = join(process.env.HOME ?? '', '.fake-tui-trust-grok');
const trusted = () => existsSync(trustFile) && readFileSync(trustFile, 'utf8').split('\n').includes(process.cwd());
const banner = () => out(`FAKE-GROK-TUI ${resumeId ? `resumed ${resumeId}` : `new ${sessionId ?? '(no id)'}`} mode=${mode} cwd=${process.cwd()}\r\n> `);
let asking = !trusted();
if (asking) out(`Do you trust the contents of this directory?\r\n  ${process.cwd()}\r\n  Yes, proceed y / No, quit n `); else banner();
let waiting = false;
const rl = createInterface({ input: process.stdin });
rl.on('line', (l) => {
  const line = l.trim();
  if (asking) { if (/^y/i.test(line)) { asking = false; appendFileSync(trustFile, `${process.cwd()}\n`); out('\r\n'); banner(); } else process.exit(0); return; }
  if (waiting) { waiting = false; out(`\r\nFAKE-GROK-TUI ${/^y/i.test(line) ? 'approved' : 'rejected'}\r\n> `); return; }
  if (line === '/exit' || line === 'bye') process.exit(0);
  const t0 = Date.now();
  const tick = setInterval(() => {
    out(`⠋ working ${'.'.repeat((Date.now() - t0) / 100 % 20 | 0)} ${'x'.repeat(40)}\r\n`);
    if (Date.now() - t0 < WORK_MS) return;
    clearInterval(tick);
    if (/approve/i.test(line)) { waiting = true; out('\r\nRun this command?  rm -rf build\r\n  Allow once   Allow always   Reject once  [y/n] '); return; }
    out(`FAKE-ANSWER to "${line}"\r\n> `);
  }, 100);
});
setInterval(() => {}, 1 << 30);
