import { ANTIGRAVITY, CLI_SWITCH, GEMINI, RENDERER, SEND_LATENCY } from '#config';
import { Orbit } from 'lucide-react';
import { useEffect, useState } from 'react';
import { preload } from '../host/preload';
import { useActions, useClient, useIdx } from '../store/context';
import { isAntigravity } from '../store/profiles';
import { LazySlot, LazyTerminalView, preloadTerminalView } from '../app/lazySurfaces';
import { Button, TextLink } from '../ui';
import { StartFailure } from '../startfailure/StartFailure';
import { markWorking, setDraftStartFailure, useDraftStartFailure } from '../startfailure/failedStarts';
import { CliPicker, ModePicker } from '../composer/Pickers';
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
  const text = decodeBox(parked ?? saved?.text ?? '').text.trim();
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
  <TextLink onClick={() => void preload().openExternal(ANTIGRAVITY.faqUrl)}>{ANTIGRAVITY.copy.faqLink}</TextLink>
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
    client.call('session.resume', { sessionId }).catch((e: unknown) => setResumeError(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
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
          {lastError ? <p className="text-xs text-danger-text">{lastError}</p> : null}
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
  return (
    <div data-testid="antigravity-start" data-starting={busy || undefined} className={cn('mx-auto flex w-full flex-col gap-2 px-gutter text-left', width)}>
      <div className="composer-surface flex flex-col rounded-xl">
        <div className="flex flex-col gap-1 px-4 pb-1 pt-4">
          <p className="flex items-center gap-2 card-title" title={ANTIGRAVITY.copy.boundary}><Orbit aria-hidden className="size-icon text-muted-foreground" />{ANTIGRAVITY.copy.agentLabel}</p>
          <p className="type-ui text-muted-foreground">{ANTIGRAVITY.copy.explain}</p>
        </div>
        {kept ? (
          <div data-testid="antigravity-kept-draft" className="mx-4 mt-2 flex flex-col gap-0.5 rounded-lg border border-border bg-muted px-3 py-2 text-left type-meta">
            <span className="font-medium text-foreground">{CLI_SWITCH.antigravityDraft.heading}{kept.attachments > 0 ? ` · ${CLI_SWITCH.antigravityDraft.attachments(kept.attachments)}` : ''}</span>
            {kept.text ? <span className="line-clamp-2 break-words text-muted-foreground">{kept.text.slice(0, CLI_SWITCH.antigravityDraft.previewChars)}</span> : null}
            <span className="text-muted-foreground">{CLI_SWITCH.antigravityDraft.hint}</span>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2 px-3 pb-3 pt-3">
          <CliPicker terminalStart />
          <ModePicker />
          <span className="flex-1" />
          <Button disabled={busy} onClick={start}>Open Antigravity</Button>
        </div>
        {account ? (
          <div data-testid="antigravity-chat-switch" className="border-t border-border px-4 py-3">
            <AgyPersonalChatToggle account={account} tone="card" onChanged={() => void actions.refreshProfiles()} />
          </div>
        ) : null}
      </div>
      {/* ticket 663: the click shows at once; the terminal follows when agy has started. */}
      {busy ? <p role="status" className="px-1 type-meta text-muted-foreground">{SEND_LATENCY.copy.startingAntigravity}</p> : null}
      <p className="px-1 type-meta text-muted-foreground">{ANTIGRAVITY.copy.noRotation} <FaqLink /></p>
    </div>
  );
}
