import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ShadowStore } from '../src/snapshots/shadow-store.js';

/**
 * IDX-625 P1 perf: snapshot time on a 30,000-file folder. Opt-in (`IDX_SNAPSHOT_PERF=1`), it writes ~30 MB to tmp:
 *   IDX_SNAPSHOT_PERF=1 pnpm --dir apps/host exec vitest run test/shadow-store-perf.test.ts
 * Prints first / unchanged / one-file-changed timings as one JSON line.
 */
describe.skipIf(process.env.IDX_SNAPSHOT_PERF !== '1')('ShadowStore perf (30k files)', () => {
  it('measures', async () => {
    const base = mkdtempSync(join(tmpdir(), 'idx-shadow-perf-'));
    const work = join(base, 'folder');
    try {
      const files = Number(process.env.IDX_SNAPSHOT_PERF_FILES ?? 30_000);
      for (let d = 0; d < files / 100; d++) {
        const dir = join(work, `dir${d}`, `sub${d % 7}`);
        mkdirSync(dir, { recursive: true });
        for (let f = 0; f < 100; f++) writeFileSync(join(dir, `file${f}.ts`), `export const v${d}_${f} = ${d * f};\n`.repeat(20));
      }
      const store = new ShadowStore({ root: join(base, 'data'), log: () => undefined, now: Date.now });
      const time = async (label: string): Promise<[string, number]> => {
        const t = performance.now();
        await store.snapshot('perf', work, { reason: 'check' });
        return [label, Math.round(performance.now() - t)];
      };
      const out: Array<[string, number]> = [];
      out.push(await time('firstMs'));
      out.push(await time('unchangedMs'));
      writeFileSync(join(work, 'dir3', 'sub3', 'file7.ts'), 'changed\n');
      out.push(await time('oneChangedMs'));
      writeFileSync(join(work, 'dir9', 'new.ts'), 'new\n');
      out.push(await time('oneNewMs'));
      console.log(JSON.stringify({ files, ...Object.fromEntries(out) }));
      expect(out.length).toBe(4);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }, 600_000);
});
