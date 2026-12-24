import { CHANGED_FILES, SNAPSHOTS } from '#config';
import { REVIEW } from '@idx/protocol/config-review';
import { ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { DiffCounts } from '../ship/DiffCounts';
import { useShipState } from '../ship/ShipParts';
import { markUndone } from '../ship/shipStore';
import { UndoTurn } from '../ship/UndoTurn';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { Button, FileIcon, IconButton, Popover, toast } from '../ui';
import { isInsideProject, projectRelative } from './paths';
import type { Answer } from './timeline';
import { ChangedRow, type CardFile } from './TurnEndCard';

const C = REVIEW.copy;
const HOVER_OPEN_MS = 250;
const HOVER_CLOSE_MS = 150;

/**
 * Ticket 1798: what a reply changed, as one quiet chip on its action row (it replaced the big card). Click opens Changes. Hover, or the small arrow, lists the
 * files (outside-the-project ones under their own label, each row with the same right-click menu as everywhere) and holds Discard changes with its existing
 * confirm. The commit and pull request line stays a separate row.
 */
export function ChangedChip({ sessionId, changed }: { sessionId: string; changed: NonNullable<Answer['changed']> }) {
  const actions = useActions();
  const client = useClient();
  const { messageId, files, diff } = changed;
  const root = useIdx((s) => s.projects[s.sessions[sessionId]?.projectId ?? s.activeProjectId ?? '']?.path ?? '');
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId ?? null);
  const working = useIdx((s) => { const st = s.sessions[sessionId]?.status; return st === 'working' || st === 'needs_you'; });
  const snaps = useLab(SNAPSHOTS.labId).allows({ projectId });
  const ship = useShipState(sessionId, { ask: false });
  const undone = ship.ui.undone[messageId] ?? null;
  const revertedSet = new Set(ship.ui.reverted[messageId] ?? []);
  const [open, setOpen] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  // ticket 1934: the pointer leaving never closes over an open Discard confirm (its ticks would be lost). Esc, an outside click and Cancel still close.
  const later = (to: boolean, ms: number): void => { clearTimeout(timer.current); if (!to && undoOpen) return; timer.current = setTimeout(() => setOpen(to), ms); };
  const keep = (): void => clearTimeout(timer.current);

  const add = files.reduce((n, f) => n + f.add, 0);
  const del = files.reduce((n, f) => n + f.del, 0);
  const isOutside = (f: CardFile): boolean => root !== '' && !isInsideProject(root, f.path);
  const inside = files.filter((f) => !isOutside(f));
  const outside = files.filter(isOutside);
  const row = (f: CardFile) => { const rel = projectRelative(root, f.path); return <ChangedRow key={f.path} showCounts={files.length > 1} file={f} rel={rel} sessionId={sessionId} messageId={messageId} diffAvailable={diff} reverted={f.reverted === true || revertedSet.has(rel) || revertedSet.has(f.path)} />; };
  const undoTheUndo = (): void => {
    if (!undone?.undoId) { markUndone(sessionId, messageId, null); return; }
    void client.call('session.snapshotUndo', { sessionId, messageId, undoId: undone.undoId }).then(() => markUndone(sessionId, messageId, null), (e: unknown) => toast({ title: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  const first = files[0] ? projectRelative(root, files[0].path).split('/').pop() ?? '' : '';

  return (
    <span ref={anchor} data-testid="changed-chip" data-files={files.length} className="relative inline-flex shrink-0 items-center"
      onMouseEnter={() => later(true, HOVER_OPEN_MS)} onMouseLeave={() => later(false, HOVER_CLOSE_MS)}>
      <Button size="sm" variant="quiet" data-testid="changed-chip-open" aria-label={C.answerChip.aria(files.length)} className="font-normal text-muted-foreground"
        onClick={() => actions.openDiff({ sessionId, messageId })}>
        <FileIcon name={first} />
        <span>{C.answerChip.files(files.length)}</span>
        {undone ? null : <DiffCounts add={add} del={del} />}
      </Button>
      <IconButton size="sm" variant="quiet" data-testid="changed-chip-toggle" label={C.answerChip.listToggle} aria-expanded={open} onClick={() => { clearTimeout(timer.current); setOpen((v) => !v); }}><ChevronDown /></IconButton>
      <Popover open={open} onOpenChange={setOpen} anchorRef={anchor} label={C.answerChip.listLabel} side="bottom" align="start" focus="stay" className="w-[min(32rem,90vw)] p-1">
        <div data-testid="changed-chip-list" onMouseEnter={keep} onMouseLeave={() => later(false, HOVER_CLOSE_MS)}>
          <ul>
            {inside.map(row)}
            {outside.length > 0 ? <li role="presentation" data-outside data-testid="changed-chip-outside" className="px-2 pt-2 pb-0.5 text-xs font-medium text-muted-foreground">{CHANGED_FILES.outside}</li> : null}
            {outside.map(row)}
          </ul>
          {undone ? (
            <div className="flex items-center gap-2 border-t border-border px-2 pt-1 type-meta text-muted-foreground">
              <span data-testid="changed-chip-undone" className="min-w-0 flex-1 truncate">{C.answerChip.undone(undone.files)}</span>
              <Button size="sm" variant="quiet" data-testid="changed-chip-undo-the-undo" onClick={undoTheUndo}>{C.card.undoTheUndo}</Button>
            </div>
          ) : snaps ? (
            <div className={cn('border-t border-border px-2 pt-1', undoOpen && 'pb-2')}>
              <Button size="sm" variant="quiet" data-testid="turn-end-undo" disabled={working} aria-expanded={undoOpen} {...(working ? { 'aria-description': SNAPSHOTS.copy.working } : {})}
                onClick={() => setUndoOpen((v) => !v)}>{C.card.discard}</Button>
              {undoOpen ? <UndoTurn sessionId={sessionId} messageId={messageId} onClose={() => setUndoOpen(false)} /> : null}
            </div>
          ) : null}
        </div>
      </Popover>
    </span>
  );
}
