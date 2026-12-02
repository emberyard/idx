import { homeLine } from '@idx/protocol/run-watch';
import { useMemo } from 'react';
import { useActions } from '../store/context';
import { Button } from '../ui';
import { useRunList } from './useRunList';

/**
 * ticket 1604: the one quiet line Home shows under its title, only while something running is flagged: "3 things have run over 6 h · 1 has no owner · Review".
 * Plain text in the normal colour (only Needs you is amber). Click opens Settings ▸ Diagnostics ▸ Running now. Nothing otherwise, and nothing while the
 * host has not answered.
 */
export function RunWatchLine() {
  const actions = useActions();
  const { list } = useRunList();
  const text = useMemo(() => (list && list.enabled ? homeLine(list.counts, list.limits) : null), [list]);
  if (text === null) return null;
  return (
    <Button look="text" variant="quiet" size="sm" data-testid="inbox-runwatch-line" onClick={() => actions.openSettings('diagnostics')} className="-ml-2 max-w-full self-start tabular-nums">
      <span className="truncate text-muted-foreground">{text}</span>
    </Button>
  );
}
