import { describe, expect, it } from 'vitest';
import { describeUpdate } from './updateText';

describe('describeUpdate (IDX-226)', () => {
  it('has a sentence for every state', () => {
    expect(describeUpdate({ state: 'checking' })).toEqual({ tone: 'busy', text: 'Checking for updates…' });
    expect(describeUpdate({ state: 'disabled' }).text).toMatch(/development builds/);
    expect(describeUpdate({ state: 'none', version: '0.1.22', checkedAt: Date.UTC(2026, 9, 14, 12, 0) }).text).toMatch(/^You're up to date \(version 0\.1\.22\), checked .+\.$/);
    expect(describeUpdate({ state: 'downloading', version: '0.1.24', percent: 41 }).text).toBe('Downloading 0.1.24 · 41%');
    expect(describeUpdate({ state: 'downloading', version: '0.1.24', percent: 41, replaces: '0.1.23' }).text).toBe('Newer version 0.1.24 found; downloading · 41%, replacing 0.1.23');
    expect(describeUpdate({ state: 'ready', version: '0.1.24' })).toEqual({ tone: 'ready', text: 'Version 0.1.24 is ready.' });
    expect(describeUpdate({ state: 'ready', version: '0.1.23', skipped: true }).tone).toBe('quiet');
    expect(describeUpdate({ state: 'ready', version: '0.1.23', checking: true }).text).toMatch(/Checking for a newer one/);
    expect(describeUpdate({ state: 'ready', version: '0.1.23', error: 'Offline' })).toEqual({ tone: 'error', text: "Version 0.1.23 is ready. Couldn't check for a newer one: Offline" });
    expect(describeUpdate({ state: 'error', message: 'HTTP 503', version: '0.1.24' }).text).toBe("Couldn't download 0.1.24: HTTP 503");
    expect(describeUpdate({ state: 'error', message: 'Offline' }).text).toBe("Couldn't check for updates: Offline");
  });
});
