import { useEngine } from '../app/engine';
import { failToast } from '../ui/Toast';
import { FAIL_TITLE } from '@idx/protocol/config-plain-failure';
import { REVIEW, SHIP_UI } from '@idx/protocol/config-review';
import { useEffect, useMemo, useState } from 'react';
import { openLink } from '../links/openLink';
import { formatAge } from '../lib/format';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Button, Fold, FoldToggle, toast } from '../ui';
import { CommitSheet } from './CommitSheet';
import { confirmFor, deriveShip, type ShipState } from './model';
import { ShipConfirm } from './ShipConfirm';
import { ShipSheet } from './ShipSheet';
import { closeSheet, markFixSent, observeFixTurn, openSheet, refreshShip, setCommitted, useShipUi } from './shipStore';
import { useGitStatus, useReview } from './useShip';
import { usePr } from './usePr';

const C = REVIEW.copy;
const RUNNING: readonly string[] = ['working', 'needs_you'];

/** Everything the ship row, the ship bar and the header read about where a chat's work is. */
export function useShipState(sessionId: string, opts: { ask?: boolean } = {}) {
  const git = useGitStatus(sessionId, opts.ask !== false);
  const { pr, checks } = usePr(sessionId, opts);
  const ui = useShipUi(sessionId);
  // The marks are read for the newest card always: the card counts what was accepted (Accept stages), and the fix loop reads the rest of the same answer.
  const review = useReview(sessionId, opts.ask !== false);
  const state = useMemo(() => deriveShip({ git, pr, checks, committedHere: ui.committed }), [git, pr, checks, ui.committed]);
  return { git, pr, checks, ui, review, state };
}

/** The run ids of the failing checks, from their links (`…/actions/runs/<id>/…`). Checks that are not GitHub Actions have none. */
export function failingRunIds(checks: readonly { bucket: string; link: string }[]): string[] {
  const ids = new Set<string>();
  for (const c of checks) {
    if (c.bucket !== 'fail' && c.bucket !== 'cancel') continue;
    const m = /\/actions\/runs\/(\d+)/.exec(c.link);
    if (m?.[1]) ids.add(m[1]);
  }
  return [...ids];
}

/** The ids of the review comments waiting to be sent (drafts) in this chat. */
function draftIdsOf(r: { comments: readonly { id: string; state: string }[] } | null): string[] {
  return r ? r.comments.filter((c) => c.state === 'draft').map((c) => c.id) : [];
}

/** What pressing the ship row's one action does (also the card's C key). Failing checks: one press sends the failure AND the review comments waiting (one message; Medium from the 3rd send: a card asks first). `drafts` = how many comments ride along. */
export function useShipRun(sessionId: string, state: ShipState | null, fixSends: number): ((() => void) & { drafts: number }) | null {
  const client = useClient();
  const review = useReview(sessionId, state?.action === 'send-failure');
  const ids = draftIdsOf(review);
  if (state === null || state.action === null) return null;
  const withDrafts = (f: () => void): (() => void) & { drafts: number } => Object.assign(f, { drafts: ids.length });
  switch (state.action) {
    case 'commit': return withDrafts(() => openSheet(sessionId, 'commit'));
    case 'push-pr':
    case 'open-pr-sheet': return withDrafts(() => openSheet(sessionId, 'ship'));
    case 'open-pr': return withDrafts(() => { if (state.pr?.url) void openLink(state.pr.url); });
    case 'send-failure': return withDrafts(() => {
      const { tier } = confirmFor('send-failure', { sendNumber: fixSends + 1 });
      if (tier === 'low') {
        void client.call('pr.sendFailure', { sessionId, ...(ids.length > 0 ? { withComments: ids } : {}) }).then(() => { markFixSent(sessionId); refreshShip(sessionId); }, (e: unknown) => failToast(FAIL_TITLE.sendFailure, e));
      } else openSheet(sessionId, 'fix');
    });
  }
}

const ACTION_WORD = { commit: C.card.commit, 'push-pr': C.card.pushAndOpenPr, 'open-pr-sheet': C.card.openPullRequest, 'open-pr': C.card.openPr, 'send-failure': C.card.sendFailure } as const;

/** The ship row's one action slot. */
export function ShipAction({ sessionId, state, fixSends, variant = 'secondary' }: { sessionId: string; state: ShipState; fixSends: number; variant?: 'primary' | 'secondary' }) {
  const run = useShipRun(sessionId, state, fixSends);
  const { sheet, fixSentAt } = useShipUi(sessionId);
  // Every one of these but opening the pull request's page is a call to the engine, so it waits with the message box.
  const waits = useEngine((s) => s.down !== null) && state.action !== 'open-pr';
  // While a sheet is open it carries the one confirming button; a second primary in the footer would compete with it.
  if (state.action === null || run === null || sheet !== null) return null;
  const word = state.action === 'send-failure' ? (run.drafts > 0 ? C.card.sendAll(run.drafts) : fixSentAt !== null ? C.card.fixRunning : ACTION_WORD['send-failure'])
    : state.action === 'push-pr' && state.pr?.state === 'OPEN' ? C.card.push : ACTION_WORD[state.action];
  return <Button size="sm" variant={variant} look="action" disabled={waits} data-testid={`ship-action-${state.action}`} data-ship-action {...(state.action === 'send-failure' && fixSentAt !== null ? { 'data-fix-running': '' } : {})} onClick={run}>{word}</Button>;
}

/** "Re-run failed checks" as a quiet button left of the action (Medium: it spends CI minutes): the same look as Undo and Undo commit. */
export function RerunLink({ sessionId }: { sessionId: string }) {
  const { sheet } = useShipUi(sessionId);
  if (sheet !== null) return null;
  return <Button size="sm" variant="quiet" look="action" data-testid="ship-rerun" onClick={() => openSheet(sessionId, 'rerun')}>{C.card.rerunFailed}</Button>;
}

/** The confirm for sending the failure again (Medium from the 3rd send), with "What the agent gets" unfolded. */
function FixConfirm({ sessionId, fixSends }: { sessionId: string; fixSends: number }) {
  const client = useClient();
  const report = useAsync(() => client.call('pr.failureReport', { sessionId }), [client, sessionId]);
  const ids = draftIdsOf(useReview(sessionId, true));
  return (
    <ShipConfirm id={`fix:${sessionId}:${fixSends}`} sessionId={sessionId} action="send-failure" ctx={{ sendNumber: fixSends + 1 }} headline={C.thirdSend(fixSends)}
      consequence={SHIP_UI.sendFixWhat} label={C.card.sendFailure}
      detail={<ReportFold text={report.data?.text ?? null} error={report.error} open />}
      onConfirm={async () => { await client.call('pr.sendFailure', { sessionId, confirmThird: true, ...(ids.length > 0 ? { withComments: ids } : {}) }); markFixSent(sessionId); }}
      onNotNow={() => closeSheet(sessionId)} onDone={() => closeSheet(sessionId)} describeError={errorMessage} />
  );
}

/** "What the agent gets": the exact text, read from the host only when it is opened. */
export function ReportFold({ text, error, open }: { text: string | null; error?: string | null; open?: boolean }) {
  return (
    <Fold data-testid="report-fold" defaultOpen={open} label={C.whatAgentGets} className="type-meta" headerClassName="type-meta text-muted-foreground hover:text-foreground">
      {error ? <p role="alert" className="mt-1 text-error-foreground">{error}</p> : <pre data-testid="report-text" className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded-md border border-well-border bg-well px-3 py-2 type-code text-well-foreground">{text ?? ''}</pre>}
    </Fold>
  );
}

/** Lazy "What the agent gets" for the failing row (one press sends; this only shows what that press sends). */
export function WhatAgentGets({ sessionId }: { sessionId: string }) {
  const client = useClient();
  const [open, setOpen] = useState(false);
  const report = useAsync(() => (open ? client.call('pr.failureReport', { sessionId }) : Promise.resolve(null)), [client, sessionId, open]);
  return (
    <div data-testid="report-lazy" className="type-meta">
      <FoldToggle open={open} onToggle={() => setOpen((v) => !v)} className="text-muted-foreground hover:text-foreground">{C.whatAgentGets}</FoldToggle>
      {open ? <pre data-testid="report-text" className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded-md border border-well-border bg-well px-3 py-2 type-code text-well-foreground">{report.data?.text ?? report.error ?? '…'}</pre> : null}
    </div>
  );
}

function RerunConfirm({ sessionId, runIds }: { sessionId: string; runIds: string[] }) {
  const client = useClient();
  return (
    <ShipConfirm id={`rerun:${sessionId}`} sessionId={sessionId} action="rerun-checks" headline={SHIP_UI.rerunHead} consequence={C.rerun.cost} label={C.card.rerunFailed}
      detail={<pre data-testid="rerun-commands" className="overflow-x-auto whitespace-pre-wrap rounded-md border border-well-border bg-well px-3 py-2 type-code text-well-foreground">{(runIds.length > 0 ? runIds : ['<id>']).map((id) => C.rerun.confirm(id)).join('\n')}</pre>}
      onConfirm={() => client.call('pr.rerunFailed', { sessionId })} onNotNow={() => closeSheet(sessionId)} onDone={() => { closeSheet(sessionId); refreshShip(sessionId); }} describeError={errorMessage} />
  );
}

/** The sheet or confirm that is open for this chat. Rendered by the ship bar (Changes view) or, when none is on screen, under the latest card. */
export function ShipSheets({ sessionId, fixSends, runIds }: { sessionId: string; fixSends: number; runIds: string[] }) {
  // ticket 1934: a sheet is not keyed by the plan: a refused plan is read again under what the owner typed and ticked.
  const { sheet, notice } = useShipUi(sessionId);
  const note = notice ? <p data-testid="ship-notice" role="status" className="mb-2 text-sm text-foreground">{notice}</p> : null;
  if (sheet === 'commit') return <>{note}<CommitSheet sessionId={sessionId} /></>;
  if (sheet === 'ship') return <>{note}<ShipSheet sessionId={sessionId} /></>;
  if (sheet === 'fix') return <FixConfirm sessionId={sessionId} fixSends={fixSends} />;
  if (sheet === 'rerun') return <RerunConfirm sessionId={sessionId} runIds={runIds} />;
  return null;
}

/** "Committed … · Undo commit": undoes only while HEAD is that commit and it is not pushed (the host checks; this reads git again afterwards). */
export function UndoCommit({ sessionId, sha }: { sessionId: string; sha: string }) {
  const client = useClient();
  const waits = useEngine((s) => s.down !== null);
  return (
    <Button size="sm" variant="quiet" look="action" data-testid="undo-commit" disabled={waits} className="shrink-0"
      onClick={() => {
        client.call('git.undoCommit', { sessionId, sha }).then(
          () => { setCommitted(sessionId, null); toast({ title: SHIP_UI.undoneToast(sha.slice(0, 7)) }); },
          (e: unknown) => { refreshShip(sessionId); failToast(SHIP_UI.undoCommitFailed, e); },
        );
      }}>{C.card.undoCommit}</Button>
  );
}

/** While a fix from a failed check runs: where the loop is, and that the agent's own push is held (with the owner's way to lift that). */
export function FixStatus({ sessionId, sentAt, held, tries }: { sessionId: string; sentAt: number | null; held: boolean; tries?: number }) {
  const client = useClient();
  const status = useIdx((s) => s.sessions[sessionId]?.status);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { observeFixTurn(sessionId, status !== undefined && RUNNING.includes(status)); }, [sessionId, status]);
  useEffect(() => { if (sentAt === null) return; const t = window.setInterval(() => setNow(Date.now()), SHIP_UI.fixTickMs); return () => window.clearInterval(t); }, [sentAt]);
  if (sentAt === null && !held) return null;
  return (
    <div data-testid="fix-status" className="flex min-w-0 flex-col gap-0.5 type-meta text-muted-foreground">
      {sentAt !== null ? <span data-testid="fix-sent">{C.fixSent(formatAge(Math.max(0, now - sentAt)), tries)}</span> : null}
      {held ? (
        <span data-testid="ship-held" className="flex min-w-0 items-center justify-between gap-2">
          <span className="min-w-0">{SHIP_UI.heldPush}</span>
          <Button size="sm" variant="ghost" data-testid="ship-let-push"
            onClick={() => { void client.call('pr.shipHold', { sessionId, on: false }).then(() => refreshShip(sessionId), (e: unknown) => failToast(FAIL_TITLE.allowPush, e)); }}>{C.chip.letAgentPush}</Button>
        </span>
      ) : null}
    </div>
  );
}
