import type { RefObject } from 'react';
import { CHAT_ACTIONS, CHAT_ID_CARD } from '#config';
import { Button, Popover } from '../ui';

/**
 * ticket 1708: the card under the chat title. It shows the chat ID and (when the chat has one) the resume command, each with a Copy button, and
 * a Rename row. The copies are the same ops as the ⋯ menu and the sidebar row (`copyId`, `copyResume`); Esc closes it and focus goes back to the title.
 */
export function ChatIdCard({ open, onOpenChange, anchorRef, sessionId, resume, onCopyId, onCopyResume, onRename }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: RefObject<HTMLElement | null>;
  sessionId: string;
  resume: string | null;
  onCopyId: () => void;
  onCopyResume: () => void;
  onRename: () => void;
}) {
  const row = (testid: string, label: string, value: string, action: string, onCopy: () => void) => (
    <div data-testid={testid} className="flex min-w-0 items-center gap-2">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <code className="min-w-0 flex-1 select-text truncate font-mono text-xs" title={value}>{value}</code>
      <Button size="sm" variant="quiet" aria-label={action} data-testid={`${testid}-copy`} onClick={() => { onCopy(); }}>{CHAT_ID_CARD.copy}</Button>
    </div>
  );
  return (
    <Popover open={open} onOpenChange={onOpenChange} anchorRef={anchorRef} label={CHAT_ID_CARD.label} className="flex w-96 max-w-[90vw] flex-col gap-2 p-3 text-sm">
      <div data-testid="chat-id-card" className="flex min-w-0 flex-col gap-2">
        {row('chat-id-row', CHAT_ID_CARD.idLabel, sessionId, CHAT_ACTIONS.copyId.label, onCopyId)}
        {resume ? row('chat-resume-row', CHAT_ID_CARD.resumeLabel, resume, CHAT_ACTIONS.copyResume.label, onCopyResume) : null}
        <div className="flex justify-end">
          <Button size="sm" variant="quiet" data-testid="chat-id-rename" onClick={() => { onOpenChange(false); onRename(); }}>{CHAT_ID_CARD.rename}</Button>
        </div>
      </div>
    </Popover>
  );
}
