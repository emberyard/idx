import { REVIEW } from '@idx/protocol/config-review';
import { Ellipsis } from 'lucide-react';
import { useState } from 'react';
import type { ReviewComment } from '../host/rpc';
import { Button, DropdownMenu, IconButton } from '../ui';

const C = REVIEW.copy;

/** The exact message the host sends for these drafts (spec 4.3), built with the one builder the host uses. */
export const messageFor = (drafts: readonly ReviewComment[]): string => C.commentsMessage(drafts.map((d) => ({
  path: d.path, line: d.line, endLine: d.endLine, quoted: d.lineText, text: d.text, ...(d.side === 'old' ? { removed: true } : {}),
})));

/**
 * The bar under the diff while drafts exist: "3 comments ready", Discard, Send to agent (rightmost). Shared by every scope and file of
 * the chat. Nothing reaches the agent until Send is pressed; Send now is in the menu.
 */
export function PendingComments({ drafts, busy, onDiscard, onSend }: { drafts: readonly ReviewComment[]; busy: boolean; onDiscard: () => void; onSend: (delivery: 'queue' | 'now') => void }) {
  const [preview, setPreview] = useState(false);
  const [asking, setAsking] = useState(false);
  if (drafts.length === 0) return null;
  return (
    <div data-testid="pending-comments" className="flex shrink-0 flex-col border-t border-border bg-card">
      {preview ? (
        <div className="flex max-h-48 flex-col gap-1 overflow-y-auto border-b border-border px-3 py-2">
          <span className="group-label text-muted-foreground">{C.whatAgentGets}</span>
          <pre data-testid="pending-preview" className="type-code whitespace-pre-wrap break-words text-foreground">{messageFor(drafts)}</pre>
        </div>
      ) : null}
      <div className="flex h-10 items-center gap-2 px-3">
        <span data-testid="pending-count" className="type-ui text-foreground">{C.commentsReady(drafts.length)}</span>
        <DropdownMenu label="More" align="start" entries={[
          { kind: 'item', id: 'send-now', label: C.sendNow, onSelect: () => onSend('now') },
          { kind: 'item', id: 'preview', label: preview ? 'Hide what the agent gets' : C.whatAgentGets, onSelect: () => setPreview((p) => !p) },
        ]} trigger={(p) => <IconButton {...p} label="More ways to send" size="xs" variant="ghost-muted"><Ellipsis /></IconButton>} />
        <span className="flex-1" />
        {asking ? (
          <>
            <span className="type-meta text-foreground">{`Discard ${drafts.length}?`}</span>
            <Button size="xs" variant="ghost" onClick={() => setAsking(false)}>Keep</Button>
            <Button size="xs" variant="outline" data-testid="pending-discard-confirm" onClick={() => { setAsking(false); onDiscard(); }}>{C.discard}</Button>
          </>
        ) : (
          <Button size="xs" variant="ghost" data-testid="pending-discard" onClick={() => setAsking(true)}>{C.discard}</Button>
        )}
        <Button size="xs" variant="primary" data-testid="pending-send" loading={busy} onClick={() => onSend('queue')}>{C.sendToAgent}</Button>
      </div>
    </div>
  );
}
