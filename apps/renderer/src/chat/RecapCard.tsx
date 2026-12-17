import { AGENT_CHOICE_LABEL, ATTENTION_STATE, CHAT_ACTIONS, END_OF_TURN, RECAP, REOPEN_COST, SIMPLER, TURN } from '#config';
import type { ChatRecap } from '@idx/protocol/schemas';
import { useEffect, useMemo, useState } from 'react';
import type { Actions } from '../store/actions';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import type { HostClient } from '../host/rpc';
import type { IdxStore } from '../store/store';
import { useLab, useSimpler } from '../store/labs';
import { useSessionActions } from '../store/sessionActions';
import type { TimelineItem } from './timeline';
import type { TurnSummary } from './turnSummary';
import { TurnSummaryParts } from './TurnSummaryCard';
import { useTurn } from '../store/useTurn';
import { isBlocker, type TurnInfo } from '../store/turn';
import { formatAge } from '../lib/format';
import { usePrefs } from '../theme/prefs';
import { Button, Tooltip } from '../ui';
import { changedDetail, costHint, handoffMessage, recapLead, recapLines, recapView, shouldShowRecap } from './recap';

/**
 * ticket 705 O1: "where this chat stands", at the end of the transcript of a chat opened after being idle (Settings ▸ General ▸ Chat recap).
 * ticket 1409: plain facts in one hierarchy: the title with the idle time, one lead line (whose turn it is), then counts and names the chat
 * produced (files changed in this chat, ticket, PR), the size line and the actions. It never quotes the person's typing or a reply
 * fragment (the owner read both as noise); the hand-off still carries the quotes. No model is called. It goes away on Continue, on Done with this, or as soon as anything new happens in the chat.
 */

/** The one filled action of a card: a quiet lifted fill, primary ink, weight 500 (never the accent). */
const MAIN_ACTION = 'bg-overlay-hover text-foreground-strong font-medium hover:bg-overlay-pressed';
const C = RECAP.copy;
const textsParams = (projectId: string | undefined): { projectId?: string } => (projectId ? { projectId } : {});

/** Fresh with hand-off: a New chat draft in the same project on the same account (so the same CLI), with the hand-off text in the box. Nothing is sent. */
export async function startHandoff(actions: Actions, store: IdxStore, sessionId: string, facts: ChatRecap, texts: Readonly<Record<string, string>> = {}): Promise<void> {
  const session = store.getState().sessions[sessionId];
  if (!session) return;
  await actions.newSession();
  if (store.getState().draft.profileId !== session.profileId) actions.setDraftProfile(session.profileId, { remember: false });
  const text = handoffMessage(facts, { id: session.id, title: session.title }, texts);
  // ticket 1497: the first send links the new chat to this one (the header's Linked chip lists both), the same way a fork is linked.
  store.setState((s) => ({
    forkPending: { projectId: session.projectId, parentId: session.id, via: 'handoff' },
    composerPut: { key: session.projectId, text, nonce: (s.composerPut?.nonce ?? 0) + 1 }, composerFocus: s.composerFocus + 1,
  }));
}

/** ticket 1183 (UX-55): Start fresh with notes from anywhere: asks the host for the chat's facts, then opens the hand-off draft. */
export async function startFreshWithNotes(client: HostClient, actions: Actions, store: IdxStore, sessionId: string): Promise<void> {
  const projectId = store.getState().sessions[sessionId]?.projectId;
  const [facts, texts] = await Promise.all([
    client.call('session.recap', { id: sessionId }),
    client.call('defaults.texts', textsParams(projectId)).catch(() => ({})),
  ]);
  await startHandoff(actions, store, sessionId, facts, texts);
}

/** ticket 737 (Simpler layout): the summary of the latest turn, when nothing was sent after it (the recap shows it instead of its own card). */
export function latestSummary(items: readonly TimelineItem[]): { id: string; summary: TurnSummary } | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!;
    if (it.kind === 'user') return null;
    if (it.kind === 'summary') return { id: it.id, summary: it.summary };
  }
  return null;
}

/**
 * ticket 925: the State line in the one status vocabulary (store/needsYou.ts via the turn): Needs you only for a real approval or question,
 * Error for an error, Finished for a finished reply (never "Needs you · Claude finished"); a chat with nothing pending gets no line.
 */
export function recapState(turn: TurnInfo | null | undefined, simpler: boolean): string | null {
  if (!turn) return null;
  if (turn.cause === 'error') return `${ATTENTION_STATE.reasons.error.word} · ${turn.text}`;
  if (isBlocker(turn)) return `${(simpler ? SIMPLER.copy.turnLabel : TURN.label).you} · ${turn.text}`;
  if (turn.cause === 'finished') return RECAP.copy.finished;
  if (turn.turn === 'idle') return null;
  return turn.text;
}

export function RecapCard({ sessionId, summary = null }: { sessionId: string; /** ticket 737: the latest turn's end-of-turn summary (Simpler layout shows it here). */ summary?: { id: string; summary: TurnSummary } | null }) {
  const client = useClient();
  const store = useIdxStore();
  const actions = useActions();
  const on = usePrefs((p) => p.recapOn);
  const minutes = usePrefs((p) => p.recapMinutes);
  const session = useIdx((s) => s.sessions[sessionId]);
  const hasMessages = useIdx((s) => (s.messages[sessionId]?.length ?? 0) > 0);
  const lastAt = session ? session.lastActivityAt ?? session.lastEventAt : 0;
  // The idle time when the chat was opened (this component mounts per chat), fixed for the card's life.
  // ticket 1183 (UX-21): everything the card holds is tagged with the chat it belongs to. A card whose chat is no longer the one in front
  // (a switch that kept this instance, a slow answer arriving late) shows nothing, and the new chat starts from its own open time.
  const [openedFor, setOpenedFor] = useState(() => ({ id: sessionId, at: Date.now(), lastAt }));
  const opened = openedFor.id === sessionId ? openedFor : { id: sessionId, at: Date.now(), lastAt };
  useEffect(() => { if (openedFor.id !== sessionId) setOpenedFor(opened); }, [openedFor.id, sessionId, opened]);
  const idleMs = opened.at - opened.lastAt;
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const dismissed = dismissedFor === sessionId;
  const setDismissed = (v: boolean): void => setDismissedFor(v ? sessionId : null);
  const [factsFor, setFactsFor] = useState<{ id: string; facts: ChatRecap } | null>(null);
  const facts = factsFor?.id === sessionId ? factsFor.facts : null;
  const turn = useTurn(sessionId);
  const lab = useLab(REOPEN_COST.labId);
  // ticket 737 (Simpler layout): one card for where the chat stands: the recap (opened after idle) and the latest end-of-turn summary; the cost line needs no switch.
  const simpler = useSimpler();
  const sessionActions = useSessionActions();
  const [summaryGone, setSummaryGone] = useState<string | null>(null);
  // ticket 1183 (UX-56): a chat that stopped with an error has ONE failure card (the error card at the end of the transcript, with Start fresh / Retry): no second card.
  const show = !dismissed && session !== undefined && session.status !== 'error' && lastAt === opened.lastAt
    && shouldShowRecap({ on, minutes, idleAtOpenMs: idleMs, working: session.status === 'working', hasMessages });
  const turnSummary = simpler && !dismissed && summary && summary.id !== summaryGone && session?.status !== 'working' ? summary : null;
  useEffect(() => {
    if (!show || facts) return;
    let live = true;
    client.call('session.recap', { id: sessionId }).then((f) => { if (live && f?.sessionId === sessionId) setFactsFor({ id: sessionId, facts: f }); }, () => undefined);
    return () => { live = false; };
  }, [show, facts, client, sessionId]);
  const view = useMemo(() => (facts ? recapView(facts) : null), [facts]);
  if (turnSummary && !(show && facts && view && session)) {
    return (
      <section aria-label={END_OF_TURN.copy.title} data-recap-card={sessionId} data-recap-summary-only className="transcript-card border-0 bg-card ring-1 ring-inset ring-separator">
        <div className="flex flex-col gap-2 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <h3 className="flex-1 group-label text-foreground">{END_OF_TURN.copy.title}</h3>
            <Button size="sm" variant="quiet" data-recap-action="hide-summary" onClick={() => setSummaryGone(turnSummary.id)}>{RECAP.copy.continue}</Button>
          </div>
          <TurnSummaryParts summary={turnSummary.summary} />
        </div>
      </section>
    );
  }
  if (!show || !facts || !view || !session) return null;
  const cli = AGENT_CHOICE_LABEL[session.kind === 'shell' ? 'claude' : session.kind];
  const hint = simpler || lab.allows({ projectId: session.projectId }) ? costHint(facts, idleMs, cli) : null;
  const freshFirst = hint?.freshPrimary === true;
  const rows = recapLines(view, { changed: changedDetail(facts) });
  const lead = recapLead(recapState(turn, simpler));
  const fresh = (
    <Tooltip label={C.freshHelp}><Button key="fresh" size="sm" variant="quiet" className={freshFirst ? MAIN_ACTION : undefined} data-recap-action="fresh" 
 onClick={() => { setDismissed(true); void client.call('defaults.texts', textsParams(store.getState().sessions[sessionId]?.projectId)).catch(() => ({})).then((texts) => startHandoff(actions, store, sessionId, facts, texts)); }}>{C.fresh}</Button></Tooltip>
  );
  const cont = (
    <Tooltip label={C.continueHelp}><Button key="continue" size="sm" variant="quiet" className={freshFirst ? undefined : MAIN_ACTION} data-recap-action="continue" 
 onClick={() => { setDismissed(true); actions.focusComposer(); }}>{C.continue}</Button></Tooltip>
  );
  return (
    <section aria-label={C.title} data-recap-card={sessionId} data-recap-fresh-primary={freshFirst || undefined} className="transcript-card border-0 bg-card ring-1 ring-inset ring-separator">
      <div className="flex flex-col gap-2 px-3 py-2.5">
        <div className="flex items-baseline gap-2">
          <h3 className="flex-1 group-label text-foreground">{C.title}</h3>
          <span data-recap-idle className="shrink-0 text-xs text-muted-foreground">{C.idleFor(formatAge(idleMs))}</span>
        </div>
        {lead ? <p data-recap-lead className="text-sm font-medium text-foreground-strong">{lead}</p> : null}
        {rows.length > 0 ? (
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
            {rows.map((row) => {
              const prUrl = row.id === 'decisions' && view.pr?.url ? view.pr.url : '';
              const tip = prUrl || row.hover || '';
              const dd = (
                <dd className="min-w-0 break-words text-foreground" {...(tip ? { 'aria-description': tip } : {})}>{row.text}</dd>
              );
              return (
                <div key={row.id} data-recap-row={row.id} className="contents">
                  <dt className="text-muted-foreground">{row.label}</dt>
                  {tip ? <Tooltip label={tip} describe={false} className="block w-full min-w-0">{dd}</Tooltip> : dd}
                </div>
              );
            })}
          </dl>
        ) : null}
        {turnSummary ? <TurnSummaryParts summary={turnSummary.summary} /> : null}
        {/* A size the CLI did not report is left out: "not reported" under a resume card is noise, not a fact to act on. */}
        {hint?.known ? <p data-recap-cost="known" className="text-xs text-muted-foreground">{hint.line}{freshFirst ? ` ${REOPEN_COST.copy.bigNote}` : ''}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          {freshFirst ? [fresh, cont] : [cont, fresh]}
          <Tooltip label={C.archiveHint}><Button size="sm" variant="quiet" data-recap-action="done" aria-description={C.archiveHint} onClick={() => { setDismissed(true); void sessionActions.archiveSession(session.id); }}>{CHAT_ACTIONS.archive.label}</Button></Tooltip>
        </div>
      </div>
    </section>
  );
}
