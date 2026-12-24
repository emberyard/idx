import type { IdxState } from '../store/store';

/** ticket 1925: a turn waiting on an approval or a question has not finished: it is drawn open until the answer lets it go on. */
export const turnOpen = (s: Pick<IdxState, 'sessions' | 'permissions'>, sessionId: string): boolean => {
  const status = s.sessions[sessionId]?.status;
  return status === 'working' || (status === 'needs_you' && (s.permissions[sessionId]?.length ?? 0) > 0);
};
