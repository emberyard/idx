import { OUTSIDE_CHATS } from '#config';
import { SquareTerminal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cn } from '../lib/cn';
import { ICON_SLOT, ROW_PAD, ROW_PAD_NESTED } from './geometry';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';

/**
 * ticket 716: one quiet "N started elsewhere" row under the chats of the project in front (like "N snoozed"), shown only when the Labs
 * switch allows this project and the host found chats for its folder that no chat here holds. Click opens the Started elsewhere
 * dialog. It reads on mount, when the switch moves, after a chat is opened or hidden, and when the window regains focus; the host
 * answers from its cache (OUTSIDE_CHATS.cacheMs), so this never scans on every render.
 */
export function StartedElsewhereRow({ projectId, nested }: { projectId: string; nested: boolean }) {
  const client = useClient();
  const actions = useActions();
  const lab = useLab(OUTSIDE_CHATS.labId);
  const allowed = lab.allows({ projectId });
  const rev = useIdx((s) => s.outsideRev);
  const [count, setCount] = useState(0);
  const [focusTick, setFocusTick] = useState(0);
  useEffect(() => {
    const onFocus = () => setFocusTick((n) => n + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
  useEffect(() => {
    if (!allowed) { setCount(0); return; }
    let live = true;
    client.call('outside.list', { projectId }).then((l) => { if (live) setCount(l?.chats.length ?? 0); }, () => { if (live) setCount(0); });
    return () => { live = false; };
  }, [client, projectId, allowed, rev, focusTick]);
  if (!allowed || count === 0) return null;
  return (
    <button type="button" data-started-elsewhere={projectId} title={OUTSIDE_CHATS.copy.rowHint} onClick={() => actions.openImport(projectId)}
      className={cn('flex items-center gap-2 self-start rounded-md pr-2 text-xs text-sidebar-muted-foreground transition-quick hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-ring-inset', nested ? ROW_PAD_NESTED : ROW_PAD)}>
      <span className={ICON_SLOT}><SquareTerminal aria-hidden className="size-icon-status" /></span>
      {OUTSIDE_CHATS.copy.row(count)}
    </button>
  );
}
