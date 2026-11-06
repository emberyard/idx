/**
 * IDX-1037: phone-web capture harness.
 * Serves nothing itself. The app is the real Vite renderer with ?preview=,
 * which seeds screens and never opens a socket or a real conversation.
 *
 *   pnpm --dir apps/phone exec vite --host 127.0.0.1 --port 5197 --strictPort
 *   node scripts/capture/real-app.mjs
 *
 * Photographs go through /private/tmp/claude-501/wave8/g/tools/shot.sh
 * (throwaway Chrome profile, hard timeout). Do not launch Chrome any other way.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const base = process.env.PHONE_PREVIEW_ORIGIN ?? 'http://127.0.0.1:5197';
const out = process.env.PHONE_SHOT_DIR ?? '/tmp/idx-phone-shots';
const shot = process.env.SHOT_SH ?? '/private/tmp/claude-501/wave8/g/tools/shot.sh';
const scenes = ['needs', 'quiet', 'running', 'chat', 'tools', 'settings', 'error', 'queued', 'bypass'];
const themes = ['dark', 'light'];
const sizes = [[390, 844], [1440, 900]];

mkdirSync(out, { recursive: true });
let failed = 0;
for (const theme of themes) {
  for (const scene of scenes) {
    for (const [w, h] of sizes) {
      const url = `${base}/?preview=${scene}&theme=${theme}`;
      const file = `${out}/${scene}-${theme}-${w}.png`;
      const r = spawnSync(shot, [url, file, String(w), String(h), theme], { stdio: 'inherit' });
      if (r.status !== 0) failed += 1;
    }
  }
}
if (failed) {
  console.error(`FAILED ${failed} shot(s)`);
  process.exit(1);
}
console.log(`ok ${out}`);
