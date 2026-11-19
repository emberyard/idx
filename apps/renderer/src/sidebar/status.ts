import { CHAT_PILL, GLOSSARY } from '#config';
import type { Session } from '../host/rpc';
import type { GlyphKind } from '../ui';

/**
 * `unread` (ticket 416): a finished turn shows the check only until the chat has been in front of a focused window (the host's `done`
 * attention item); after that the row is calm (idle). Callers that cannot tell pass nothing and keep the check.
 */
export function glyphFor(status: Session['status'], unread = true): { kind: GlyphKind; label: string } {
  switch (status) {
    case 'needs_you': return { kind: 'approval', label: 'Needs you' };
    case 'working': return { kind: 'working', label: 'Working' };
    case 'error': return { kind: 'error', label: CHAT_PILL.label.error };
    case 'done': return unread ? { kind: 'done', label: 'Finished' } : { kind: 'idle', label: GLOSSARY.status.idle };
    default: return { kind: 'idle', label: GLOSSARY.status.idle };
  }
}
