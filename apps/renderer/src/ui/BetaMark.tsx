import { BETA_MARK, labStage } from '#config';
import { cn } from '../lib/cn';
import { Tooltip } from './Tooltip';

/** IDX-1628: true when the Labs feature's row says `stage: 'beta'` (the one field every Beta mark reads). */
export const isBeta = (labId: string): boolean => labStage(labId) === 'beta';

/**
 * IDX-1628: the Beta tag beside a feature that is still changing. Neutral ink, small text, one fixed height (the badge height), never shrinks and never wraps,
 * so it cannot change a row's height. It draws nothing unless `labId` is a beta feature; nobody places it by hand for a feature. Words: `BETA_MARK`.
 */
export function BetaMark({ labId, className }: { labId: string; className?: string }) {
  if (!isBeta(labId)) return null;
  return (
    <Tooltip label={BETA_MARK.hover} className="shrink-0" describe={false}>
      <span role="note" aria-label={BETA_MARK.hover} data-beta-mark={labId}
        className={cn('inline-flex h-badge shrink-0 select-none items-center whitespace-nowrap rounded-sm border border-border px-1 text-caption font-medium leading-none text-muted-foreground', className)}>
        {BETA_MARK.word}
      </span>
    </Tooltip>
  );
}
