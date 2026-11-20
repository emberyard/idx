import { GLOSSARY, stopIsRetryable } from '#config';
import { STATUS_RULE, statusIdForSession } from '@idx/tokens';
import type { Session } from '../host/rpc';
import type { GlyphKind } from '../ui';

/**
 * `unread` (ticket 416): a finished turn shows the check only until the chat has been in front of a focused window (the host's `done`
 * attention item); after that the row is calm (idle). Callers that cannot tell pass nothing and keep the check.
 */
export function glyphFor(status: Session['status'], unread = true, detail?: string | null): { kind: GlyphKind; label: string; hollow?: boolean } {
  const id = statusIdForSession(status, status === 'error' && !!detail && stopIsRetryable(detail));
  switch (status) {
    case 'needs_you': return { kind: 'approval', label: STATUS_RULE.waiting.label };
    case 'working': return { kind: 'working', label: STATUS_RULE.running.label };
    case 'error': return id === 'stopped'
      ? { kind: 'idle', label: STATUS_RULE.stopped.label, hollow: true }
      : { kind: 'error', label: STATUS_RULE.failed.label };
    case 'done': return unread ? { kind: 'done', label: STATUS_RULE.done.label } : { kind: 'idle', label: GLOSSARY.status.idle };
    default: return { kind: 'idle', label: GLOSSARY.status.idle };
  }
}
