import { DRAFT_EDIT, DRAFT_STASH } from '#config';
import { Archive, SquarePen } from 'lucide-react';
import type { SavedDraft } from '../store/restoreMemory';
import { Button, Tooltip } from '../ui';
import { decodeBox } from './shellMode';

/** The draft on one line, for the hover when the row is narrower than that line. */
const oneLine = (d: SavedDraft): string => decodeBox(d.text).text.replace(/\s+/g, ' ').trim() || (d.attachments[0]?.name ?? '');

/** The first words of a stashed draft, on one line. */
const preview = (d: SavedDraft): string => {
  const t = oneLine(d);
  return t.length > DRAFT_STASH.previewChars ? `${t.slice(0, DRAFT_STASH.previewChars - 1)}…` : t;
};

/**
 * ticket 358: what Ctrl+S put aside, in one quiet line above the box (never over what is being typed): the newest draft's first words,
 * Bring back, and Drop. Present only while something is stashed.
 */
export function StashNote({ list, onRestore, onDrop }: { list: readonly SavedDraft[]; onRestore: () => void; onDrop: () => void }) {
  const newest = list.at(-1);
  if (!newest) return null;
  const full = oneLine(newest);
  return (
    <div role="status" data-testid="stash-note" className="mb-2 flex items-center gap-2 px-1 text-xs text-muted-foreground">
      <Archive aria-hidden className="size-icon-sm shrink-0" />
      <Tooltip bare describe={false} label={full}><span aria-description={full} className="min-w-0 flex-1 truncate"><span className="font-medium text-foreground">{DRAFT_STASH.copy.count(list.length)}</span> {'·'} {preview(newest)} {'·'} {DRAFT_STASH.copy.hint}</span></Tooltip>
      <Button size="sm" variant="quiet" onClick={onRestore}>{DRAFT_STASH.copy.restore}</Button>
      <Button size="sm" variant="quiet" onClick={onDrop}>{DRAFT_STASH.copy.drop}</Button>
    </div>
  );
}

/** ticket 358: shown while the draft is open in the editor (Ctrl+G): where, and the one way to end it. */
export function EditingNote({ editor, onDone }: { editor: string; onDone: () => void }) {
  return (
    <div role="status" data-testid="editing-note" className="mb-2 flex items-center gap-2 rounded-lg border border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
      <SquarePen aria-hidden className="size-icon-sm shrink-0" />
      <span className="min-w-0 flex-1">{DRAFT_EDIT.copy.banner(editor)}</span>
      <Button size="sm" variant="secondary" onClick={onDone}>{DRAFT_EDIT.copy.done}</Button>
    </div>
  );
}
