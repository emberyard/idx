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
import { registerShipBar, setChecksOpen, useHasHeaderBranch } from './shipStore';

export { middle };

/**
 * ticket 1166 (lane E, spec 3 "Ship bar", 5.7, 6.2), ticket 2034: the Changes view's one row: `start` (what is compared), how far ahead, the PR chip
 * with its check glyph and word, then at the right `end` (the view's controls) and ONE ship action (Commit… / Push and open PR… / Open PR / Send
 * failure to agent). Under it, when asked for: the Checks list and the Commit or Ship sheet (the sheets slide in at the top of the view, not a
 * modal). A folder that is not a git repository has `start` and `end` alone. The branch is the chat header's; the row says it only when no header does.
 */
export function ShipBar({ sessionId, start, end }: { sessionId: string; start?: ReactNode; end?: ReactNode }) {
  const { git, pr, checks, ui, review, state } = useShipState(sessionId);
  // Behind another view of Files its sheets cannot be seen: the chat shows them then.
  const shown = useViewShown();
  const inHeader = useHasHeaderBranch(sessionId);
  useEffect(() => (shown ? registerShipBar(sessionId) : undefined), [sessionId, shown]);
  const row = 'flex min-h-11 min-w-0 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 pl-4 pr-2';
  if (git !== null && !git.repo) return <div data-testid="ship-bar-plain" className={row}>{start}<span className="ml-auto flex items-center gap-2">{end}</span></div>;
  const fixSends = review?.fixSends ?? 0;
  const runIds = failingRunIds(checks);
  return (
    <div data-testid="ship-bar-wrap" className="flex min-w-0 flex-col @container">
      {/* ticket 2018: in a narrow panel the action goes to a second line; Commit is never cut off. */}
      <div data-testid="ship-bar" data-state={state?.kind ?? 'none'} className={row}>
        {start}
        {git && !inHeader ? (
          <Tooltip bare describe={false} label={git.branch}>
            <span data-testid="branch-chip" aria-description={git.branch} className="inline-flex min-w-0 max-w-56 shrink items-center gap-1 type-meta text-muted-foreground">
              <GitBranch aria-hidden className="size-icon-status shrink-0" /><MiddleText text={shortHexTail(git.branch)} tip={false} className="min-w-0 flex-1" />
            </span>
          </Tooltip>
        ) : null}
        {git && git.ahead > 0 ? <span data-testid="ship-ahead" className="shrink-0 type-meta tabular-nums text-muted-foreground">{SHIP_UI.ahead(git.ahead)}</span> : null}
        {pr ? <PrChip sessionId={sessionId} pr={pr} checks={checks} onPress={() => setChecksOpen(sessionId, !ui.checksOpen)} expanded={ui.checksOpen} /> : null}
        <span className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
          {end}
          {/* Every ship action: a chat whose replies changed no file has no result block to carry it. */}
          {state?.action ? <ShipAction sessionId={sessionId} state={state} fixSends={fixSends} variant="primary" /> : null}
        </span>
      </div>
      {ui.checksOpen && pr ? <div data-testid="ship-checks" className="px-3 pb-2"><ChecksList checks={checks} /></div> : null}
      <FixStatus sessionId={sessionId} sentAt={ui.fixSentAt} held={review?.shipHold === true} tries={fixSends} />
      <div className="px-3 pb-3 empty:hidden"><ShipSheets sessionId={sessionId} fixSends={fixSends} runIds={runIds} /></div>
    </div>
  );
}
