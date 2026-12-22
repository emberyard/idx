import { AGENT_CHOICE_LABEL, GEMINI_TERMINAL_START, TERMINAL_DRAFT, TERMINAL_START } from '#config';
import { TerminalSquare } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { StartToolbar } from '../composer/pickers/StartToolbar';
import { ContextStrip } from '../composer/ContextStrip';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { useActions, useIdx } from '../store/context';
import { agentChoiceOf, canStartInTerminal } from '../store/profiles';
import { Button } from '../ui';
import { SwitchNote } from '../composer/SwitchNote';
import { StartFailure } from '../startfailure/StartFailure';
import { setDraftStartFailure, useDraftStartFailure } from '../startfailure/failedStarts';
import { preloadTerminalView } from './lazySurfaces';
import { moveFocus, useFocusRequest } from '../ui/focusPolicy';

/** ticket 423 / ticket 476: the draft is a blank terminal view (an account whose CLI can start in a terminal, no session yet) rather than the chat composer. */
export function useIsTerminalDraft(sessionId: string | null): boolean {
  return useIdx((s) => sessionId === null && s.activeProjectId !== null && s.draft.surface === 'terminal'
    && canStartInTerminal(s.profiles.find((p) => p.id === s.draft.profileId)));
}

/**
 * ticket 423: where the composer would be on a new Claude chat that opens as the real CLI. Opening this view creates nothing
 * (no session row, no provider session id, no terminal process); Start (or Enter) is the first act that does. Leaving it
 * for another chat or project drops it silently.
 */
export function TerminalDraftStart() {
  const actions = useActions();
  const focus = useIdx((s) => s.composerFocus);
  const cli = useIdx((s) => { const p = s.profiles.find((x) => x.id === s.draft.profileId); return AGENT_CHOICE_LABEL[p ? agentChoiceOf(p) : 'claude']; });
  const hasGemini = useIdx((s) => s.profiles.some((p) => p.provider === 'gemini' && agentChoiceOf(p) === 'gemini'));
  const [busy, setBusy] = useState(false);
  const startRef = useRef<HTMLButtonElement>(null);
  const failure = useDraftStartFailure((s) => s.message);
  const width = useReadingWidth();
  void preloadTerminalView();
  useEffect(() => () => setDraftStartFailure(null), []);
  useEffect(() => { if (focus <= 0) moveFocus(startRef.current); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusRequest(focus, true, () => startRef.current?.focus());
  const start = () => {
    if (busy) return;
    setBusy(true);
    void actions.startTerminal().finally(() => setBusy(false));
  };
  // ticket 531: a Start that failed (the CLI is missing, not signed in) shows why and the way out, never only a toast.
  if (failure !== null) return <div data-testid="terminal-draft" className="flex w-full flex-col items-center pb-4"><StartFailure sessionId={null} message={failure} surface="terminal" onRetry={start} retrying={busy} /></div>;
  // ticket 1707: the same box and the same row as the message box (+, Mode, the four picker words, the mic); "Open in terminal" stands where Send is.
  return (
    <div data-testid="terminal-draft" className={cn('mx-auto flex w-full flex-col px-gutter pb-4 text-left', width)}>
      <ContextStrip sessionId={null} />
      <div className="composer-surface flex flex-col">
        <div className="flex min-h-[calc(var(--idx-size-spacing)*19.5)] flex-col gap-1 ps-6 pe-3.5 pt-5">
          <p className="flex items-center gap-2 text-read font-medium text-foreground"><TerminalSquare aria-hidden className="size-icon" />{TERMINAL_DRAFT.copy.title}</p>
          <p className="type-meta text-muted-foreground">{TERMINAL_DRAFT.copy.hint(cli)}</p>
        </div>
        <StartToolbar onOpen={start} busy={busy} openRef={startRef} testId="terminal-draft-start" label={busy ? TERMINAL_DRAFT.copy.starting : undefined} />
      </div>
      <SwitchNote />
      <p data-testid="terminal-draft-trust" className="px-6 pt-2 type-meta text-muted-foreground">{TERMINAL_START.copy.trustNote}</p>
      {hasGemini ? <p data-testid="terminal-draft-gemini" className="px-6 pt-1 type-meta text-muted-foreground">{GEMINI_TERMINAL_START.card}</p> : null}
      <div className="px-4 pt-1"><Button size="sm" variant="quiet" onClick={() => actions.switchDraftToChat()}>{TERMINAL_DRAFT.copy.useChat}</Button></div>
    </div>
  );
}
