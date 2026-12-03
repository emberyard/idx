import { BETA_MARK, labStage } from '#config';
import { cn } from '../lib/cn';
import { Tooltip } from './Tooltip';

/** ticket 1628: true when the Labs feature's row says `stage: 'beta'` (the one field every Beta mark reads). */
export const isBeta = (labId: string): boolean => labStage(labId) === 'beta';

/**
 * ticket 1628: the Beta tag beside a feature that is still changing. Neutral ink, small text, one fixed height (the badge height), never shrinks and never wraps,
 * so it cannot change a row's height. It draws nothing unless `labId` is a beta feature; nobody places it by hand for a feature. Words: `BETA_MARK`.
 */
export function BetaMark({ labId, className, narrow = false }: { labId: string; className?: string; /** In a sidebar row: the short word below `BETA_MARK` container width 22rem, so it never crowds the row. */ narrow?: boolean }) {
  if (!isBeta(labId)) return null;
  return (
    <Tooltip label={BETA_MARK.hover} className="shrink-0" describe={false}>
      <span role="note" aria-label={BETA_MARK.hover} data-beta-mark={labId}
        className={cn('inline-flex h-badge shrink-0 select-none items-center whitespace-nowrap rounded-sm border border-border px-1 text-caption font-medium text-muted-foreground', className)}>
        {narrow ? <><span className="@max-sidebar-mid:hidden">{BETA_MARK.word}</span><span className="hidden @max-sidebar-mid:inline">{BETA_MARK.short}</span></> : BETA_MARK.word}
      </span>
    </Tooltip>
  );
}
