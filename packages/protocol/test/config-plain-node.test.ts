// IDX-1188: packages/protocol/src/config.ts is loaded by plain Node, with no bundler and no .js-to-.ts mapping.
// Those scripts import it by path: apps/desktop/scripts/dev-app-plan.ts (via scripts/dev-app.ts, `pnpm --filter @idx/desktop dev`),
// apps/desktop/scripts/copy-stable-data.ts, apps/desktop/scripts/after-pack.ts, apps/desktop/scripts/dmg-background.ts,
// apps/desktop/electron-builder.ts, apps/renderer/vite.config.ts, apps/phone/vite.config.ts,
// scripts/release-notes.ts, scripts/release/release.mjs, scripts/check-rollback-schemas.mjs,
// scripts/live/labs-rollback-check.mjs, scripts/live/stop-chat-check.mjs, scripts/live/simpler-check.mjs,
// scripts/live/display-check.mjs, scripts/live/consistency-check.mjs, scripts/live/open-mode-check.mjs.
// The same scripts also import these other protocol sources by path: changelog.ts, config-orchestration.ts.
// electron-builder.ts also imports config-desktop.ts, but electron-builder loads that file with jiti, which remaps .js to .ts.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = new URL('../../../', import.meta.url).pathname;
const CONFIG = join(ROOT, 'packages/protocol/src/config.ts');

/** Protocol sources imported by path from a script or config outside packages/protocol/src. */
const PLAIN_NODE_SOURCES = [
  'packages/protocol/src/config.ts',
  'packages/protocol/src/changelog.ts',
  'packages/protocol/src/config-orchestration.ts',
];

/** Flags between `node` and the script in apps/desktop/package.json. Today that is nothing. */
function desktopNodeFlags(): string[] {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'apps/desktop/package.json'), 'utf8')) as { scripts: Record<string, string> };
  const dev = pkg.scripts.dev ?? '';
  expect(dev.startsWith('node scripts/dev-app.ts'), dev).toBe(true);
  const flags = new Set<string>();
  for (const script of Object.values(pkg.scripts)) {
    const m = script.match(/(?:^|&&|\|\|)\s*node(?:\s+((?:--[\w-]+(?:=\S+)?\s+)*))scripts\/[\w.-]+\.ts/);
    if (!m) continue;
    for (const f of (m[1] ?? '').split(/\s+/).filter(Boolean)) flags.add(f);
  }
  return [...flags];
}

describe('config.ts plain Node load (IDX-1188)', () => {
  it('has no relative import or re-export', () => {
    const text = readFileSync(CONFIG, 'utf8');
    const relative = /^\s*(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]\.\.?\/[^'"]+['"]/m;
    const relativeExportFrom = /^\s*export\s+(?:type\s+)?\{[^}]*\}\s+from\s+['"]\.\.?\/[^'"]+['"]/m;
    expect(text).not.toMatch(relative);
    expect(text).not.toMatch(relativeExportFrom);
  });

  it.each(PLAIN_NODE_SOURCES)('plain Node loads %s the way the desktop scripts load it', (rel) => {
    const flags = desktopNodeFlags();
    const dir = mkdtempSync(join(tmpdir(), 'idx-1188-'));
    const loader = join(dir, 'load.mjs');
    const target = join(ROOT, rel);
    writeFileSync(loader, `import ${JSON.stringify(target)};\n`);
    const r = spawnSync(process.execPath, [...flags, loader], { encoding: 'utf8', timeout: 60_000 });
    rmSync(dir, { recursive: true, force: true });
    expect(r.status, `${rel}\n${r.stderr}`).toBe(0);
  });
});
