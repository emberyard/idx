import { RECALL } from '#config';
import { useEffect } from 'react';
import { create } from 'zustand';
import type { HostClient } from '../host/rpc';
import { useClient } from '../store/context';
import { useCatchUp } from '../store/resync';

/** ticket 1555: chats the agents saved per folder (one number per project row), from the one cached `recall.counts` call. Unknown = absent, never 0. */
export const useOutsideCounts = create<{ known: boolean; byFolder: Readonly<Record<string, { chats: number; lastActivityAt: number }>> }>(() => ({ known: false, byFolder: {} }));

export const trimFolder = (p: string): string => (p.length > 1 ? p.replace(/\/+$/, '') : p);

/** The count for a folder, or undefined (not known, or none). */
export const useOutsideCount = (folder: string): number | undefined => useOutsideCounts((s) => (s.known ? s.byFolder[trimFolder(folder)]?.chats : undefined));

let last = 0;
let busy = false;
export function resetOutsideCounts(): void { last = 0; busy = false; useOutsideCounts.setState({ known: false, byFolder: {} }); }

/** One call for the whole table, never per row; asked when the surface opens and when the window comes back, at most every `RECALL.counts.windowMinMs`. */
function ask(client: HostClient): void {
  if (busy || Date.now() - last < RECALL.counts.windowMinMs) return;
  busy = true; last = Date.now();
  void client.call('recall.counts', {}).then((r) => {
    const byFolder: Record<string, { chats: number; lastActivityAt: number }> = {};
    if (r.known) for (const f of r.folders) byFolder[trimFolder(f.folder)] = { chats: f.chats, lastActivityAt: f.lastActivityAt };
    useOutsideCounts.setState({ known: r.known, byFolder });
  }, () => undefined).finally(() => { busy = false; });
}

export function useOutsideCountsSync(): void {
  const client = useClient();
  useEffect(() => {
    ask(client);
    const onFocus = (): void => ask(client);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [client]);
  useCatchUp('outside-counts', () => { last = 0; busy = false; ask(client); });
}
