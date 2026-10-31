import { AGENT_CHOICE_LABEL, RECAP, REOPEN_COST, TURN } from '#config';
import type { ChatRecap } from '@idx/protocol/schemas';
import { useEffect, useMemo, useState } from 'react';
import type { Actions } from '../store/actions';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import type { IdxStore } from '../store/store';
import { useLab } from '../store/labs';
import { useTurn } from '../store/useTurn';
import { formatAge } from '../lib/format';
import { usePrefs } from '../theme/prefs';
import { parkWithUndo } from '../sidebar/park';
import { Button } from '../ui';
import { costHint, handoffMessage, recapView, shouldShowRecap } from './recap';

/**
 * ticket 705 O1: "where this chat stands", at the end of the transcript of a chat opened after being idle (Settings ▸ General ▸ Chat recap).
 * Quotes only: the person's own first and last asks, the reply's own first lines, counts the CLI reported, the ticket and PR the chat
 * names. No model is called. It goes away on Continue, on Done with this, or as soon as anything new happens in the chat.
 */

const C = RECAP.copy;

/** Fresh with hand-off: a New chat draft in the same project on the same account (so the same CLI), with the hand-off text in the box. Nothing is sent. */
export async function startHandoff(actions: Actions, store: IdxStore, sessionId: string, facts: ChatRecap): Promise<void> {
  const session = store.getState().sessions[sessionId];
  if (!session) return;
  await actions.newSession();
  if (store.getState().draft.profileId !== session.profileId) actions.setDraftProfile(session.profileId, { remember: false });
  const text = handoffMessage(facts, { id: session.id, title: session.title });
  store.setState((s) => ({ composerPut: { key: session.projectId, text, nonce: (s.composerPut?.nonce ?? 0) + 1 }, composerFocus: s.composerFocus + 1 }));
}

export function RecapCard({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const store = useIdxStore();
  const actions = useActions();
  const on = usePrefs((p) => p.recapOn);
  const minutes = usePrefs((p) => p.recapMinutes);
  const session = useIdx((s) => s.sessions[sessionId]);
  const hasMessages = useIdx((s) => (s.messages[sessionId]?.length ?? 0) > 0);
  const lastAt = session ? session.lastActivityAt ?? session.lastEventAt : 0;
  // The idle time when the chat was opened (this component mounts per chat), fixed for the card's life.
  const [opened] = useState(() => ({ at: Date.now(), lastAt }));
  const idleMs = opened.at - opened.lastAt;
  const [dismissed, setDismissed] = useState(false);
  const [facts, setFacts] = useState<ChatRecap | null>(null);
  const turn = useTurn(sessionId);
  const lab = useLab(REOPEN_COST.labId);
  const show = !dismissed && session !== undefined && lastAt === opened.lastAt
    && shouldShowRecap({ on, minutes, idleAtOpenMs: idleMs, working: session.status === 'working', hasMessages });
  useEffect(() => {
    if (!show || facts) return;
    let live = true;
    client.call('session.recap', { id: sessionId }).then((f) => { if (live) setFacts(f); }, () => undefined);
    return () => { live = false; };
  }, [show, facts, client, sessionId]);
  const view = useMemo(() => (facts ? recapView(facts) : null), [facts]);
  if (!show || !facts || !view || !session) return null;
  const cli = AGENT_CHOICE_LABEL[session.kind === 'shell' ? 'claude' : session.kind];
  const hint = lab.allows({ projectId: session.projectId }) ? costHint(facts, idleMs, cli) : null;
  const freshFirst = hint?.freshPrimary === true;
  const rows: Array<[string, string, string | undefined]> = [];
  if (view.started) rows.push(['started', C.started, view.started]);
  if (view.lastAsked) rows.push(['last-asked', C.lastAsked, view.lastAsked]);
  rows.push(['last-reply', C.lastReply, view.lastReply ?? C.noReply]);
  if (view.files) rows.push(['changed', C.changed, view.files]);
  if (turn) rows.push(['state', C.state, `${TURN.label[turn.turn]} · ${turn.text}`]);
  rows.push(['idle', C.idle, formatAge(idleMs)]);
  if (view.ticket) rows.push(['ticket', C.ticket, view.ticket]);
  if (view.pr) rows.push(['pr', C.pr, view.pr.merged ? `${view.pr.label} · ${C.merged}` : view.pr.label]);
  const fresh = (
    <Button key="fresh" size="sm" variant={freshFirst ? 'primary' : 'outline'} data-recap-action="fresh" title={C.freshHelp}
      onClick={() => { setDismissed(true); void startHandoff(actions, store, sessionId, facts); }}>{C.fresh}</Button>
  );
  const cont = (
    <Button key="continue" size="sm" variant={freshFirst ? 'outline' : 'primary'} data-recap-action="continue" title={C.continueHelp}
      onClick={() => { setDismissed(true); actions.focusComposer(); }}>{C.continue}</Button>
  );
  return (
    <section aria-label={C.title} data-recap-card={sessionId} data-recap-fresh-primary={freshFirst || undefined} className="transcript-card border-border bg-card">
      <div className="flex flex-col gap-2 px-3 py-2.5">
        <h3 className="text-xs font-medium text-foreground">{C.title}</h3>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
          {rows.map(([id, label, value]) => (
            <div key={id} data-recap-row={id} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words text-foreground" title={id === 'pr' ? view.pr?.url : undefined}>{value}</dd>
            </div>
          ))}
        </dl>
        {hint ? <p data-recap-cost={hint.known ? 'known' : 'unknown'} className="text-xs text-muted-foreground">{hint.line}{freshFirst ? ` ${REOPEN_COST.copy.bigNote}` : ''}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          {freshFirst ? [fresh, cont] : [cont, fresh]}
          <Button size="sm" variant="ghost-muted" data-recap-action="done" title={C.doneHelp}
            onClick={() => { setDismissed(true); parkWithUndo(session); }}>{C.done}</Button>
        </div>
      </div>
    </section>
  );
}
