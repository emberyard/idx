import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WINDOW_PLACE } from '@idx/protocol/config';
import type { AtomicIo } from '../atomic-write';
import { parseWindowRoster, readWindowRoster, writeWindowRoster, type WindowRosterEntry } from './window-roster';

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const entry = (id: string): WindowRosterEntry => ({
  id,
  role: WINDOW_PLACE.roleMain,
  bounds: { x: 10, y: 20, width: 800, height: 600 },
  displayId: 1,
  originX: 0,
  originY: 0,
  projectIds: ['p1'],
  activeProjectId: 'p1',
  closed: false,
});

describe('window roster', () => {
  it('round-trips and skips a bad row', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-roster-'));
    dirs.push(dir);
    const f = join(dir, 'roster.json');
    expect(readWindowRoster(f)).toEqual([]);
    writeWindowRoster(f, [entry('w1')]);
    expect(readWindowRoster(f)).toEqual([entry('w1')]);
    expect(parseWindowRoster([entry('w1'), { id: '' }, { nope: true }, entry('w2')])).toEqual([entry('w1'), entry('w2')]);
  });

  it('a crash while replacing the roster leaves the previous windows', () => {
    const f = join(tmpdir(), 'roster.json');
    const files = new Map<string, string>();
    let crash = false;
    const io: AtomicIo = {
      mkdirSync() {},
      writeFileSync(path, data) {
        if (path === f) { files.set(path, '{'); throw new Error('torn'); }
        files.set(path, data);
      },
      renameSync(from, to) {
        if (crash) throw new Error('crash');
        const data = files.get(from);
        if (data === undefined) throw new Error('no tmp');
        files.set(to, data);
      },
    };
    writeWindowRoster(f, [entry('w1')], io);
    expect(files.get(f)).toContain('w1');
    crash = true;
    writeWindowRoster(f, [entry('w9')], io);
    expect(files.get(f)).toContain('w1');
    expect(files.get(f)).not.toContain('w9');
    expect(files.get(f)).not.toBe('{');
  });
});
