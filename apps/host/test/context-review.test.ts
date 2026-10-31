import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { answerContextReview, pathInProject } from '../src/context/context-review.js';

describe('IDX-757 context review on disk', () => {
  it('a path outside the project folder is missing, and a real file is not', () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-review-'));
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'ok.ts'), 'export {}\n');
    expect(pathInProject(root, 'src/ok.ts')).toBe(true);
    expect(pathInProject(root, 'src/missing.ts')).toBe(false);
    expect(pathInProject(root, '../src/ok.ts')).toBe(false);
    const flags = answerContextReview({
      text: 'Kept src/ok.ts and src/missing.ts.',
      at: 10,
      compaction: true,
      projectPath: root,
      memory: [{ kind: 'decision', text: 'After', at: 11 }],
      allowed: true,
    });
    expect(flags.flags.map((f) => f.kind)).toEqual(['missing-path', 'decision-after']);
    expect(flags.flags[0]).toEqual({ kind: 'missing-path', detail: 'src/missing.ts' });
  });

  it('answers no flags when the switch is off', () => {
    expect(answerContextReview({
      text: 'src/missing.ts', at: 1, compaction: true, projectPath: '/tmp', memory: [], allowed: false,
    })).toEqual({ flags: [] });
  });
});
