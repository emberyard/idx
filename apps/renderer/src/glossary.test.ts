import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACTION_COPY, GLOSSARY, YANTRA_IMPORT } from '#config';

/**
 * IDX-457: one name per idea. The old user-visible terms (GLOSSARY.banned) must not reappear in renderer, desktop or protocol
 * copy. Comments are skipped: internal identifiers and notes may still say "quick chat"; the words a person reads may not.
 */
const ROOT = join(__dirname, '..', '..', '..');
const DIRS = ['apps/renderer/src', 'apps/desktop/src', 'packages/protocol/src'];
const SKIP_FILE = /(\.test\.tsx?|changelog\.ts|\.json)$|\/test\//;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !SKIP_FILE.test(p) ? [p] : [];
  });
}

/** Source with comments blanked out (strings kept). Good enough for copy: `//` inside a string is rare and only hides, never invents. */
function code(src: string): string[] {
  const noBlock = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  return noBlock.split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '$1'));
}

describe('glossary (IDX-457)', () => {
  it('no old user-visible term appears in renderer, desktop or protocol copy', () => {
    const hits: string[] = [];
    for (const d of DIRS) for (const f of files(join(ROOT, d))) {
      code(readFileSync(f, 'utf8')).forEach((line, i) => {
        // The banned list itself is the one place the old words must be written down.
        if (/GLOSSARY\.banned|^\s*\/quick chat\/i,/.test(line) || (f.endsWith('protocol/src/config.ts') && /^\s*\/.*\/i?,/.test(line))) return;
        for (const re of GLOSSARY.banned) if (re.test(line)) hits.push(`${relative(ROOT, f)}:${i + 1} ${re} ${line.trim().slice(0, 100)}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('names each idea once', () => {
    expect(GLOSSARY).toMatchObject({ chats: 'Chats', projects: 'Projects', archive: 'Archive', bypass: 'Bypass', noProject: 'No project', newChatTitle: 'New chat' });
    expect(GLOSSARY.moveToProject).toBe('Move to a project…');
    expect([GLOSSARY.goToProject, GLOSSARY.importFromYantra]).toEqual(['Go to project…', 'Import from Yantra…']); // IDX-469
    expect(YANTRA_IMPORT.copy.command).toBe(YANTRA_IMPORT.copy.menu); // one name for the one action
    expect(ACTION_COPY.noMatch('projects', '  zz ')).toBe('No projects match “zz”.');
    expect(GLOSSARY.chip.mode('Auto', 'auto')).toBe('Mode: Auto');
    expect(GLOSSARY.chip.mode('Ask first', 'ask')).toBe('Ask first');
  });
});
