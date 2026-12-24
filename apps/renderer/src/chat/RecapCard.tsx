import { AGENT_CHOICE_LABEL, ATTENTION_STATE, RECAP, REOPEN_COST, SIMPLER, TURN } from '#config';
import type { ChatRecap } from '@idx/protocol/schemas';
import type { Session } from '../host/rpc';
import { useEffect, useMemo, useState } from 'react';
import type { Actions } from '../store/actions';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import type { HostClient } from '../host/rpc';
import type { IdxStore } from '../store/store';
import { useLab, useSimpler } from '../store/labs';
import { useTurn } from '../store/useTurn';
import { isBlocker, type TurnInfo } from '../store/turn';
import { formatAge } from '../lib/format';
import { usePrefs } from '../theme/prefs';
import { Tooltip } from '../ui';
import { changedDetail, costHint, handoffMessage, recapLead, recapLines, recapView, shouldShowRecap } from './recap';

/**
 * ticket 705 O1, 1409: where a chat stands, for Details Overview: whose turn it is, then counts and names the chat produced (files, ticket, PR)
 * and its size. It never quotes the person's typing or a reply fragment; the hand-off still carries the quotes. No model is called.
 */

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

/**
 * A chat opened after being idle (Settings ▸ General ▸ Chat recap): how long it had been idle, until anything new happens in it. Read by the
 * recap in Details and by the one line above the message box.
 */
export function useOpenedIdle(sessionId: string): { session: Session | undefined; idleMs: number; show: boolean } {
  const on = usePrefs((p) => p.recapOn);
  const minutes = usePrefs((p) => p.recapMinutes);
  const session = useIdx((s) => s.sessions[sessionId]);
  const hasMessages = useIdx((s) => (s.messages[sessionId]?.length ?? 0) > 0);
  const lastAt = session ? session.lastActivityAt ?? session.lastEventAt : 0;
  // The idle time when the chat was opened, fixed while it stays in front; everything held is tagged with its chat (ticket 1183).
  const [openedFor, setOpenedFor] = useState(() => ({ id: sessionId, at: Date.now(), lastAt }));
  const opened = openedFor.id === sessionId ? openedFor : { id: sessionId, at: Date.now(), lastAt };
  useEffect(() => { if (openedFor.id !== sessionId) setOpenedFor(opened); }, [openedFor.id, sessionId, opened]);
  const idleMs = opened.at - opened.lastAt;
  const show = session !== undefined && session.status !== 'error' && lastAt === opened.lastAt
    && shouldShowRecap({ on, minutes, idleAtOpenMs: idleMs, working: session.status === 'working', hasMessages });
  return { session, idleMs, show };
}

/** Where the chat stands, in Details Overview. */
export function RecapFacts({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const { session, idleMs, show } = useOpenedIdle(sessionId);
  const [factsFor, setFactsFor] = useState<{ id: string; facts: ChatRecap } | null>(null);
  const facts = factsFor?.id === sessionId ? factsFor.facts : null;
  const turn = useTurn(sessionId);
  const lab = useLab(REOPEN_COST.labId);
  const simpler = useSimpler();
  useEffect(() => {
    if (!show || facts) return;
    let live = true;
    client.call('session.recap', { id: sessionId }).then((f) => { if (live && f?.sessionId === sessionId) setFactsFor({ id: sessionId, facts: f }); }, () => undefined);
    return () => { live = false; };
  }, [show, facts, client, sessionId]);
  const view = useMemo(() => (facts ? recapView(facts) : null), [facts]);
  if (!show || !facts || !view || !session) return null;
  const cli = AGENT_CHOICE_LABEL[session.kind === 'shell' ? 'claude' : session.kind];
  const hint = simpler || lab.allows({ projectId: session.projectId }) ? costHint(facts, idleMs, cli) : null;
  const rows = recapLines(view, { changed: changedDetail(facts) });
  const lead = recapLead(recapState(turn, simpler));
  return (
    <section aria-label={C.title} data-recap-card={sessionId} className="flex flex-col pb-3">
      <div className="flex items-baseline gap-2 pb-1">
        <div role="heading" aria-level={3} className="flex-1 type-caption text-muted-foreground">{C.title}</div>
        <span data-recap-idle className="shrink-0 type-caption text-subtle-foreground">{C.idleFor(formatAge(idleMs))}</span>
      </div>
      {lead ? <p data-recap-lead className="type-meta text-foreground">{lead}</p> : null}
      {rows.length > 0 ? (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 type-meta">
          {rows.map((row) => {
            const prUrl = row.id === 'decisions' && view.pr?.url ? view.pr.url : '';
            const tip = prUrl || row.hover || '';
            const dd = <dd className="min-w-0 break-words text-foreground" {...(tip ? { 'aria-description': tip } : {})}>{row.text}</dd>;
            return (
              <div key={row.id} data-recap-row={row.id} className="contents">
                <dt className="text-muted-foreground">{row.label}</dt>
                {tip ? <Tooltip label={tip} describe={false} className="block w-full min-w-0">{dd}</Tooltip> : dd}
              </div>
            );
          })}
        </dl>
      ) : null}
      {/* A size the agent did not report is left out: "not reported" is noise, not a fact to act on. */}
      {hint?.known ? <p data-recap-cost="known" className="type-meta text-muted-foreground">{hint.line}{hint.freshPrimary ? ` ${REOPEN_COST.copy.bigNote}` : ''}</p> : null}
    </section>
  );
}
