import { describe, expect, it } from 'vitest';
import { parseLsofPorts, parsePsResources, readPidResources } from '../src/runwatch/proc-resources.js';

describe('ticket 1792 proc resources', () => {
  it('reads processor and memory per pid from ps, and the listening ports from lsof -Fpn', () => {
    const ps = parsePsResources('  9001   0.3  21504\n  9002  12.5 102400\nnot a row\n');
    expect(ps.get(9001)).toEqual({ cpuPct: 0.3, rssBytes: 21504 * 1024 });
    expect(ps.get(9002)?.cpuPct).toBe(12.5);
    expect(parseLsofPorts('p9001\nf3\nn*:8000\nn[::1]:8000\np9002\nn127.0.0.1:8001\nn127.0.0.1:8001\n')).toEqual(new Map([[9001, [8000]], [9002, [8001]]]));
  });

  it('looks only at the pids it is given: none, invalid or pid 1 means no process call at all', async () => {
    expect(await readPidResources([])).toEqual([]);
    expect(await readPidResources([1, 0, -5, 2.5])).toEqual([]);
  });
});
