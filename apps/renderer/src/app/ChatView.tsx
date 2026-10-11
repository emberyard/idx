import { JumpToLatest, useFollowLatest } from '../chat/JumpToLatest';
import { usePrependOnly } from '../chat/useHistoryPaging';
import { fullHistory } from '../store/hydrate';
import { SessionHeader } from '../chat/SessionHeader';
import { lastAnswerMarkdown, transcriptMarkdown } from '../chat/transcriptMarkdown';
import { useShortcuts } from '../keys/shortcuts';
import { copyText } from '../lib/clipboard';
import { useSessionActions } from '../store/sessionActions';
import { Transcript } from '../chat/Transcript';
import { Composer } from '../composer/Composer';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { HomeHero } from '../home/HomeHero';
import { HomeRecents, type HomeRecentsHandle } from '../home/HomeRecents';
import { selectActiveSessionId } from '../store/selectors';
import { EMPTY_MESSAGES, EMPTY_PERMISSIONS } from '../store/store';
import { useEffect, useRef, useState } from 'react';
import { FindBar } from '../chat/FindBar';
import { ErrorBoundary } from './ErrorBoundary';
import { NewChatHero } from './NewChatHero';
import { useEmptyChat } from './useEmptyChat';

export function ChatView() {
  const projectId = useIdx((s) => s.activeProjectId);
  const project = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId] : undefined));
  const sessionId = useIdx(selectActiveSessionId);
  const empty = useEmptyChat(sessionId);
  const actions = useActions();
  const scroller = useRef<HTMLDivElement>(null);
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const pending = useIdx((s) => (sessionId ? s.permissions[sessionId] ?? EMPTY_PERMISSIONS : EMPTY_PERMISSIONS));
  const working = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status === 'working' : false));
  const sessionTitle = useIdx((s) => (sessionId ? s.sessions[sessionId]?.title ?? '' : ''));
  // A history page prepended on scroll-up is not new output: it never lights the Latest pill.
  const olderOnly = usePrependOnly(messages);
  const follow = useFollowLatest(scroller, [messages, pending, empty], sessionId, working, olderOnly);
  const client = useClient();
  const store = useIdxStore();
  const sa = useSessionActions();
  // Session keys from the shortcut table (⌘⇧D/C/M/L); rename (⌘⇧E) is bound by the session header.
  useShortcuts({
    'session.fork': () => { if (sessionId) void sa.forkSession(sessionId); },
    'session.archive': () => { if (sessionId) void sa.archiveSession(sessionId); },
    'answer.copy': () => {
      const md = lastAnswerMarkdown(messages);
      if (md) void copyText(md, 'Answer');
    },
    'session.copyTranscript': () => {
      if (sessionId) void fullHistory(client, store, sessionId).then((all) => copyText(transcriptMarkdown(sessionTitle || 'Session', all), 'Transcript'));
    },
    'transcript.jumpLatest': () => follow.jump(),
    // ⌘F again while open re-focuses the field (the bar remounts on the nonce).
    'transcript.find': () => { if (sessionId && !empty) setFind((n) => n + 1); },
  });
  const [find, setFind] = useState(0);
  const [findOpen, setFindOpen] = useState(false);
  useEffect(() => { setFindOpen(find > 0); }, [find]);
  useEffect(() => { setFindOpen(false); }, [sessionId]);
  // Home: no project in front of this window. The cursor waits in the composer, as in a fresh chat.
  const home = !projectId;
  const recents = useRef<HomeRecentsHandle>(null);
  useEffect(() => { if (home) actions.focusComposer(); }, [home, actions]);
  const centred = home || empty;
  // One tree for Home, an empty chat and a chat, so the Composer keeps its draft, attachments and focus when
  // it docks (Home → the new sandbox's transcript too): centred, the space below it grows as much as the
  // space above; a chat docks it. On Home the space below holds the recents.
  return (
    // `@container`: the reading width (`max-w-chat-fluid`) is a share of this column, not of the window.
    <div data-placement={centred ? 'center' : 'dock'} data-home={home || undefined} className="@container flex min-h-0 flex-1 flex-col">
      {centred ? null : <SessionHeader />}
      <div className="relative flex min-h-0 flex-1 basis-0 flex-col">
        {!centred && findOpen ? <FindBar key={find} scope={scroller} version={messages} onClose={() => { setFindOpen(false); actions.focusComposer(); }} /> : null}
        <div ref={scroller} data-transcript-scroller className={cn('min-h-0 flex-1 basis-0 overflow-y-auto', centred && 'flex flex-col justify-end')}>
          {home ? <HomeHero /> : empty ? <NewChatHero project={project} /> : <ErrorBoundary label="The transcript"><Transcript sessionId={sessionId} /></ErrorBoundary>}
          {!centred && follow.showJump ? <JumpToLatest onJump={follow.jump} /> : null}
        </div>
      </div>
      <Composer {...(home ? { onLeave: (dir: 'first' | 'last') => recents.current?.focusEdge(dir) ?? false } : {})} />
      <div data-testid="chat-below" aria-hidden={home ? undefined : true}
        className={cn('transition-dock min-h-0 basis-0', centred ? 'grow' : 'grow-0', home && 'overflow-y-auto')}>
        {home ? <HomeRecents ref={recents} /> : null}
      </div>
    </div>
  );
}
