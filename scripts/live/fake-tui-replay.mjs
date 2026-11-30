// Replays a recorded TUI session (default: scripts/live/fixtures/grok-tui-session.bin, a real `grok` run: alternate screen,
// mouse modes 1000/1002/1003/1006/1015, focus reports, synchronized output 2026, truecolour on every cell, OSC titles) to the
// terminal in 512-byte slices, then stays alive. Args: [file]. IDX-462.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// idx-fake-lifeline v1 (ticket 1377; canonical text: scripts/live/fake-lifeline.mjs, kept identical by packages/protocol/test/fake-lifeline.test.ts).
// This fake ends itself when its parent goes away or after IDX_FAKE_MAX_LIFE_MS (default 30 min); IDX_KEEPALIVE is the `node -e` source for a child that does the same.
const IDX_KEEPALIVE = "/*idx-fake-keepalive*/const idxP=process.ppid;setInterval(()=>{if(process.ppid!==idxP||(process.ppid===1&&process.platform==='darwin'))process.exit(0)},2000);setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||1800000)";
{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, 2000).unref(); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000).unref(); }
const file = process.argv[2] ?? fileURLToPath(new URL('./fixtures/grok-tui-session.bin', import.meta.url));
const buf = readFileSync(file);
for (let i = 0; i < buf.length; i += 512) { process.stdout.write(buf.subarray(i, i + 512)); await new Promise((r) => setTimeout(r, 2)); }
process.stdout.write('\x1b]0;replay done\x07');
setInterval(() => {}, 1 << 30);
