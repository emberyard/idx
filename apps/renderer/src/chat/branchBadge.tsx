import { useEffect, useState } from 'react';
import { WORKTREE_TASK, branchBadgeText } from '@idx/protocol/config-worktree';
import { useClient } from '../store/context';
import { cn } from '../lib/cn';

export interface Badge {
  sessionId: string;
  branch: string;
  worktree: boolean;
  dirty: boolean;
  ahead: number | null;
  behind: number | null;
  copy: boolean;
}

const wanted = new Set<string>();
const cache = new Map<string, Badge | null>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let inflight = false;

function publish(): void {
  for (const l of listeners) l();
}

/** One poll for every badge on screen. A chat with nothing to show is cached as null. */
function usePoller(client: ReturnType<typeof useClient>): void {
  useEffect(() => {
    const tick = () => {
      if (inflight || wanted.size === 0) return;
      inflight = true;
      const ids = [...wanted];
      void client.call('branch.badges', { ids }).then((r) => {
        const seen = new Set(r.badges.map((b) => b.sessionId));
        for (const id of ids) cache.set(id, seen.has(id) ? r.badges.find((b) => b.sessionId === id)! : null);
        publish();
      }).catch(() => undefined).finally(() => { inflight = false; });
    };
    tick();
    timer ??= setInterval(tick, WORKTREE_TASK.cacheMs);
    return () => {
      if (wanted.size === 0 && timer) { clearInterval(timer); timer = null; }
    };
  }, [client]);
}

export function useBranchBadge(sessionId: string): Badge | null {
  const client = useClient();
  const [badge, setBadge] = useState<Badge | null>(cache.get(sessionId) ?? null);
  useEffect(() => {
    wanted.add(sessionId);
    const hear = () => setBadge(cache.get(sessionId) ?? null);
    listeners.add(hear);
    return () => {
      wanted.delete(sessionId);
      listeners.delete(hear);
    };
  }, [sessionId]);
  usePoller(client);
  return badge;
}

/** The small branch badge: name, clean or unsaved, ahead and behind. */
export function BranchBadge({ sessionId, className }: { sessionId: string; className?: string }) {
  const badge = useBranchBadge(sessionId);
  if (!badge) return null;
  const text = branchBadgeText(badge);
  return (
    <span data-branch-badge={sessionId} data-branch={badge.branch} data-dirty={badge.dirty ? '1' : '0'} data-copy={badge.copy ? '1' : '0'}
      title={text} className={cn('inline-flex max-w-40 shrink-0 items-center truncate rounded-full border border-border px-1.5 text-2xs text-muted-foreground', className)}>
      {text}
    </span>
  );
}
