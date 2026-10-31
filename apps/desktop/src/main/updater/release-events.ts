import type { UpdateStatus } from '../../shared/bridge';

/** What the Diagnostics "Releases and updates" card records (IDX-732 P5). */
export type ReleaseEvent = { kind: 'found' | 'ready' | 'restart' | 'failed'; version: string; detail?: string };

/**
 * IDX-732 P5: the update steps worth keeping, read off the updater's status stream: an update found (it starts downloading), downloaded
 * (ready), a restart asked (installing) and a failed download. Each step is reported once per version; the same status repeated
 * (progress ticks, a re-check of a ready update) reports nothing.
 */
export class ReleaseEventTap {
  private last = '';

  from(s: UpdateStatus): ReleaseEvent | null {
    let ev: ReleaseEvent | null = null;
    if (s.phase === 'available') ev = { kind: 'found', version: s.version };
    else if (s.phase === 'ready') ev = { kind: 'ready', version: s.version };
    else if (s.phase === 'installing') ev = { kind: 'restart', version: s.version };
    else if (s.phase === 'error' && s.version) ev = { kind: 'failed', version: s.version, detail: s.message };
    if (!ev) return null;
    const key = `${ev.kind}:${ev.version}`;
    if (key === this.last) return null;
    this.last = key;
    return ev;
  }
}
