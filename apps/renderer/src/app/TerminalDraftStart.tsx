import { AGENT_CHOICE_LABEL, TERMINAL_DRAFT } from '#config';
import { TerminalSquare } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { StartToolbar } from '../composer/pickers/StartToolbar';
import { ContextStrip } from '../composer/ContextStrip';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { draftMemory } from '../store/restoreMemory';
import { decodeBox } from '../composer/shellMode';
import { useActions, useIdx } from '../store/context';
import { agentChoiceOf, canStartInTerminal } from '../store/profiles';
import { SwitchNote } from '../composer/SwitchNote';
import { StartFailure } from '../startfailure/StartFailure';
import { DraftLimit } from '../accounts/LimitReached';
import { setDraftStartFailure, useDraftStartFailure } from '../startfailure/failedStarts';
import { preloadTerminalView } from './lazySurfaces';
import { moveFocus, useFocusRequest } from '../ui/focusPolicy';
import { Truncate } from '../ui';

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
  const [busy, setBusy] = useState(false);
  const startRef = useRef<HTMLButtonElement>(null);
  const failure = useDraftStartFailure((s) => s.message);
  const width = useReadingWidth();
  // ticket 2003: words typed before Terminal was picked are not sent to it: the card says where they are. The box that leaves
  // parks them in the store, which also redraws this; the saved copy covers a card that opened with no box before it.
  const draftKey = useIdx((s) => s.activeProjectId ?? '');
  const parked = useIdx((s) => s.composerDrafts[s.activeProjectId ?? '']);
  const saved = draftMemory.get(draftKey);
  const words = decodeBox(parked ?? saved?.text ?? '').text.replace(/\s+/g, ' ').trim();
  const hint = words ? TERMINAL_DRAFT.copy.keptWords(words) : saved?.attachments.length ? TERMINAL_DRAFT.copy.keptFiles : TERMINAL_DRAFT.copy.hint(cli);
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
    <>
    {/* ticket 1954: a used-up account says so here too, as it does above the message box. */}
    <DraftLimit />
    <div data-testid="terminal-draft" className={cn('mx-auto flex w-full flex-col px-gutter pb-4 text-left', width)}>
      <div className="composer-surface flex flex-col">
        {/* One line, as tall as the empty message box, so the box and the line under it stay where they were when Chat | Terminal is switched. */}
        <div className="flex h-[calc(var(--idx-size-spacing)*10.5)] items-center gap-2 ps-5.5 pe-3.5 pt-4">
          <TerminalSquare aria-hidden className="size-icon shrink-0" />
          <p className="shrink-0 text-read font-medium text-foreground">{TERMINAL_DRAFT.copy.title}</p>
          <Truncate className="min-w-0 type-meta text-muted-foreground" text={hint} />
        </div>
        <StartToolbar onOpen={start} busy={busy} openRef={startRef} testId="terminal-draft-start" label={busy ? TERMINAL_DRAFT.copy.starting : undefined} />
      </div>
      <div className="pt-2"><ContextStrip /></div>
      <SwitchNote />
    </div>
    </>
  );
}
