import { PROJECT_ROLLUP } from '#config';
import type { Rollup } from '../store/attention';
import { StatusGlyph, WaitingMark } from '../ui';

/**
 * ticket 652: the new-reply roll-up: the same ink dot a chat row shows for an unread finished reply, on the thing that hides those rows
 * (a project tab, a folded project row, a folded section header). Nothing for any other state: needs you keeps each surface's own look.
 */
export function RollupDot({ rollup }: { rollup: Rollup | null }) {
  if (rollup?.state !== 'new_reply') return null;
  const words = PROJECT_ROLLUP.copy.newReplies(rollup.count);
  return <span data-rollup="new_reply" data-rollup-count={rollup.count} className="inline-flex shrink-0 items-center"><StatusGlyph kind="unread" label={words} title={words} /></span>;
}

/** ticket 652: a folded section header: needs you wins (the sidebar's needs-you look: the shape and the count), else the new-reply dot. */
export function SectionRollup({ rollup }: { rollup: Rollup | null }) {
  if (!rollup) return null;
  if (rollup.state === 'needs_you') return <span data-rollup="needs_you" data-rollup-count={rollup.count} className="inline-flex shrink-0 items-center"><WaitingMark count={rollup.count} /></span>;
  return <RollupDot rollup={rollup} />;
}
