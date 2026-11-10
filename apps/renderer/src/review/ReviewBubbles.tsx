import { REVIEW } from '@idx/protocol/config-review';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { SentText } from '../chat/SentText';
import { cn } from '../lib/cn';
import { useOpenChanges } from './openChanges';

const C = REVIEW.copy;
const base = (p: string): string => p.slice(p.lastIndexOf('/') + 1);

/** A user message that carries line comments (spec 4.5): "Review comments (3)", one link row per comment, the full text one fold away. */
export function ReviewCommentsBubble({ sessionId, items, text }: { sessionId: string; items: readonly { id: string; path: string; line: number; endLine: number; text: string }[]; text: string }) {
  const open = useOpenChanges();
  const [full, setFull] = useState(false);
  return (
    <div data-testid="review-comments-bubble" className="flex min-w-0 flex-col gap-1">
      <span className="group-label text-muted-foreground">{C.reviewCommentsBubble(items.length)}</span>
      <ul className="flex min-w-0 flex-col">
        {items.map((c) => (
          <li key={c.id} className="min-w-0">
            <button type="button" data-testid="review-comment-link" onClick={() => open({ sessionId, scope: 'chat', path: c.path, line: c.line })}
              className="flex w-full min-w-0 items-baseline gap-2 rounded-sm text-left type-ui hover:bg-overlay-hover focus-ring">
              <span className="shrink-0 type-code-inline text-muted-foreground">{`${base(c.path)}:${c.line}`}</span>
              <span className="min-w-0 truncate text-foreground" title={c.text}>{c.text}</span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" aria-expanded={full} onClick={() => setFull((f) => !f)} className="flex w-fit items-center gap-1 rounded-sm type-meta text-muted-foreground hover:text-foreground focus-ring">
        {full ? <ChevronDown aria-hidden className="size-icon-sm" /> : <ChevronRight aria-hidden className="size-icon-sm" />}{full ? 'Hide the full message' : 'Show the full message'}
      </button>
      {full ? <SentText text={text} muted /> : null}
    </div>
  );
}

/** How many files the note names ("src/a.ts: whole file put back…", "src/b.ts: change 2 of 3 put back…"). */
const filesIn = (note: string): number => new Set([...note.matchAll(/(\S+): (?:whole file|change \d+ of)/g)].map((m) => m[1])).size;

/** The muted line above the owner's message after a revert: "Told the agent: 2 files reverted", opening to the note itself. */
export function AgentNoteLine({ note }: { note: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-testid="agent-note" className="flex min-w-0 max-w-full flex-col items-end gap-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={cn('flex items-center gap-1 rounded-sm type-meta text-muted-foreground hover:text-foreground focus-ring')}>
        {open ? <ChevronDown aria-hidden className="size-icon-sm" /> : <ChevronRight aria-hidden className="size-icon-sm" />}{C.toldTheAgent(Math.max(1, filesIn(note)))}
      </button>
      {open ? <p className="max-w-full rounded-lg border border-border px-3 py-2 type-meta text-muted-foreground">{note}</p> : null}
    </div>
  );
}
