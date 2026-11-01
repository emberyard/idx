import { LINE_WHY } from '#config';
import { X } from 'lucide-react';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient } from '../store/context';
import { Button, IconButton } from '../ui';
import type { LineWhy as LineWhyData } from '../host/rpc';

const C = LINE_WHY.copy;
const timeOf = (ts: number): string => new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** A line picked in the Diff panel: which file, which side of the diff and which line number on that side. */
export interface PickedLine { path: string; side: 'new' | 'old'; line: number }

/** The user prompt that opened the turn a Diff summary row closes (the nearest earlier prompt with text), or null. */
export function promptBefore(messages: readonly { id: string; role: string; parentToolUseId?: string | undefined; parts: readonly { type: string; text?: string }[] }[], summaryId: string): string | null {
  const at = messages.findIndex((m) => m.id === summaryId);
  for (let i = at - 1; i >= 0; i -= 1) {
    const m = messages[i]!;
    if (m.role === 'user' && !m.parentToolUseId && m.parts.some((p) => p.type === 'text' && (p.text ?? '').trim() !== '')) return m.id;
  }
  return null;
}

/**
 * ticket 684: "Why did this line change". Read-only: the turn that last changed the picked line (its number, the person's message that
 * began it, the agent's own first sentences, the time) with a link that jumps to it in the chat; or the project's git commit for a
 * line older than the snapshots. Nothing here runs a model or sends anything.
 */
export function LineWhyBar({ sessionId, promptId, picked, onClose }: { sessionId: string; promptId: string; picked: PickedLine; onClose: () => void }) {
  const client = useClient();
  const actions = useActions();
  const why = useAsync(() => client.call('session.lineWhy', { sessionId, messageId: promptId, path: picked.path, side: picked.side, line: picked.line }), [sessionId, promptId, picked.path, picked.side, picked.line]);
  const d: LineWhyData | null | undefined = why.data;
  return (
    <div data-testid="line-why" role="region" aria-label={C.action} className="flex flex-col gap-1 border-t border-border bg-popover px-3 py-2 text-xs">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate font-medium">{C.action} <span className="font-mono font-normal text-muted-foreground">{picked.path.split('/').at(-1)}:{picked.line}</span></p>
        <IconButton label={C.close} size="xs" variant="ghost-muted" onClick={onClose}><X /></IconButton>
      </div>
      {picked.side === 'old' ? <p className="text-muted-foreground">{C.oldSide}</p> : null}
      {why.status === 'error' ? <p className="text-error-foreground">{why.error}</p>
        : !d ? <p className="text-muted-foreground">{C.loading}</p>
        : d.kind === 'turn' && d.turn ? (
          <div className="flex flex-col gap-0.5">
            <p data-testid="line-why-turn"><span className="font-medium">{d.turn.chat ? C.otherChat(d.turn.chat) : C.turn(d.turn.number)}</span><span className="text-muted-foreground"> · {timeOf(d.turn.ts)}</span></p>
            <p className="text-muted-foreground"><span>{C.asked}: </span><span className="text-foreground">“{d.turn.prompt}”</span></p>
            {d.turn.explanation ? <p className="text-muted-foreground"><span>{C.said}: </span><span className="text-foreground">{d.turn.explanation}</span></p> : null}
            <div>
              <Button size="xs" variant="ghost" data-testid="line-why-jump" onClick={() => void actions.revealMessage({ projectId: d.turn!.projectId, sessionId: d.turn!.sessionId, messageId: d.turn!.messageId, ts: d.turn!.ts })}>{C.jump}</Button>
            </div>
          </div>
        )
        : d.kind === 'outside' && d.at !== null ? <p data-testid="line-why-outside">{C.outside(timeOf(d.at))}</p>
        : d.kind === 'committed' && d.commit ? <p data-testid="line-why-commit">{C.committed(d.commit.author, new Date(d.commit.date).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }), d.commit.summary)}</p>
        : d.kind === 'uncommitted' ? <p>{C.uncommitted}</p>
        : d.kind === 'off' ? <p className="text-muted-foreground">{C.unavailable}</p>
        : <p className="text-muted-foreground">{C.unknown}</p>}
    </div>
  );
}
