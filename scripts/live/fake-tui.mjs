import { writeFileSync } from 'node:fs';
// idx-fake-lifeline v1 (ticket 1377; canonical text: scripts/live/fake-lifeline.mjs, kept identical by packages/protocol/test/fake-lifeline.test.ts).
// This fake ends itself when its parent goes away or after IDX_FAKE_MAX_LIFE_MS (default 30 min); IDX_KEEPALIVE is the `node -e` source for a child that does the same.
const IDX_KEEPALIVE = "/*idx-fake-keepalive*/const idxP=process.ppid;setInterval(()=>{if(process.ppid!==idxP||(process.ppid===1&&process.platform==='darwin'))process.exit(0)},2000);setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||1800000)";
{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, 2000).unref(); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000).unref(); }
// A fake full-screen CLI UI for IDX-181 scatter checks: what Claude's and Gemini's UIs do to a terminal, none of what
// they say. Redraws on SIGWINCH from the size the PTY reports NOW.
//   inline (default): Ink-style. Each frame erases the previous one with cursor-up + erase-down, then draws a box exactly
//                     `columns` wide (box-drawing, CJK and emoji inside) and a prompt line under it.
//                     Like many TUIs it clears the screen when the size changed (`--ghost`: it does not, as a plain Ink app
//                     does, and then xterm's reflow of the old frame leaves ghosts: known, outside the terminal's control).
//   --alt:            alternate screen, every cell addressed absolutely (CUP): a border on the full width/height.
// Every line it writes is exactly `columns` display cells wide, so a screen read back from xterm can be checked cell by
// cell: width, right border and frame order. The frame's first line carries `FRAME n cols x rows` to read the size drawn for.
const alt = process.argv.includes('--alt');
const out = (s) => process.stdout.write(s);
const wide = (s) => [...s].reduce((n, ch) => n + (/[ᄀ-ᅟ⺀-꓏가-힣＀-｠\u{1f300}-\u{1faff}]/u.test(ch) ? 2 : 1), 0);
const fit = (s, w) => { let r = ''; for (const ch of s) { if (wide(r + ch) > w) break; r += ch; } return r + ' '.repeat(Math.max(0, w - wide(r))); };
const top = (t, w) => { const s = `─ ${t} `; return s + '─'.repeat(Math.max(0, w - s.length)); };
let frames = 0;
let drawn = 0; // lines of the previous inline frame
let size = ''; // the size the last frame was drawn for
const draw = () => {
  const cols = process.stdout.columns || 80; const rows = process.stdout.rows || 24; frames++;
  const now = `${cols}x${rows}`; const resized = size !== '' && size !== now; size = now;
  const title = `FRAME ${frames} ${cols}x${rows}`;
  if (alt) {
    let s = '\x1b[?25l\x1b[2J';
    for (let y = 1; y <= rows; y++) {
      const line = y === 1 ? '╭' + top(title, cols - 2) + '╮'
        : y === rows ? '╰' + '─'.repeat(cols - 2) + '╯'
          : '│' + fit(y === 2 ? ` 日本語 🚀 ✓ line ${y}` : ` row ${y}`, cols - 2) + '│';
      s += `\x1b[${y};1H${line}`;
    }
    out(s);
    return;
  }
  const body = Math.max(3, Math.min(6, rows - 4));
  const lines = ['╭' + top(title, cols - 2) + '╮'];
  for (let i = 0; i < body; i++) lines.push('│' + fit(i === 0 ? ' 日本語 🚀 ✓ ─ │ ┼ wide + box drawing' : ` body ${i}`, cols - 2) + '│');
  lines.push('╰' + '─'.repeat(cols - 2) + '╯');
  lines.push(fit('> prompt', cols));
  // Ink: move to the top of the previous frame, erase everything below, write the new one.
  if (resized && !process.argv.includes('--ghost')) { out('\x1b[2J\x1b[3J\x1b[H'); drawn = 0; }
  out((drawn > 0 ? `\x1b[${drawn - 1}A\r\x1b[J` : '') + lines.join('\r\n'));
  drawn = lines.length;
};
// IDX-733: `--pidfile <path>`: write this process's pid there (a check stops it for a moment by exact pid).
const pidfile = process.argv[process.argv.indexOf('--pidfile') + 1];
if (process.argv.includes('--pidfile') && pidfile) writeFileSync(pidfile, String(process.pid));
if (alt) out('\x1b[?1049h');
process.stdout.on('resize', draw);
process.on('SIGTERM', () => { if (alt) out('\x1b[?1049l'); process.exit(0); });
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on('data', (d) => { if (String(d).includes('\x03') || String(d) === 'q') process.exit(0); if (String(d) === 'r') draw();
  // x: scribble over the screen (a misdraw, for the Redraw terminal check): junk at absolute positions, no erase accounting.
  if (String(d) === 'x') out('\x1b[3;5H#####\x1b[7;2H@@@@@@@@\x1b[9;1H' + '~'.repeat(200));
});
draw();
setInterval(() => {}, 1 << 30);
