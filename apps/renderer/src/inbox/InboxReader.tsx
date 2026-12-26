import { HOME_PAGE } from '@idx/protocol/config-home';
import { WORDS } from '#config';
import { type MouseEvent, type ReactNode, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { ChatView } from '../app/ChatView';
import { ErrorBoundary } from '../app/ErrorBoundary';
import { KeyHint } from '../approval/parts';
import { useShownBranch } from '../composer/ContextStrip';
import { cn } from '../lib/cn';
import { useHeaderSlot } from '../shell/headerSlot';
import { type ChatScope, ChatScopeProvider } from '../store/chatScope';
import { useChatAttention } from '../store/attention';
import { ReadingProvider, useClient, useIdx, useIdxStore } from '../store/context';
import { warmChat } from '../store/chatWarm';
import { Button } from '../ui';
import { stateOf } from '../ui/attentionVisual';
import { BARE_BUTTON, CARD_BUTTON } from '../ui/cardButton';
import { StateBar, StatePill } from '../ui/StatusGlyph';
import { decisionOfTarget, useAnswered } from './answered';
import { rowTitle, usePlace } from './InboxRow';

/**
 * ticket 2035: the picked chat beside the list, whole: its thread, the card of what it waits for and its message box, the same parts as on the chat's
 * own page. Reading here opens no project and moves nothing: the chat is only told it is the one in front (`ReadingProvider`). What opens beside a
 * chat (files, changes, a terminal) opens the chat first.
 */
export function InboxReader({ sessionId, projectId, review, onOpen, onReviewed }: { sessionId: string; projectId: string; /** It is a finished result to judge. */ review: boolean; onOpen(): void; onReviewed(): void }) {
  const client = useClient();
  const store = useIdxStore();
  const title = useIdx((s) => { const x = s.sessions[sessionId]; return x ? rowTitle(x) : ''; });
  useEffect(() => { warmChat(client, store, sessionId); }, [client, store, sessionId]);
  const scope = useMemo<ChatScope>(() => ({ sessionId, focused: true, column: 0, columns: 1, rail: false, reader: true }), [sessionId]);
  const note = (e: MouseEvent): void => {
    const d = decisionOfTarget(e.target);
    if (d) useAnswered.getState().note(sessionId, d, document.querySelector<HTMLElement>(`[data-testid="home-needs-row"][data-session="${CSS.escape(sessionId)}"]`)?.offsetHeight ?? 0);
    else if ((e.target as Element).closest('[data-testid="approval-undo"]')) useAnswered.getState().clear(sessionId);
  };
  return (
    <section aria-label={HOME_PAGE.copy.readerLabel(title)} data-inbox-reader={sessionId} onClickCapture={note} className="flex min-h-0 min-w-0 flex-1 flex-col">
      <SheetHeader><ReaderHead sessionId={sessionId} projectId={projectId} title={title} review={review} onOpen={onOpen} onReviewed={onReviewed} /></SheetHeader>
      <ErrorBoundary label="This chat">
        <ReadingProvider projectId={projectId} sessionId={sessionId}>
          <ChatScopeProvider value={scope}><ChatView /></ChatScopeProvider>
        </ReadingProvider>
      </ErrorBoundary>
    </section>
  );
}

/** Draws into the sheet's one header row, after what the page already drew there; with no header on screen it is a row of its own. */
export function SheetHeader({ children }: { children: ReactNode }) {
  const slot = useHeaderSlot((s) => s.el);
  return slot ? createPortal(children, slot) : <div className="flex h-sheet-header shrink-0 items-center border-b border-separator px-4">{children}</div>;
}

function ReaderHead({ sessionId, projectId, title, review, onOpen, onReviewed }: { sessionId: string; projectId: string; title: string; review: boolean; onOpen(): void; onReviewed(): void }) {
  const state = stateOf(useChatAttention(sessionId));
  const place = usePlace(projectId);
  const branch = useShownBranch(sessionId)?.chip;
  // A finished result says so by its button; the pill is for a chat that waits, works or failed.
  const pill = review || state === 'reply' ? 'quiet' : state;
  return (
    <div data-reader-head className="relative flex min-w-0 flex-1 items-center gap-2 self-stretch pl-4">
      <StateBar state={pill} />
      <StatePill state={pill} iconOnly />
      <div className="flex min-w-0 flex-1 flex-col">
        <h2 data-testid="reader-title" className="chat-title line-clamp-2 wrap-anywhere text-foreground">{title}</h2>
        <span className="-mt-1 truncate py-1 type-caption font-normal! text-subtle-foreground">{[place, branch].filter(Boolean).join(' · ')}</span>
      </div>
      {review ? <Button size="sm" variant="primary" className={cn(BARE_BUTTON, 'app-no-drag')} data-testid="reader-reviewed" onClick={onReviewed}>{WORDS.inbox.markReviewed} <KeyHint keys="e" tone="on-primary" /></Button> : null}
      <Button size="sm" variant="secondary" className={cn(CARD_BUTTON, 'app-no-drag')} data-testid="reader-open" onClick={onOpen}>{WORDS.inbox.openChat} <KeyHint keys="enter" /></Button>
    </div>
  );
}
