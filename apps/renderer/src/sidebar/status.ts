import type { Session } from '../host/rpc';
import type { GlyphKind } from '../ui';

export function glyphFor(status: Session['status']): { kind: GlyphKind; label: string } {
  switch (status) {
    case 'needs_you': return { kind: 'approval', label: 'Needs you' };
    case 'working': return { kind: 'working', label: 'Working' };
    case 'error': return { kind: 'error', label: 'Error' };
    case 'done': return { kind: 'done', label: 'Finished' };
    default: return { kind: 'idle', label: 'Idle' };
  }
}
