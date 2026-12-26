import type { ReactNode, RefObject } from 'react';
import { CHAT_ACTIONS, CHAT_ID_CARD } from '#config';
import { Button, Popover, Row } from '../ui';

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
  // ticket 1802: kit Rows, label on the left, the value after it, the buttons on ONE line on the right (Rename sits with the ID, not on a line of its own).
  const row = (testid: string, label: string, value: string, action: string, onCopy: () => void, extra?: ReactNode) => (
    <Row size="sm" variant="list" title={label} meta={<code className="select-text type-code">{value}</code>} testId={testid} trailingOnHover={false}
      trailing={<span className="flex shrink-0 items-center gap-1"><Button size="sm" variant="quiet" aria-label={action} data-testid={`${testid}-copy`} onClick={() => { onCopy(); }}>{CHAT_ID_CARD.copy}</Button>{extra}</span>} />
  );
  return (
    <Popover open={open} onOpenChange={onOpenChange} anchorRef={anchorRef} label={CHAT_ID_CARD.label} className="flex w-96 max-w-[90vw] flex-col gap-2 p-3 text-sm">
      <div data-testid="chat-id-card" className="flex min-w-0 flex-col gap-2">
        {row('chat-id-row', CHAT_ID_CARD.idLabel, sessionId, CHAT_ID_CARD.copyIdLabel, onCopyId,
          <Button size="sm" variant="quiet" data-testid="chat-id-rename" onClick={() => { onOpenChange(false); onRename(); }}>{CHAT_ID_CARD.rename}</Button>)}
        {resume ? row('chat-resume-row', CHAT_ID_CARD.resumeLabel, resume, CHAT_ACTIONS.copyResume.label, onCopyResume) : null}
      </div>
    </Popover>
  );
}
