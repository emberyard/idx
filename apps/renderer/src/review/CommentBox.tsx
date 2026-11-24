import { DANGER_DIALOGS } from '#config';
import { REVIEW } from '@idx/protocol/config-review';
import { Ellipsis } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import type { ReviewComment } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { Button, DropdownMenu, IconButton, Tooltip, Truncate } from '../ui';
import { useBody } from './ctx';
import type { DraftTarget } from './flatten';
import { VIEW } from './config';

const C = REVIEW.copy;

/** A numbered pin in the gutter: outline while a draft, filled once sent (spec 4.1 and 4.5). */
export function Pin({ comment }: { comment: ReviewComment }) {
  const b = useBody();
  const n = b.pinNumber(comment);
  const sent = comment.state !== 'draft';
  return (
    <Tooltip bare label={comment.text}>
    <button type="button" data-testid="comment-pin" data-state={comment.state} aria-label={`Comment ${n}${sent ? `, ${comment.state}` : ', draft'}`} aria-description={comment.text}
      aria-expanded={b.expandedPins.has(comment.id)} onClick={(e) => { e.stopPropagation(); b.act.togglePin(comment.id); }}
      className={cn('type-caption inline-grid size-icon shrink-0 place-items-center rounded-full tabular-nums focus-ring',
        sent ? (comment.state === 'outdated' ? 'bg-overlay-selected text-muted-selected' : 'bg-primary text-primary-foreground') : 'border border-input text-muted-foreground')}>
      {n}
    </button>
    </Tooltip>
  );
}

/** The textarea under the line(s) being commented. ⌘↵ adds it as a draft, Esc cancels (and asks only when there is text). */
export function CommentBox({ target }: { target: DraftTarget }) {
  const b = useBody();
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const lines = text.split('\n').length;
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => { b.act.draftText(text); }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { b.act.draftLines(lines); }, [lines]); // eslint-disable-line react-hooks/exhaustive-deps
  const add = (): void => { if (text.trim()) b.act.addDraft(target, text.trim()); };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    e.stopPropagation();
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); add(); }
    else if (e.key === 'Escape') { e.preventDefault(); if (text.length > 0) setAsking(true); else b.act.cancelDraft(); }
  };
  const range = target.endLine > target.line ? `lines ${target.line}-${target.endLine}` : `line ${target.line}`;
  return (
    <div data-testid="comment-box" className="flex h-full flex-col gap-2 border-y border-border bg-card px-3 py-2" style={{ width: b.viewportW }}>
      <span className="min-w-0 break-all type-meta text-muted-foreground">{`${target.path}, ${range}${target.side === 'old' ? ' (removed lines)' : ''}`}</span>
      <textarea ref={ref} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} aria-label={C.commentPlaceholder} placeholder={C.commentPlaceholder}
        rows={Math.min(VIEW.draft.maxLines, Math.max(VIEW.draft.minLines, lines))}
        className="type-ui min-h-0 w-full flex-1 resize-none rounded-md border border-input bg-input/40 px-2 py-1 text-foreground placeholder:text-subtle-foreground focus-ring" />
      <div className="flex min-h-control-xs flex-wrap items-center justify-end gap-2">
        {asking ? (
          <>
            <span role="alertdialog" aria-label={C.discardComment} className="type-meta text-foreground">{C.discardComment}</span>
            <Button size="sm" variant="ghost" onClick={() => setAsking(false)}>Keep writing</Button>
            <Button size="sm" variant="secondary" data-testid="comment-discard" onClick={b.act.cancelDraft}>{C.discard}</Button>
          </>
        ) : (
          <>
            <Button size="sm" variant="ghost" data-testid="comment-cancel" onClick={() => { if (text.length > 0) setAsking(true); else b.act.cancelDraft(); }}>{DANGER_DIALOGS.cancel}</Button>
            <Button size="sm" variant="primary" data-testid="comment-add-confirm" disabled={!text.trim()} onClick={add}>{C.commentAdd}</Button>
          </>
        )}
      </div>
    </div>
  );
}

/** A saved comment under its line: the pin, the text, its state, and the pin menu (Resolve / Reopen / Delete). */
export function ThreadRow({ comment }: { comment: ReviewComment }) {
  const b = useBody();
  const state = comment.state;
  const entries = [
    ...(state === 'resolved' ? [{ kind: 'item' as const, id: 'reopen', label: C.reopen, onSelect: () => b.act.commentOp('reopen', comment.id) }]
      : state === 'draft' ? [] : [{ kind: 'item' as const, id: 'resolve', label: C.resolve, onSelect: () => b.act.commentOp('resolve', comment.id) }]),
    { kind: 'item' as const, id: 'delete', label: C.delete, destructive: true, onSelect: () => b.act.commentOp('delete', comment.id) },
  ];
  const word = state === 'sent' ? C.sentAgo(formatAge(Math.max(0, Date.now() - comment.at))) : state === 'outdated' ? C.outdated : state === 'resolved' ? 'Resolved' : null;
  return (
    <div data-testid="comment-thread" data-state={state} className="flex h-full items-center gap-2 border-y border-border bg-card pl-3 pr-2" style={{ width: b.viewportW }}>
      <span className="type-caption inline-grid size-icon shrink-0 place-items-center tabular-nums text-muted-foreground">{b.pinNumber(comment)}</span>
      <Truncate text={comment.text} className={cn('type-ui flex-1', state === 'outdated' || state === 'resolved' ? 'text-muted-foreground' : 'text-foreground')} />
      {word ? <span className="type-caption shrink-0 text-subtle-foreground">{word}</span> : null}
      <DropdownMenu label={`Comment ${b.pinNumber(comment)}`} entries={entries} align="end"
        trigger={(p) => <IconButton {...p} label={`Comment ${b.pinNumber(comment)} menu`} size="xs" variant="quiet"><Ellipsis /></IconButton>} />
    </div>
  );
}
