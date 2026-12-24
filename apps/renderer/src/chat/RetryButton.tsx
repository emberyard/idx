import { SNAPSHOTS } from '#config';
import { REVIEW } from '@idx/protocol/config-review';
import { RefreshCw } from 'lucide-react';
import { useRef } from 'react';
import { errorMessage } from '../lib/useAsync';
import { markUndone, useShipUi } from '../ship/shipStore';
import { useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { useSessionActions } from '../store/sessionActions';
import { DropdownMenu, IconButton, toast, Tooltip } from '../ui';

const C = REVIEW.copy.retry;

/**
 * Retry under a reply. ticket 1934: when the reply changed files, a second run would work on top of them, so the person is asked first:
 * put them back and retry, or retry as they are. Files are put back only when every one of them safely can be; else nothing is changed or sent.
 */
export function RetryButton({ sessionId, promptId, changedId, working }: { sessionId: string; promptId: string; /** The reply's changed-files row; null = it changed none. */ changedId: string | null; working: boolean }) {
  const sa = useSessionActions();
  const client = useClient();
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? null);
  const snaps = useLab(SNAPSHOTS.labId).allows({ projectId });
  const undone = useShipUi(sessionId).undone;
  const busy = useRef(false);
  const retry = (): void => { void sa.retryPrompt(sessionId, promptId); };
  const files = changedId !== null && undone[changedId] === undefined ? changedId : null;
  const word = working ? 'Retry (wait for this reply to end)' : files === null ? 'Retry' : C.keeps;

  const putBackAndRetry = async (messageId: string): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    const blocked = (): void => { toast({ title: C.blocked, tone: 'warning', sessionId }); };
    try {
      const plan = await client.call('session.snapshotPlan', { sessionId, messageId });
      if (!plan.available || plan.files.some((f) => f.status !== 'ready' || f.unsure === true)) { blocked(); return; }
      if (plan.files.length > 0) {
        const paths = plan.files.map((f) => f.path);
        const r = await client.call('session.snapshotRestore', { sessionId, messageId, paths });
        if (r.files > 0) markUndone(sessionId, messageId, { files: r.files, undoId: r.undoId });
        // A file changed between the look and the write: say so and send nothing.
        if (r.files < paths.length) { blocked(); return; }
        toast({ title: SNAPSHOTS.copy.restored(r.files), tone: 'success', sessionId });
      }
      await sa.retryPrompt(sessionId, promptId);
    } catch (e) {
      toast({ title: errorMessage(e), tone: 'error', sessionId });
    } finally {
      busy.current = false;
    }
  };

  if (files === null || !snaps || working) {
    return (
      <Tooltip side="bottom" label={word}>
        <IconButton label="Retry" size="sm" variant="quiet" disabled={working} onClick={retry}><RefreshCw /></IconButton>
      </Tooltip>
    );
  }
  return (
    <DropdownMenu label="Retry" align="start" entries={[
      { kind: 'item', id: 'retry-back', label: C.back, onSelect: () => void putBackAndRetry(files) },
      { kind: 'item', id: 'retry-as-is', label: C.asIs, onSelect: retry },
    ]} trigger={(p) => <Tooltip side="bottom" label={word}><IconButton {...p} label="Retry" size="sm" variant="quiet"><RefreshCw /></IconButton></Tooltip>} />
  );
}
