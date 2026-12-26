import { errorMessage } from '../lib/useAsync';
import { AGY_CHAT, ANTIGRAVITY, CLI_SWITCH, COMPOSER, GEMINI, RENDERER, SEND_LATENCY, plainChatText } from '#config';
import { plainStop } from '../lib/plainError';
import { Orbit } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { openLink } from '../links/openLink';
import { useActions, useClient, useIdx } from '../store/context';
import { isAntigravity } from '../store/profiles';
import { LazySlot, LazyTerminalView, preloadTerminalView } from '../app/lazySurfaces';
import { Button, Popover, TextLink } from '../ui';
import { StartFailure } from '../startfailure/StartFailure';
import { markWorking, setDraftStartFailure, useDraftStartFailure } from '../startfailure/failedStarts';
import { ModePicker } from '../composer/Pickers';
import { StartToolbar } from '../composer/pickers/StartToolbar';
import { ContextStrip } from '../composer/ContextStrip';
import { decodeBox } from '../composer/shellMode';
import { draftMemory } from '../store/restoreMemory';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { AgyPersonalChatToggle } from './AgyChatSwitch';

/** ticket 471: what the person typed in the blank chat before choosing Antigravity (kept, not sent). Null when there is nothing. */
function useKeptDraft(): { text: string; attachments: number } | null {
  const key = useIdx((s) => s.activeProjectId ?? '');
  const parked = useIdx((s) => s.composerDrafts[key]);
  const saved = draftMemory.get(key);
  const text = plainChatText(decodeBox(parked ?? saved?.text ?? '').text).trim();
  const attachments = saved?.attachments.length ?? 0;
  return text === '' && attachments === 0 ? null : { text, attachments };
}

/** ticket 275: the chat is an Antigravity chat (its account is an Antigravity one). */
export function useIsAntigravityChat(sessionId: string | null): boolean {
  return useIdx((s) => {
    if (!sessionId) return false;
    const sess = s.sessions[sessionId];
    return sess !== undefined && sess.kind === 'gemini' && isAntigravity(s.profiles.find((p) => p.id === sess.profileId));
  });
}

/** ticket 275: the draft's account is an Antigravity one (no chat yet). */
export function useIsAntigravityDraft(sessionId: string | null): boolean {
  return useIdx((s) => sessionId === null && isAntigravity(s.profiles.find((p) => p.id === s.draft.profileId)));
}

const FaqLink = () => (
  <TextLink onClick={() => void openLink(ANTIGRAVITY.faqUrl)}>{ANTIGRAVITY.copy.faqLink}</TextLink>
);

/**
 * ticket 275: an Antigravity chat is the real `agy` in a terminal, full size in the chat column. The user types to it; this
 * view sends nothing. When its process is not running, "Resume in the terminal" runs `agy --conversation <id>` on a click.
 */
export function AntigravityChat({ projectId, sessionId }: { projectId: string; sessionId: string }) {
  const client = useClient();
  const cwd = useIdx((s) => s.projects[projectId]?.path ?? '');
  const live = useIdx((s) => s.live[sessionId] === true);
  const status = useIdx((s) => s.sessions[sessionId]?.status);
  const resumable = useIdx((s) => s.sessions[sessionId]?.providerSessionId !== undefined);
  const lastError = useIdx((s) => s.sessions[sessionId]?.lastError);
  const [busy, setBusy] = useState(false);
  const exited = live && (status === 'done' || status === 'error');
  const [resumeError, setResumeError] = useState<string | null>(null);
  const resume = () => {
    setBusy(true);
    setResumeError(null);
    client.call('session.resume', { sessionId }).catch((e: unknown) => setResumeError(errorMessage(e))).finally(() => setBusy(false));
  };
  const profileId = useIdx((s) => s.sessions[sessionId]?.profileId);
  // ticket 531: a failed start or resume is the shared failure screen (Retry, Choose another CLI, Back, Copy details), never only a toast.
  const failure = (message: string, retry: () => void, retrying: boolean) => <StartFailure sessionId={sessionId} message={message} surface="terminal" canSwitch={false} onRetry={retry} retrying={retrying} />;
  const showTerminal = live;
  void preloadTerminalView();
  return (
    <div data-testid="antigravity-chat" data-live={live || undefined} className="relative flex min-h-0 flex-1 flex-col bg-well">
      {showTerminal ? (
        <div className="relative flex min-h-0 flex-1 flex-col p-3">
          <LazySlot fill label="Loading terminal"><LazyTerminalView key={sessionId} terminalId={`${GEMINI.terminalIdPrefix}${sessionId}`} open={{ projectId, cwd, ...RENDERER.terminalInitial }} visible
            onReady={() => { if (profileId) markWorking({ sessionId, profileId, surface: 'terminal' }); }}
            restart={() => client.call('session.resume', { sessionId })}
            renderFailure={(f) => failure(f.message, f.retry, f.retrying)} /></LazySlot>
        </div>
      ) : resumeError !== null ? (
        <div className="m-auto flex min-h-0 flex-1 items-center">{failure(resumeError, resume, busy)}</div>
      ) : (
        <div className="m-auto flex w-full max-w-md flex-col items-start gap-2 px-gutter text-left">
          <Orbit aria-hidden className="size-6 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">Antigravity is not running</p>
          <p className="text-xs text-muted-foreground">{resumable ? ANTIGRAVITY.copy.resumeHint : 'No conversation was recorded for this chat, so this starts a new one.'}</p>
          {lastError ? <p className="text-xs text-danger-text">{plainStop(lastError)}</p> : null}
          <Button size="sm" variant="secondary" disabled={busy} onClick={resume}>{resumable ? ANTIGRAVITY.copy.resume : 'Open Antigravity in the terminal'}</Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
        <span>{ANTIGRAVITY.copy.typeInTerminal}</span>
        <FaqLink />
        {/* ticket 734: the Mode menu of an Antigravity chat; agy reads the flag when it starts, so the menu says a change waits for the next start or resume. */}
        <ModePicker />
        {exited ? <Button size="sm" variant="ghost" disabled={busy} onClick={resume}>{resumable ? ANTIGRAVITY.copy.resume : 'Open Antigravity again'}</Button> : null}
      </div>
    </div>
  );
}

/**
 * ticket 275: where the composer would be on an Antigravity draft. No prompt box: the app never types into agy. The account
 * picker stays (the account is chosen by hand, per chat); Start opens agy in a terminal.
 */
export function AntigravityStart() {
  const actions = useActions();
  const [busy, setBusy] = useState(false);
  const [pop, setPop] = useState(false);
  const link = useRef<HTMLSpanElement>(null);
  const kept = useKeptDraft();
  const failure = useDraftStartFailure((s) => s.message);
  const width = useReadingWidth();
  const account = useIdx((s) => s.profiles.find((p) => p.id === s.draft.profileId));
  useEffect(() => () => setDraftStartFailure(null), []);
  const start = () => {
    setBusy(true);
    void actions.startAntigravity().finally(() => setBusy(false));
  };
  // ticket 531: a failed start shows why and the way out (Retry, another CLI, Back), never only a toast.
  if (failure !== null) return <div data-testid="antigravity-start" className="flex w-full flex-col items-center pb-4"><StartFailure sessionId={null} message={failure} surface="terminal" canSwitch={false} onRetry={start} retrying={busy} /></div>;
  // ticket 1259 (large display): the start card stands where the message box stands, at its width and in its surface, under the same greeting and
  // above the same Needs you and Recent lists, so the page is one composition and never a lone card in a field. The chat view switch from
  // Settings ▸ Accounts sits on the card itself, with its risk wording, so the person can find it where Antigravity says it opens in a terminal.
  const draftText = kept?.text ?? '';
  return (
    <div data-testid="antigravity-start" data-starting={busy || undefined} className={cn('mx-auto flex w-full flex-col px-gutter text-left', width)}>
      {/* The box keeps the look of the message box; its one action opens the terminal. The draft stays in it. */}
      <div className="composer-surface flex flex-col">
        <p data-testid="antigravity-kept-draft" className={cn('min-h-[calc(var(--idx-size-spacing)*10.5)] break-words ps-5.5 pe-3.5 pt-4 text-read', draftText ? 'text-foreground' : 'text-composer-placeholder')}>
          {draftText ? draftText.slice(0, CLI_SWITCH.antigravityDraft.previewChars) : COMPOSER.placeholderNew}
        </p>
        {/* ticket 1707: the same row as the message box: +, Mode, the four picker words, the mic; "Open in terminal" stands where Send is. */}
        <StartToolbar onOpen={start} busy={busy} />
      </div>
      <div className="pt-2"><ContextStrip view={false} /></div>
      {/* ticket 663: the click shows at once; the terminal follows when agy has started. */}
      {busy ? <p role="status" className="px-6 pt-2 type-meta text-muted-foreground">{SEND_LATENCY.copy.startingAntigravity}</p> : null}
      <p className="px-6 pt-2 type-meta text-muted-foreground">
        {AGY_CHAT.copy.terminalLine}{' '}
        {account ? <span ref={link} className="inline-block"><TextLink data-testid="agy-chat-view-link" onClick={() => setPop(!pop)}>{AGY_CHAT.copy.chatViewLink}</TextLink></span> : null}
      </p>
      {account ? (
        <Popover open={pop} onOpenChange={setPop} anchorRef={link} label={AGY_CHAT.copy.chatViewLink} side="bottom" align="start" className="w-[calc(var(--idx-size-spacing)*100)] max-w-full p-3">
          <div data-testid="antigravity-chat-switch" className="flex flex-col gap-2">
            <AgyPersonalChatToggle account={account} tone="card" onChanged={() => void actions.refreshProfiles()} />
            <p className="type-meta text-muted-foreground">{AGY_CHAT.copy.chatViewRisk} <FaqLink /></p>
            <p className="type-meta text-muted-foreground">{ANTIGRAVITY.copy.noRotation}</p>
          </div>
        </Popover>
      ) : null}
    </div>
  );
}
