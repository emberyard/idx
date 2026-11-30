// A fake CLI for the terminal-copy check (ticket 304): prints a known, awkward output and then waits. No model, no network.
//   default: colours, a box-drawing table, one line longer than any screen (the terminal wraps it), a fake AWS docs key.
//   --alt:   a TUI-like screen: alternate buffer, absolute positioning, mouse reporting on (like Claude's / tmux).
//   --flood: 60,000 numbered lines (more than the terminal keeps).
// The exact text the plain copy must equal is exported as EXPECTED.
// idx-fake-lifeline v1 (ticket 1377; canonical text: scripts/live/fake-lifeline.mjs, kept identical by packages/protocol/test/fake-lifeline.test.ts).
// This fake ends itself when its parent goes away or after IDX_FAKE_MAX_LIFE_MS (default 30 min); IDX_KEEPALIVE is the `node -e` source for a child that does the same.
const IDX_KEEPALIVE = "/*idx-fake-keepalive*/const idxP=process.ppid;setInterval(()=>{if(process.ppid!==idxP||(process.ppid===1&&process.platform==='darwin'))process.exit(0)},2000);setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||1800000)";
{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, 2000).unref(); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000).unref(); }
export const LONG = 'wrapped '.repeat(40).trimEnd(); // 319 characters
export const EXPECTED = [
  'build ok in 3.2s',
  '┌──────────┬───────┐',
  '│ file     │ lines │',
  '├──────────┼───────┤',
  '│ index.ts │ 120   │',
  '└──────────┴───────┘',
  LONG,
  'key: AKIAIOSFODNN7EXAMPLE',
  'done',
];
export const ALT_SCREEN = ['TUI header', 'body line one', 'body line two', '', 'footer prompt >'];
// --find (ticket 315): 3,000 numbered rows (far more than the screen); "needle" on rows 10, 510, ... 2510 (6 rows, lower case)
// and "NEEDLE" on rows 3 and 2999 (2 rows, upper case), then "find end".
export const FIND = { rows: 3000, lower: [10, 510, 1010, 1510, 2010, 2510], upper: [3, 2999] };
if (import.meta.url === `file://${process.argv[1]}`) {
  const out = (s) => process.stdout.write(s);
  out('\x1b[3J\x1b[2J\x1b[H'); // the shell's prompt and the echoed command line are not part of what this program prints
  if (process.argv.includes('--alt')) {
    out('shell history line\r\n\x1b[?1049h\x1b[?1000h\x1b[2J');
    ALT_SCREEN.forEach((l, i) => out(`\x1b[${i + 1};1H${i === 0 ? `\x1b[7m${l}\x1b[0m` : l}`));
  } else if (process.argv.includes('--paths')) {
    // ticket 317: file paths in output; `src/hello.ts` exists in the project (the check writes it), `src/nope.ts` does not.
    out('build failed at src/hello.ts:12:5 now\r\nmissing src/nope.ts:3 here\r\nplain words only\r\n');
  } else if (process.argv.includes('--find')) {
    let s = '';
    for (let i = 1; i <= FIND.rows; i++) {
      s += FIND.lower.includes(i) ? `row ${i} needle at ${i}\r\n` : FIND.upper.includes(i) ? `row ${i} NEEDLE ${i}\r\n` : `row ${i}\r\n`;
      if (i % 500 === 0) { out(s); s = ''; }
    }
    out('find end\r\n');
    if (process.argv.includes('--tick')) { let n = 0; setInterval(() => out(`tick ${++n}\r\n`), 300); }
  } else if (process.argv.includes('--colour')) {
    // ticket 324: rapid colour output: 30,000 rows, eight colour changes each (256-colour and truecolor mixed).
    let s = '';
    for (let i = 1; i <= 30000; i++) {
      s += `\x1b[3${i % 8}m r${i}\x1b[38;5;${16 + (i % 200)}m word\x1b[38;2;${i % 255};${(i * 7) % 255};128m mix\x1b[1;4;4${(i + 3) % 8}m bg\x1b[0m end ok\r\n`;
      if (i % 1000 === 0) { out(s); s = ''; }
    }
    out('colour end\r\n');
  } else if (process.argv.includes('--flood')) {
    let s = '';
    for (let i = 1; i <= 60000; i++) { s += `flood line ${i}\r\n`; if (i % 2000 === 0) { out(s); s = ''; } }
    out('flood end\r\n');
  } else {
    const [a, b, c, d, e, f, g, h, i] = EXPECTED;
    out(`\x1b[1;32m${a.slice(0, 8)}\x1b[0m${a.slice(8)}\r\n`);
    for (const l of [b, c, d, e, f]) out(`\x1b[36m${l}\x1b[0m\r\n`);
    out(`${g}\r\n${h}\r\n\x1b[2m${i}\x1b[0m\r\n`);
  }
  setInterval(() => {}, 60000);
}
