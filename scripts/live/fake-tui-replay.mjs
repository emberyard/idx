// Replays a recorded TUI session (default: scripts/live/fixtures/grok-tui-session.bin, a real `grok` run: alternate screen,
// mouse modes 1000/1002/1003/1006/1015, focus reports, synchronized output 2026, truecolour on every cell, OSC titles) to the
// terminal in 512-byte slices, then stays alive. Args: [file]. IDX-462.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const file = process.argv[2] ?? fileURLToPath(new URL('./fixtures/grok-tui-session.bin', import.meta.url));
const buf = readFileSync(file);
for (let i = 0; i < buf.length; i += 512) { process.stdout.write(buf.subarray(i, i + 512)); await new Promise((r) => setTimeout(r, 2)); }
process.stdout.write('\x1b]0;replay done\x07');
setInterval(() => {}, 1 << 30);
