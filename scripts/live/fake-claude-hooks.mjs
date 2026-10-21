#!/usr/bin/env node
// IDX-416: a fake interactive `claude` for terminal-attention checks. It is a TUI stand-in that does what the real CLI does for IDX:
// it posts the CLI's own hook events (the HTTP hooks of the --settings file IDX passes, with the tab's token and id from its env).
// The check script drives it from outside by appending lines to $FAKE_HOOK_CTL/<terminalId>.cmd (so a keystroke is never needed, and
// IDX's "typing in the tab marks it seen" rule is not triggered by the harness):
//   {"hook_event_name":"Stop"}            -> posted as a hook body (session_id is added)
//   print <text>                          -> written to the screen
// Everything else on stdin is echoed; the screen shows the last event so a screenshot reads naturally.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const argAfter = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
if (args.includes('--version') || args.includes('-v')) { console.log('2.1.0 (Claude Code)'); process.exit(0); }
const settings = argAfter('--settings');
const sid = argAfter('--session-id') ?? argAfter('--resume') ?? '00000000-0000-4000-8000-000000000416';
const tid = process.env.IDX_TERMINAL_ID ?? 'unknown';
const tok = process.env.IDX_HOOK_TOKEN ?? '';
const dir = process.env.FAKE_HOOK_CTL;
let url = null;
try { url = JSON.parse(readFileSync(settings, 'utf8')).hooks.Stop[0].hooks[0].url; } catch { /* no hooks file: nothing is posted */ }
const log = (s) => { if (dir) appendFileSync(join(dir, `${tid}.log`), `${s}\n`); };
const out = (s) => process.stdout.write(s);

const post = async (body) => {
  if (!url) { log('no-hook-url'); return; }
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tok}`, 'x-idx-terminal': tid }, body: JSON.stringify({ session_id: sid, ...body }) });
    log(`post ${body.hook_event_name} ${r.status}`);
  } catch (e) { log(`post-failed ${body.hook_event_name} ${String(e).slice(0, 80)}`); }
};

out(`\x1b[2J\x1b[Hfake claude (hooks) session ${sid}\r\n`);
await post({ hook_event_name: 'SessionStart', source: 'startup' });
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on('data', (d) => { const s = String(d); log(`stdin ${JSON.stringify(s)}`); if (s === '\x03') process.exit(0); });
process.on('SIGTERM', () => process.exit(0));

let read = 0;
const file = dir ? join(dir, `${tid}.cmd`) : null;
if (file && !existsSync(file)) writeFileSync(file, '');
setInterval(() => {
  if (!file) return;
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  for (; read < lines.length; read++) {
    const l = lines[read];
    if (l.startsWith('print ')) { out(`${l.slice(6)}\r\n`); continue; }
    try { const b = JSON.parse(l); out(`[${b.hook_event_name}${b.notification_type ? ` ${b.notification_type}` : ''}]\r\n`); void post(b); } catch { log(`bad-line ${l.slice(0, 40)}`); }
  }
}, 100);
