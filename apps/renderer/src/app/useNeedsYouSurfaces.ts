import { useEffect } from 'react';
import { preload } from '../host/preload';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';

/**
 * ticket 636: the window-level attention surfaces read the single Needs you list (`needsYouList`: approve, answer, error, Stuck, Failing):
 * the list is reported to main for the Dock badge (main counts the union over its windows) and returned for the window title's "(N)".
 * A finished reply is never in it.
 */
export function useNeedsYouSurfaces(): NeedsYouEntry[] {
  const list = useNeedsYouList();
  const ids = list.map((e) => e.sessionId).join('\n');
  useEffect(() => { preload().reportNeedsYou(ids ? ids.split('\n') : []); }, [ids]);
  return list;
}
