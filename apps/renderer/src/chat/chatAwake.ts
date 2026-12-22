import { useEffect } from 'react';
import { create } from 'zustand';
import type { HostClient } from '../host/rpc';
import { useClient } from '../store/context';
import { useCatchUp } from '../store/resync';

/**
 * ticket 1265: "Keep this Mac awake for this chat" (the chat's ⋯ menu). The host keeps the list (in memory: quitting the app lets go) and
 * tells main, which holds the power blocker; this mirrors the list for the menu's check mark.
 */
/** An older host (or none) answers without a list: nothing is held. */
const idsOf = (r: { ids?: unknown } | null | undefined): string[] => (Array.isArray(r?.ids) ? r.ids.filter((x): x is string => typeof x === 'string') : []);

const useHeld = create<{ ids: string[]; loaded: boolean }>(() => ({ ids: [], loaded: false }));

export function useChatAwake(sessionId: string | null): { on: boolean; toggle: () => void } {
  const client = useClient();
  const ids = useHeld((s) => s.ids);
  const loaded = useHeld((s) => s.loaded);
  useEffect(() => {
    if (loaded) return;
    void client.call('power.chatAwake', {}).then((r) => useHeld.setState({ ids: idsOf(r), loaded: true }), () => useHeld.setState({ loaded: true }));
  }, [client, loaded]);
  useCatchUp('chat-awake', async () => { useHeld.setState({ ids: idsOf(await client.call('power.chatAwake', {})), loaded: true }); });
  const on = sessionId !== null && ids.includes(sessionId);
  return { on, toggle: () => { if (sessionId) void setChatAwake(client, sessionId, !on); } };
}

export async function setChatAwake(client: HostClient, sessionId: string, on: boolean): Promise<void> {
  const r = await client.call('power.chatAwake', { sessionId, on });
  useHeld.setState({ ids: idsOf(r), loaded: true });
}
