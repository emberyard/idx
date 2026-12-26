import type { GitStatus, ReviewGetResult } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { useClient, useIdx } from '../store/context';
import { noteGit, useShipUi } from './shipStore';
import { useResync } from '../store/resync';

/**
 * ticket 1166 (lane E): git state and the fix-loop state of a chat, for the card and the ship bar. One read on open, one when the turn ends and
 * one after anything the owner did here (the store's `nonce`). Read-only calls; never while the chat's turn runs.
 */
export function useGitStatus(sessionId: string | null, enabled = true, /** ticket 1877: given, it is also read while the chat works, again each time the number moves. */ liveTick?: number): GitStatus | null {
  const client = useClient();
  const status = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status : undefined));
  const nonce = useShipUi(sessionId ?? '').nonce;
  const [git, setGit] = useState<GitStatus | null>(null);
  const running = status === 'working';
  const sync = useResync('git-status');
  useEffect(() => {
    if (!sessionId || !enabled || (running && liveTick === undefined)) return;
    let alive = true;
    client.call('git.status', { sessionId }).then((r) => { if (!alive) return; setGit(r); noteGit(sessionId, r); }, () => { if (alive) setGit(null); });
    return () => { alive = false; };
  }, [client, sessionId, enabled, running, nonce, sync, liveTick]);
  return git;
}

export function useReview(sessionId: string | null, enabled = true): ReviewGetResult | null {
  const client = useClient();
  const nonce = useShipUi(sessionId ?? '').nonce;
  const [r, setR] = useState<ReviewGetResult | null>(null);
  const sync = useResync('review-state');
  useEffect(() => {
    if (!sessionId || !enabled) return;
    let alive = true;
    client.call('review.get', { sessionId }).then((v) => { if (alive) setR(v); }, () => { if (alive) setR(null); });
    return () => { alive = false; };
  }, [client, sessionId, enabled, nonce, sync]);
  return r;
}
