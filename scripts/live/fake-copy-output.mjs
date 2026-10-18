// A fake CLI for the terminal-copy check (ticket 304): prints a known, awkward output and then waits. No model, no network.
//   default: colours, a box-drawing table, one line longer than any screen (the terminal wraps it), a fake AWS docs key.
//   --alt:   a TUI-like screen: alternate buffer, absolute positioning, mouse reporting on (like Claude's / tmux).
//   --flood: 60,000 numbered lines (more than the terminal keeps).
// The exact text the plain copy must equal is exported as EXPECTED.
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
if (import.meta.url === `file://${process.argv[1]}`) {
  const out = (s) => process.stdout.write(s);
  out('\x1b[3J\x1b[2J\x1b[H'); // the shell's prompt and the echoed command line are not part of what this program prints
  if (process.argv.includes('--alt')) {
    out('shell history line\r\n\x1b[?1049h\x1b[?1000h\x1b[2J');
    ALT_SCREEN.forEach((l, i) => out(`\x1b[${i + 1};1H${i === 0 ? `\x1b[7m${l}\x1b[0m` : l}`));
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
