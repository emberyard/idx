import { HOME_PAGE } from '@idx/protocol/config-home';
import { useEffect } from 'react';
import { useClient, useIdxStore } from '../store/context';
import { loadMessages } from '../store/hydrate';

/**
 * ticket 1179 (polish I6): a Working row names the live step ("Running tests", "Reading cart.ts"). That step is read from the chat's messages, which a window
 * only has for chats it opened. So the first time a working chat is listed here its newest page is loaded (the same call opening the chat makes), a few at a
 * time; from then on the host's events keep it current like any chat. A chat that already has messages (or is loading them) is left alone.
 */
export function useWorkingMessages(ids: readonly string[]): void {
  const client = useClient();
  const store = useIdxStore();
  const key = ids.join(',');
  useEffect(() => {
    let cancelled = false;
    const queue = ids.filter((id) => !store.getState().messagesLoad[id]);
    const worker = async (): Promise<void> => {
      for (;;) {
        const id = queue.shift();
        if (id === undefined || cancelled) return;
        if (store.getState().messagesLoad[id]) continue;
        await loadMessages(client, store, id);
      }
    };
    for (let i = 0; i < Math.min(HOME_PAGE.requestFetchMax, queue.length); i++) void worker();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, client, store]);
}
