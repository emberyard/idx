import { Check, MessageSquareText, RotateCcw, Send, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { ANNOTATE } from '#config';
import type { Annotation } from '../host/rpc';
import { cn } from '../lib/cn';
import { Button, IconButton, Input, Segmented, Tooltip, Truncate } from '../ui';
import type { useAnnotate } from './useAnnotate';

type Ann = ReturnType<typeof useAnnotate>;
const C = ANNOTATE.copy;

const whatOf = (a: Ann): string => {
  const t = a.pick?.target;
  if (!t) return '';
  return t.kind === 'area' ? C.area : `<${t.tag}>`;
};

/**
 * ticket 516: the Annotate bar, docked above the page (a floating popover would sit behind the native page view). Without a pick it only says
 * how to pick; with one it names the target and asks for the note: Ask / Request change send to the chat, Comment saves on this page.
 */
export function BrowserAnnotateBar({ a }: { a: Ann }) {
  const open = a.comments.filter((c) => c.status === 'open').length;
  return (
    <section aria-label={C.action} data-testid="annotate-bar" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-well px-2 py-1.5 text-xs">
      {!a.pick ? (
        <>
          <span className="min-w-0 flex-1 text-muted-foreground">{C.hint}</span>
          {a.comments.length > 0 ? (
            <Button size="sm" variant="quiet" onClick={a.toggleList}>{C.listOpen(open)}</Button>
          ) : null}
          <Button size="sm" variant="quiet" onClick={a.stop}>{C.actionOn}</Button>
        </>
      ) : (
        <>
          {a.pick.target.selector ? (
            <Tooltip label={a.pick.target.selector} className="max-w-full min-w-0 shrink">
              <span data-testid="annotate-target" aria-description={a.pick.target.selector} className="max-w-full shrink-0 truncate type-code text-muted-foreground">{C.picked(whatOf(a))}</span>
            </Tooltip>
          ) : (
            <span data-testid="annotate-target" className="max-w-full shrink-0 truncate type-code text-muted-foreground">{C.picked(whatOf(a))}</span>
          )}
          <Segmented label={C.action} size="xs" value={a.kind} onValueChange={a.setKind}
            options={ANNOTATE.kinds.map((k) => ({ value: k, label: C.kindLabels[k], hint: C.kindHelp[k] }))} />
          <Input autoFocus aria-label={C.kindLabels[a.kind]} className="w-auto min-w-40 flex-1 basis-48" maxLength={ANNOTATE.limits.noteChars} value={a.note}
            placeholder={C.notePlaceholder[a.kind]} onChange={(e) => a.setNote(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void a.submit(); } }} />
          <Button size="sm" disabled={a.busy} onClick={() => void a.submit()}><Send />{a.kind === 'comment' ? C.save : C.send}</Button>
          <Button size="sm" variant="quiet" onClick={a.cancelPick}>{C.cancel}</Button>
        </>
      )}
    </section>
  );
}

const kindWord = (c: Annotation): string => C.kindLabels[c.kind];
const where = (c: Annotation): string => (c.target.kind === 'area' ? C.area : c.target.selector || `<${c.target.tag}>`);

/** ticket 516: the comments saved for this page, open ones first; resolved ones are folded until asked for. */
export function BrowserAnnotateList({ a, onClose }: { a: Ann; onClose: () => void }) {
  const [showResolved, setShowResolved] = useState(false);
  const openOnes = a.comments.filter((c) => c.status === 'open');
  const done = a.comments.filter((c) => c.status === 'resolved');
  const shown = showResolved ? [...openOnes, ...done] : openOnes;
  return (
    <section aria-label={C.listTitle} data-testid="annotate-list" className="flex h-console-drawer shrink-0 flex-col border-t border-border bg-well">
      <div className="flex h-row-slim shrink-0 items-center gap-2 px-2 text-xs">
        <MessageSquareText className="size-icon-sm text-muted-foreground" aria-hidden />
        <span className="font-medium">{C.listTitle}</span>
        <span className="text-muted-foreground">{C.listOpen(openOnes.length)}{done.length > 0 ? `, ${C.listResolved(done.length)}` : ''}</span>
        <div className="flex-1" />
        {done.length > 0 ? (
          <Button size="sm" variant="quiet" aria-pressed={showResolved} onClick={() => setShowResolved((v) => !v)}>{showResolved ? C.hideResolved : C.showResolved}</Button>
        ) : null}
        <Tooltip label={C.close}><IconButton label={C.close} size="xs" variant="quiet" onClick={onClose}><X /></IconButton></Tooltip>
      </div>
      <ol className="min-h-0 flex-1 overflow-auto text-xs">
        {shown.length === 0 ? <li className="px-2 py-1 text-muted-foreground">{C.listEmpty}</li> : shown.map((c) => (
          <li key={c.id} data-annotation={c.id} data-status={c.status} className={cn('flex items-start gap-2 border-b border-border px-2 py-1', c.status === 'resolved' && 'text-muted-foreground')}>
            <div className="min-w-0 flex-1">
              <div className={cn('whitespace-pre-wrap break-words', c.status === 'resolved' && 'line-through')}>{c.note || `(${kindWord(c)})`}</div>
              <Truncate text={`${kindWord(c)} · ${where(c)}`} className="block max-w-full type-code text-muted-foreground" />
            </div>
            <Tooltip label={C.sendAgain}><IconButton label={C.sendAgain} size="xs" variant="quiet" onClick={() => a.resend(c)}><Send /></IconButton></Tooltip>
            {c.status === 'open'
              ? <Tooltip label={C.resolve}><IconButton label={C.resolve} size="xs" variant="quiet" onClick={() => void a.setResolved(c, true)}><Check /></IconButton></Tooltip>
              : <Tooltip label={C.reopen}><IconButton label={C.reopen} size="xs" variant="quiet" onClick={() => void a.setResolved(c, false)}><RotateCcw /></IconButton></Tooltip>}
            <Tooltip label={C.remove}><IconButton label={C.remove} size="xs" variant="quiet" onClick={() => void a.remove(c)}><Trash2 /></IconButton></Tooltip>
          </li>
        ))}
      </ol>
    </section>
  );
}
