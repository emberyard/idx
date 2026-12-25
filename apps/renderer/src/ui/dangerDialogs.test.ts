import { DANGER_DIALOGS, DIALOG_SEVERITY } from '#config';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : /\.tsx$/.test(n) && !/\.test\./.test(n) ? [p] : [];
});

describe('danger dialogs (ticket 586)', () => {
  it('only the danger level has a colour token, an icon (and the same rounded corners as every dialog, IDX-1175)', () => {
    expect(DIALOG_SEVERITY.levels.danger).toEqual({ token: 'error', icon: 'shield-alert', shape: 'rounded' });
    for (const k of ['normal', 'important'] as const) expect(DIALOG_SEVERITY.levels[k]).toEqual({ token: null, icon: null, shape: 'rounded' });
  });

  it('every dialog that has a destructive button is severity="danger"', () => {
    const root = join(__dirname, '..');
    const bad: string[] = [];
    for (const file of walk(root)) {
      const parts = readFileSync(file, 'utf8').split(/<Dialog(?=[\s>])/).slice(1);
      for (const part of parts) {
        const body = part.split('</Dialog>')[0] ?? '';
        if (body.includes('variant="destructive"') && !body.includes('severity="danger"')) bad.push(file);
      }
    }
    expect(bad).toEqual([]);
  });

  it('reads verb + object + what is lost; Run without asking is one wording for every surface', () => {
    const C = DANGER_DIALOGS;
    for (const t of [C.revert.fileTitle, C.revert.hunkTitle, C.archiveDelete.deleteTitle('x'), C.archiveDelete.removeTitle('x'), C.bypass.title('in this project')]) {
      expect(t).toMatch(/^[A-Z][a-z]+ .+\?$/);
    }
    expect(C.bypass.title(C.bypass.scope.everyProject)).toBe('Turn on Run without asking for every project?');
    expect(C.bypass.confirm).toBe('Turn on Run without asking');
    expect(C.revert.fileLost('a.ts')).toMatch(/lost/);
    expect(C.revert.hunkLost(2, 'a.ts')).toMatch(/lost/);
    expect(C.archiveDelete.deleteLost()).toMatch(/Trash, where you can get it back until you empty it/); // the folder is no longer erased
    expect(C.archiveDelete.removeLost('/p')).toMatch(/not touched/);
    // ticket 655: chats are never deleted; both texts say so
    expect(C.archiveDelete.deleteLost()).toMatch(/[Ii]ts chats stay in All chats/);
    expect(C.archiveDelete.deleteLost()).not.toMatch(/\//); // N10-81-04: the path is its own Folder line, never inside the sentence
    expect(C.archiveDelete.removeLost('/p')).toMatch(/[Ii]ts chats stay in All chats/);
  });
});
