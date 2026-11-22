/**
 * IDX-1337 / IDX-1336: guard for local package builds. Flipping Electron fuses rewrites the binary, which breaks its signature
 * unless it is signed again (the dev flavour is re-signed ad hoc, signed flavours get their Developer ID). macOS kills a binary with
 * a broken signature at launch and shows the owner a "quit unexpectedly" dialog. So after packaging, every built .app must pass
 * `codesign --verify --deep --strict`; one that does not is deleted (it is build output) and the build fails, so it can never be run.
 * Usage: node scripts/verify-built-app.ts <release dir>
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export interface VerifyDeps {
  list(dir: string): string[];
  verify(app: string): string | null;
  remove(app: string): void;
}

/** The `.app` bundles one level under each `mac*` folder of `releaseDir`. */
export function builtApps(releaseDir: string, list: (dir: string) => string[]): string[] {
  const out: string[] = [];
  for (const d of list(releaseDir).filter((n) => n.startsWith('mac'))) {
    for (const a of list(join(releaseDir, d)).filter((n) => n.endsWith('.app'))) out.push(join(releaseDir, d, a));
  }
  return out;
}

/** Returns the bundles that failed (already removed). Empty = every built app is safe to start. */
export function verifyBuiltApps(releaseDir: string, d: VerifyDeps): { app: string; why: string }[] {
  const bad: { app: string; why: string }[] = [];
  for (const app of builtApps(releaseDir, d.list)) {
    const why = d.verify(app);
    if (why !== null) { d.remove(app); bad.push({ app, why }); }
  }
  return bad;
}

const realDeps: VerifyDeps = {
  list: (dir) => { try { return readdirSync(dir); } catch { return []; } },
  verify: (app) => {
    try { execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: ['ignore', 'ignore', 'pipe'] }); return null; } catch (err) {
      return String((err as { stderr?: Buffer }).stderr ?? err).trim().split('\n')[0] ?? 'invalid signature';
    }
  },
  remove: (app) => rmSync(app, { recursive: true, force: true }),
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2] ?? 'release';
  if (process.platform !== 'darwin') process.exit(0);
  const bad = verifyBuiltApps(dir, realDeps);
  for (const b of bad) console.error(`verify-built-app: removed ${b.app}: ${b.why}`);
  if (bad.length > 0) { console.error('verify-built-app: a built app had a broken signature (fuses flipped without a re-sign); it was deleted so it cannot be started'); process.exit(1); }
  console.log(`verify-built-app: ${builtApps(dir, realDeps.list).length} app(s) pass codesign --verify --deep --strict`);
}
