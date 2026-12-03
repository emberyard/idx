import type { AttentionReasonId, AttentionStateId } from '#config';
import type { WorkRow } from '../host/rpc';

/**
 * A work item's state in the app's one attention vocabulary, so the mark comes from `lookOf` (ui/attentionVisual.ts) and never from this folder.
 * needs_you keeps its reason (approve, answer, error); stuck reads like the Observer's Stuck; working is running; open and done are quiet.
 */
export function workAttention(row: Pick<WorkRow, 'state' | 'needs'> & { newReply?: boolean }): { state: AttentionStateId; reason: AttentionReasonId | null } {
  switch (row.state) {
    case 'needs_you': return { state: 'needs_you', reason: row.needs === 'error' ? 'error' : row.needs === 'approve' ? 'approve' : 'answer' };
    case 'stuck': return { state: 'needs_you', reason: 'stuck' };
    case 'working': return { state: 'running', reason: null };
    default: return row.newReply ? { state: 'new_reply', reason: null } : { state: 'quiet', reason: null };
  }
}
