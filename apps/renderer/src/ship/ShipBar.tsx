import { SHIP_UI } from '@idx/protocol/config-review';
import { GitBranch } from 'lucide-react';
import { useEffect } from 'react';
import { shortBranch } from '../chat/branchBadge';
import { PrChip } from './PrChip';
import { failingRunIds, RerunLink, ShipAction, ShipSheets, FixStatus, useShipState } from './ShipParts';
import { ChecksList } from './ChecksList';
import { registerShipBar, setChecksOpen } from './shipStore';

/** A branch name that is too long gives up its middle, never its end ("feat/ABC-12-…-helper"). */
export function middle(text: string, max: number = SHIP_UI.branchChipChars): string {
  if (text.length <= max) return text;
  const tail = Math.ceil((max - 1) / 2.5);
  return `${text.slice(0, max - 1 - tail)}…${text.slice(-tail)}`;
}

export function BranchChip({ branch, className }: { branch: string; className?: string }) {
  return (
    <span data-testid="branch-chip" title={branch} className={`inline-flex h-badge min-w-0 max-w-56 shrink items-center gap-1 rounded-xs bg-overlay-hover px-1.5 text-xs text-muted-foreground ${className ?? ''}`}>
      <GitBranch aria-hidden className="size-icon-status shrink-0" /><span className="truncate">{middle(shortBranch(branch))}</span>
    </span>
  );
}

/**
 * ticket 1166 (lane E, spec 3 "Ship bar", 5.7, 6.2): the Changes view's bar, 40 high: the branch, how far ahead, the PR chip with its check glyph and
 * word, and ONE action slot on the right (Commit… / Push and open PR… / Open PR / Send failure to agent). Under it, when asked for: the Checks list
 * and the Commit or Ship sheet (the sheets slide in at the top of the Changes view, not a modal). Hidden for a folder that is not a git repository.
 * Lane D mounts it: `<ShipBar sessionId />`.
 */
export function ShipBar({ sessionId }: { sessionId: string }) {
  const { git, pr, checks, ui, review, state } = useShipState(sessionId);
  useEffect(() => registerShipBar(sessionId), [sessionId]);
  if (git !== null && !git.repo) return null;
  const fixSends = review?.fixSends ?? 0;
  const runIds = failingRunIds(checks);
  return (
    <div data-testid="ship-bar-wrap" className="flex min-w-0 flex-col @container">
      <div data-testid="ship-bar" data-state={state?.kind ?? 'none'} className="flex h-10 min-w-0 shrink-0 items-center gap-2 px-3">
        {git ? <BranchChip branch={git.branch} /> : null}
        {git && git.ahead > 0 ? <span data-testid="ship-ahead" className="shrink-0 type-meta tabular-nums text-muted-foreground">{SHIP_UI.ahead(git.ahead)}</span> : null}
        {pr ? <PrChip sessionId={sessionId} pr={pr} checks={checks} onPress={() => setChecksOpen(sessionId, !ui.checksOpen)} expanded={ui.checksOpen} /> : null}
        <span className="ml-auto flex shrink-0 items-center gap-3">
          {state?.kind === 'pr-failing' ? <RerunLink sessionId={sessionId} /> : null}
          {state ? <ShipAction sessionId={sessionId} state={state} fixSends={fixSends} /> : null}
        </span>
      </div>
      {ui.checksOpen && pr ? <div data-testid="ship-checks" className="px-3 pb-2"><ChecksList checks={checks} /></div> : null}
      <FixStatus sessionId={sessionId} sentAt={ui.fixSentAt} held={review?.shipHold === true} />
      <div className="px-3 pb-3 empty:hidden"><ShipSheets sessionId={sessionId} fixSends={fixSends} runIds={runIds} /></div>
    </div>
  );
}
