import { REVIEW } from '@idx/protocol/config-review';
import { Check, ChevronDown, ChevronRight, MessageSquare } from 'lucide-react';
import { type KeyboardEvent, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { Button, VirtualList, type VirtualListHandle } from '../ui';
import { VIEW } from './config';
import type { FileModel } from './flatten';
import { Counts, FileName, StatusLetter } from './HunkHeader';

const C = REVIEW.copy;

export interface FileListProps {
  models: readonly FileModel[];
  /** The file the body is at. */
  current: string | null;
  onPick: (path: string) => void;
  isAccepted: (fm: FileModel) => boolean;
  revertedFiles: ReadonlySet<string>;
  comments: (path: string) => number;
  canRevert: boolean;
  onRevert: (fm: FileModel) => void;
  /** Files changed in the working tree but not by this chat. Collapsed until opened (ticket 1183, UX-42). */
  outside?: readonly FileModel[];
  /** Controlled open state so the diff can hide these files until the group is opened. */
  outsideOpen?: boolean;
  onOutsideOpen?: (open: boolean) => void;
  className?: string;
}

/**
 * Every changed file, 28 px rows in a virtual list. Click scrolls the diff to the file; the arrow keys, Home and End move between rows
 * (Enter opens). Revert lives once per file, on the file's header in the diff (the list only picks a file).
 */
function FileRow({ m, i, active, current, onPick, setActive, p }: {
  m: FileModel; i: number; active: number; current: string | null; onPick: (path: string) => void; setActive: (i: number) => void; p: FileListProps;
}) {
  const accepted = p.isAccepted(m);
  const reverted = p.revertedFiles.has(m.path);
  const n = p.comments(m.path);
  return (
    <div data-testid="changes-file-row" data-path-id={m.path} data-accepted={accepted || undefined} data-reverted={reverted || undefined} data-active={i === active || undefined}
      className={cn('group/row relative flex h-7 items-center gap-2 pl-3 pr-2 text-left transition-quick hover:bg-overlay-hover', (accepted || reverted) && 'text-muted-foreground', current === m.path && 'bg-overlay-selected')}>
      <button type="button" tabIndex={-1} onClick={() => { setActive(i); onPick(m.path); }} aria-label={`Show ${m.path}`} className="absolute inset-0 focus-ring-inset" />
      <StatusLetter status={m.status} />
      <span className="pointer-events-none flex min-w-0 flex-1"><FileName fm={m} /></span>
      {reverted ? <span className="type-caption pointer-events-none shrink-0 text-subtle-foreground">{C.reverted}</span> : null}
      {accepted ? <Check aria-label={C.accepted} className="pointer-events-none size-icon-sm shrink-0 text-muted-foreground" /> : null}
      {n > 0 ? <span className="type-caption pointer-events-none inline-flex shrink-0 items-center gap-0.5 tabular-nums text-muted-foreground"><MessageSquare aria-hidden className="size-icon-sm" />{n}</span> : null}
      {m.kind === 'text' ? <span className="pointer-events-none"><Counts add={m.file.add} del={m.file.del} /></span> : null}
    </div>
  );
}

export function FileList(p: FileListProps) {
  const handle = useRef<VirtualListHandle>(null);
  const [active, setActive] = useState(0);
  const [ownOpen, setOwnOpen] = useState(false);
  const outsideOpen = p.outsideOpen ?? ownOpen;
  const setOutsideOpen = (open: boolean): void => { setOwnOpen(open); p.onOutsideOpen?.(open); };
  const outside = p.outside ?? [];
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const last = p.models.length - 1;
    const to = e.key === 'ArrowDown' ? Math.min(last, active + 1) : e.key === 'ArrowUp' ? Math.max(0, active - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
    if (to !== null) { e.preventDefault(); setActive(to); handle.current?.scrollToIndex(to); }
    else if (e.key === 'Enter' && e.target === e.currentTarget) { const m = p.models[active]; if (m) { e.preventDefault(); p.onPick(m.path); } }
  };
  return (
    <div data-testid="file-list" role="group" aria-label="Changed files" tabIndex={0} onKeyDown={onKeyDown} className={cn('flex min-h-0 flex-col focus-ring-inset', p.className)}>
      <VirtualList<FileModel> items={p.models} rowPx={VIEW.listRow} label="Changed files" role="list" handle={handle} getKey={(m) => m.path} className="flex-1"
        renderRow={(m, i) => <FileRow m={m} i={i} active={active} current={p.current} onPick={p.onPick} setActive={setActive} p={p} />} />
      {outside.length > 0 ? (
        <div data-testid="outside-chat-files">
          <Button variant="quiet" size="sm" aria-expanded={outsideOpen} data-testid="outside-chat-toggle" onClick={() => setOutsideOpen(!outsideOpen)} className="w-full justify-start text-muted-foreground">
            {outsideOpen ? <ChevronDown aria-hidden className="size-icon-sm" /> : <ChevronRight aria-hidden className="size-icon-sm" />}
            {C.notFromChat} ({outside.length})
          </Button>
          {outsideOpen ? outside.map((m, i) => <FileRow key={m.path} m={m} i={p.models.length + i} active={active} current={p.current} onPick={p.onPick} setActive={setActive} p={p} />) : null}
        </div>
      ) : null}
    </div>
  );
}
