import { CACHE_WARM } from '#config';
import { Flame, Snowflake } from 'lucide-react';
import { useMemo } from 'react';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { useIdx } from '../store/context';
import { chip } from './ChatStatus';
import { cacheWarm } from './cacheWarm';

const EMPTY: never[] = [];

/**
 * ticket 626: a quiet "cache warm ~12m" after a turn of a Claude chat, "cache cold" once the saved prompt has run out. Left out when the
 * data is not there (see `cacheWarm`): no usage, no cache in play, no lifetime reported by the CLI, a turn still running.
 */
export function CacheWarmChip({ sessionId }: { sessionId: string }) {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY);
  const kind = useIdx((s) => s.sessions[sessionId]?.kind);
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const now = useNow(CACHE_WARM.tickMs);
  const state = useMemo(() => (kind === 'claude' && !working ? cacheWarm(messages, now) : null), [messages, kind, working, now]);
  if (!state) return null;
  const C = CACHE_WARM.copy;
  const warm = state.state === 'warm';
  const tip = `${C.title}: ${warm ? C.warmTip(CACHE_WARM.ttlNames[state.ttl]) : C.coldTip(CACHE_WARM.ttlNames[state.ttl])}`;
  return (
    <span data-testid="cache-warm" data-state={state.state} data-ttl={state.ttl} role="status" title={tip} aria-label={tip}
      className={cn(chip, 'cursor-default tabular-nums hover:bg-transparent', warm ? 'hover:text-muted-foreground' : 'text-subtle-foreground hover:text-subtle-foreground')}>
      {warm ? <Flame aria-hidden /> : <Snowflake aria-hidden />}
      <span>{warm ? C.warm(state.minutes) : C.cold}</span>
    </span>
  );
}
