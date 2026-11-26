import { USAGE_SAMPLES } from '#config';
import { useEffect, useState } from 'react';
import { useAccountMeta } from '../accounts/meta';
import { useClient, useIdx } from '../store/context';
import { kindInfo } from '../store/profiles';

/**
 * Details opening for a chat on a Claude account: when that account's newest reading is older than `USAGE_SAMPLES.detailsStaleAfterMs`,
 * ask the host for ONE more read of it (`usage.recheck` with `reason: 'details'`; no prompt is sent). The host keeps the once-per-minute
 * limit across every window, skips an agent that is off or not installed, and the new figures arrive by the usual `account.usage` event.
 * Returns true while the read runs, so the view can show the figure's age instead of hiding it.
 */
export function useFreshLimitReading(sessionId: string): boolean {
  const client = useClient();
  const profile = useIdx((s) => s.profiles.find((p) => p.id === s.sessions[sessionId]?.profileId));
  const [busy, setBusy] = useState(false);
  const id = profile?.id;
  const usable = profile !== undefined && profile.available !== false && profile.off !== true && kindInfo(profile).agent === 'claude';
  useEffect(() => {
    if (!id || !usable) return;
    const u = useAccountMeta.getState().usage[id];
    const newest = Math.max(u?.updatedAt ?? 0, ...(u?.windows ?? []).map((w) => w.at ?? 0));
    if (newest > 0 && Date.now() - newest < USAGE_SAMPLES.detailsStaleAfterMs) return;
    let live = true;
    setBusy(true);
    void client.call('usage.recheck', { accountId: id, reason: 'details' }).catch(() => undefined).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [client, id, usable]);
  return busy;
}
