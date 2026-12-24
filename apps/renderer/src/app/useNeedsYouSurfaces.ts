import { useEffect } from 'react';
import { preload } from '../host/preload';
import { useNeedsYouList } from '../store/attention';

/**
 * ticket 636: the single Needs you list (`needsYouList`: approve, answer, error) is reported to main for the Dock badge (main counts the union over
 * its windows). A finished reply is never in it. ticket 1950: the window title says no number.
 */
export function useNeedsYouSurfaces(): void {
  const ids = useNeedsYouList().map((e) => e.sessionId).join('\n');
  useEffect(() => { preload().reportNeedsYou(ids ? ids.split('\n') : []); }, [ids]);
}
