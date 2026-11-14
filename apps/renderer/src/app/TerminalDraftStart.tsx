import { AGENT_CHOICE_LABEL, GEMINI_TERMINAL_START, TERMINAL_DRAFT, TERMINAL_START } from '#config';
import { TerminalSquare } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { CliPicker, ModelPicker, ModePicker } from '../composer/Pickers';
import { EffortPicker } from '../composer/ChatOptionsPickers';
import { useActions, useIdx } from '../store/context';
import { agentChoiceOf, canStartInTerminal } from '../store/profiles';
import { Button } from '../ui';
import { SwitchNote } from '../composer/SwitchNote';
import { StartFailure } from '../startfailure/StartFailure';
import { setDraftStartFailure, useDraftStartFailure } from '../startfailure/failedStarts';
import { preloadTerminalView } from './lazySurfaces';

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
  void preloadTerminalView();
  useEffect(() => () => setDraftStartFailure(null), []);
  useEffect(() => { startRef.current?.focus(); }, [focus]);
  const start = () => {
    if (busy) return;
    setBusy(true);
    void actions.startTerminal().finally(() => setBusy(false));
  };
  // ticket 531: a Start that failed (the CLI is missing, not signed in) shows why and the way out, never only a toast.
  if (failure !== null) return <div data-testid="terminal-draft" className="flex w-full flex-col items-center pb-4"><StartFailure sessionId={null} message={failure} surface="terminal" onRetry={start} retrying={busy} /></div>;
  return (
    <div data-testid="terminal-draft" className="mx-auto flex w-full max-w-chat flex-col items-center gap-2 px-gutter pb-4 text-center">
      <p className="flex items-center gap-2 text-sm font-medium text-foreground"><TerminalSquare aria-hidden className="size-icon" />{TERMINAL_DRAFT.copy.title}</p>
      <p className="text-xs text-muted-foreground">{TERMINAL_DRAFT.copy.hint(cli)}</p>
      <SwitchNote />
      <div className="flex flex-wrap items-center justify-center gap-2">
        {/* ticket 472: the same order as the composer: CLI, Model, Effort, Mode. A CLI without a terminal chat is listed as chat view only. */}
        <CliPicker terminalStart />
        <ModelPicker />
        <EffortPicker />
        <ModePicker />
        <Button ref={startRef} size="sm" data-testid="terminal-draft-start" disabled={busy} onClick={start}>{busy ? TERMINAL_DRAFT.copy.starting : TERMINAL_DRAFT.copy.start}</Button>
      </div>
      <p data-testid="terminal-draft-trust" className="max-w-prose text-xs text-muted-foreground">{TERMINAL_START.copy.trustNote}</p>
      {hasGemini ? <p data-testid="terminal-draft-gemini" className="max-w-prose text-xs text-muted-foreground">{GEMINI_TERMINAL_START.card}</p> : null}
      <Button size="sm" variant="quiet" onClick={() => actions.switchDraftToChat()}>{TERMINAL_DRAFT.copy.useChat}</Button>
    </div>
  );
}
