import { describe, expect, it } from 'vitest';
import type { UpdateStatus } from '../../shared/bridge';
import { ReleaseEventTap } from './release-events';

describe('ReleaseEventTap (IDX-732 P5)', () => {
  it('reports found, downloaded, restart and failed once per version; progress ticks and repeats report nothing', () => {
    const t = new ReleaseEventTap();
    const feed = (s: UpdateStatus) => t.from(s);
    expect(feed({ phase: 'checking' })).toBeNull();
    expect(feed({ phase: 'available', version: '0.1.57' })).toEqual({ kind: 'found', version: '0.1.57' });
    expect(feed({ phase: 'downloading', version: '0.1.57', percent: 40 })).toBeNull();
    expect(feed({ phase: 'available', version: '0.1.57' })).toBeNull();
    expect(feed({ phase: 'ready', version: '0.1.57' })).toEqual({ kind: 'ready', version: '0.1.57' });
    expect(feed({ phase: 'ready', version: '0.1.57', checking: true })).toBeNull();
    expect(feed({ phase: 'installing', version: '0.1.57' })).toEqual({ kind: 'restart', version: '0.1.57' });
    expect(feed({ phase: 'error', message: 'Could not reach the update server.', version: '0.1.58' })).toEqual({ kind: 'failed', version: '0.1.58', detail: 'Could not reach the update server.' });
    expect(feed({ phase: 'error', message: 'A check failed' })).toBeNull(); // a failed CHECK names no version: nothing to keep
    expect(feed({ phase: 'current', version: '0.1.57', checkedAt: 1 })).toBeNull();
  });
});
