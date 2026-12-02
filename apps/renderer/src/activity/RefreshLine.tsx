import { ACTIVITY_TABS } from '@idx/protocol/config-activity-tabs';
import { Button } from '../ui';
import { Loader } from '../ui/Loader';

const S = ACTIVITY_TABS.status;

/**
 * ticket 1602: the one status line under a tab. While a refresh runs the last figures stay and a small "Updating" mark shows; when it fails the last
 * figures stay and ONE line says so with Try again. Nothing when all is well. It is a live region, so the words are read once.
 */
export function RefreshLine({ updating, failed, onRetry, testId }: { updating: boolean; failed: string | null; onRetry(): void; testId: string }) {
  if (failed !== null) {
    return (
      <p role="status" data-testid={testId} data-state="failed" aria-description={failed} className="flex items-center gap-2 type-meta text-muted-foreground">
        <span>{S.failed}</span><span aria-hidden>·</span>
        <Button size="sm" variant="ghost" onClick={onRetry}>{S.tryAgain}</Button>
      </p>
    );
  }
  if (updating) return <p role="status" data-testid={testId} data-state="updating" className="flex items-center gap-2 type-meta text-muted-foreground"><Loader still={false} className="size-icon-sm" />{S.updating}</p>;
  return <p role="status" data-testid={testId} data-state="ready" className="sr-only" />;
}
