import { useIdx } from '../store/context';

/** ticket 471 (audit D3): the one line saying what a CLI switch changed in a chat that has not started ("Plan only isn't available in Cursor: using Ask first."). */
export function SwitchNote() {
  const note = useIdx((s) => s.draft.switchNote);
  if (!note) return null;
  return <p role="status" data-testid="switch-note" className="mb-2 px-1 text-xs text-muted-foreground">{note}</p>;
}
