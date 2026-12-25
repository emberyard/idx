import { SHIP_UI } from '@idx/protocol/config-review';
import { GitBranch } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { shortHexTail } from '../chat/branchBadge';
import { MiddleText, Tooltip } from '../ui';
import { useViewShown } from '../panel/GroupSlot';
import { middle } from './model';
import { PrChip } from './PrChip';
import { failingRunIds, ShipAction, ShipSheets, FixStatus, useShipState } from './ShipParts';
import { ChecksList } from './ChecksList';
import { registerShipBar, setChecksOpen } from './shipStore';

export { middle };

export function BranchChip({ branch, className }: { branch: string; className?: string }) {
  return (
    <Tooltip bare describe={false} label={branch}>
    <span data-testid="branch-chip" aria-description={branch} className={`inline-flex h-badge min-w-0 max-w-56 shrink items-center gap-1 rounded-sm bg-overlay-hover px-1.5 type-caption text-muted-foreground ${className ?? ''}`}>
      <GitBranch aria-hidden className="size-icon-status shrink-0" />{/* ticket 1345: cut once, in the middle, to the room it has (a fixed character cut was then cut again at its end). */}<MiddleText text={shortHexTail(branch)} tip={false} className="min-w-0 flex-1" />
    </span>
    </Tooltip>
  );
}

/**
 * ticket 1166 (lane E, spec 3 "Ship bar", 5.7, 6.2): the Changes view's bar, 40 high: the branch, how far ahead, the PR chip with its check glyph and
 * word, and ONE action slot on the right (Commit… / Push and open PR… / Open PR / Send failure to agent). Under it, when asked for: the Checks list
 * and the Commit or Ship sheet (the sheets slide in at the top of the Changes view, not a modal). Hidden for a folder that is not a git repository.
 * Lane D mounts it: `<ShipBar sessionId />`. ticket 1247: `end` (the Changes view's "N files changed" summary) sits at the right of the same row, so the
 * view has one control row and one status row, never a third; a folder that is not a git repository shows `end` alone.
 */
export function ShipBar({ sessionId, end }: { sessionId: string; end?: ReactNode }) {
  const { git, pr, checks, ui, review, state } = useShipState(sessionId);
  // Behind another view of Files its sheets cannot be seen: the chat shows them then.
  const shown = useViewShown();
  useEffect(() => (shown ? registerShipBar(sessionId) : undefined), [sessionId, shown]);
  if (git !== null && !git.repo) return end ? <div data-testid="ship-bar-plain" className="flex h-10 min-w-0 shrink-0 items-center gap-2 border-b border-border px-3"><span className="flex-1" />{end}</div> : null;
  const fixSends = review?.fixSends ?? 0;
  const runIds = failingRunIds(checks);
  return (
    <div data-testid="ship-bar-wrap" className="flex min-w-0 flex-col @container">
      {/* ticket 2018: in a narrow panel the action goes to a second line; Commit is never cut off. */}
      <div data-testid="ship-bar" data-state={state?.kind ?? 'none'} className="flex min-h-10 min-w-0 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border px-3 py-1">
        {git ? <BranchChip branch={git.branch} /> : null}
        {git && git.ahead > 0 ? <span data-testid="ship-ahead" className="shrink-0 type-meta tabular-nums text-muted-foreground">{SHIP_UI.ahead(git.ahead)}</span> : null}
        {pr ? <PrChip sessionId={sessionId} pr={pr} checks={checks} onPress={() => setChecksOpen(sessionId, !ui.checksOpen)} expanded={ui.checksOpen} /> : null}
        {/* Every ship action: a chat whose replies changed no file has no result block to carry it. */}
        {end || state?.action ? (
          <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
            {end}
            {state?.action ? <ShipAction sessionId={sessionId} state={state} fixSends={fixSends} /> : null}
          </span>
        ) : null}
      </div>
      {ui.checksOpen && pr ? <div data-testid="ship-checks" className="px-3 pb-2"><ChecksList checks={checks} /></div> : null}
      <FixStatus sessionId={sessionId} sentAt={ui.fixSentAt} held={review?.shipHold === true} tries={fixSends} />
      <div className="px-3 pb-3 empty:hidden"><ShipSheets sessionId={sessionId} fixSends={fixSends} runIds={runIds} /></div>
    </div>
  );
}
