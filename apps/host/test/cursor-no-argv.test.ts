import { describe, expect, it } from 'vitest';
import { ChildRegistry, leftoverGroups, type PsRow } from '../src/proc/child-registry.js';

/**
 * IDX-459: the Cursor app runs its own `cursor-agent ... worker start` processes with an API key on the command line. IDX reads the
 * process table only to find groups IDX itself recorded (by pid); it never matches by name alone, never copies a command line,
 * and never writes one to a log or a file.
 */
const KEY = 'crsr_NOT-A-REAL-KEY-0123456789';
const rows: PsRow[] = [
  { pid: 500, pgid: 500, rssKb: 10, command: `/Applications/Cursor.app/x/cursor-agent --api-key ${KEY} worker start` },
  { pid: 600, pgid: 600, rssKb: 10, command: '/h/.local/bin/cursor-agent acp' },
];

describe('process detection never touches or reveals other cursor-agent processes', () => {
  it('only the recorded group is a leftover; the app\'s worker (same name, other pid) is ignored', () => {
    const file = { hostPid: 4_000_001, writtenAt: 1, children: [{ pid: 600, kind: 'cursor', file: '/h/.local/bin/cursor-agent', sessionId: 's', startedAt: 1 }] } as never;
    expect(leftoverGroups(file, rows, 999).map((c) => c.pid)).toEqual([600]);
  });

  it('reaping logs only kind:pid, never a command line', async () => {
    const logs: string[] = [];
    const killed: number[] = [];
    const dir = await import('node:fs').then((fs) => fs.mkdtempSync(`${process.env.TMPDIR ?? '/tmp'}/idx-argv-`));
    const path = `${dir}/children.json`;
    (await import('node:fs')).writeFileSync(path, JSON.stringify({ hostPid: 4_000_001, writtenAt: 1, children: [{ pid: 600, kind: 'cursor', file: '/h/.local/bin/cursor-agent', sessionId: 's', startedAt: 1 }] }));
    const reg = new ChildRegistry({ path, log: (m) => logs.push(m), ps: async () => rows, alive: () => false, kill: async (g) => { killed.push(g); } });
    await reg.reapPrevious();
    expect(killed).toEqual([600]);
    expect(logs.join('\n')).not.toContain(KEY);
    expect(logs.join('\n')).not.toContain('worker start');
    expect(logs.join('\n')).toMatch(/cursor:600/);
    (await import('node:fs')).rmSync(dir, { recursive: true, force: true });
  });
});
