import { UPDATE_UI } from '#config';
import type { UpdateStatus } from '../host/preload';

export type UpdateTone = 'quiet' | 'busy' | 'ready' | 'error';

const clock = (ms: number | undefined): string | undefined =>
  ms === undefined ? undefined : new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** ticket 226: the one sentence for an update state. The sidebar footer and Settings ▸ About both read it, so they cannot disagree. */
export function describeUpdate(s: UpdateStatus): { tone: UpdateTone; text: string } {
  switch (s.state) {
    case 'idle': return { tone: 'quiet', text: UPDATE_UI.neverChecked };
    case 'disabled': return { tone: 'quiet', text: UPDATE_UI.disabled };
    case 'checking': return { tone: 'busy', text: UPDATE_UI.checking };
    case 'none': return { tone: 'quiet', text: UPDATE_UI.upToDate(s.version, clock(s.checkedAt)) };
    case 'available': return { tone: 'busy', text: UPDATE_UI.available(s.version, s.replaces) };
    case 'downloading': return { tone: 'busy', text: UPDATE_UI.downloading(s.version, s.percent, s.replaces) };
    case 'error': return { tone: 'error', text: UPDATE_UI.failed(s.version, s.message) };
    case 'ready':
      if (s.checking) return { tone: 'busy', text: UPDATE_UI.readyChecking(s.version) };
      if (s.error !== undefined) return { tone: 'error', text: UPDATE_UI.readyCheckFailed(s.version, s.error) };
      return s.skipped ? { tone: 'quiet', text: UPDATE_UI.readySkipped(s.version) } : { tone: 'ready', text: UPDATE_UI.ready(s.version) };
  }
}
