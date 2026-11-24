import { PROJECT_ROLLUP } from '#config';
import type { Rollup } from '../store/attention';
import { StatusGlyph, Tooltip } from '../ui';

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
  // ticket 1264: a folded group shows up to three small dots, each only when something inside is in that state: amber = waits on you,
  // red = failed, ink = a new reply you have not read (the same ink dot as the chat rows). The words are the hover text and the accessible name.
  const C = PROJECT_ROLLUP.copy;
  const waiting = rollup.waiting ?? (rollup.state === 'needs_you' ? rollup.count : 0);
  const failed = rollup.failed ?? 0;
  const fresh = rollup.fresh ?? (rollup.state === 'new_reply' ? rollup.count : 0);
  const words = [waiting > 0 ? C.waiting(waiting) : '', failed > 0 ? C.failed(failed) : '', fresh > 0 ? C.newReplies(fresh) : ''].filter(Boolean).join(', ');
  return (
    <Tooltip bare label={words}>
    <span role="img" aria-label={words} data-rollup={rollup.state} data-rollup-count={rollup.count} className="inline-flex shrink-0 items-center gap-1">
      {waiting > 0 ? <span data-rollup-dot="waiting" className="size-1.5 rounded-full bg-attn" /> : null}
      {failed > 0 ? <span data-rollup-dot="failed" className="size-1.5 rounded-full bg-error" /> : null}
      {fresh > 0 ? <span data-rollup-dot="fresh" className="size-1.5 rounded-full bg-foreground-strong" /> : null}
    </span>
    </Tooltip>
  );
}
