import { SEARCH } from '#config';
import { LIBRARY } from '@idx/protocol/config-search';
import { useEffect, useState } from 'react';
import { useClient } from '../store/context';

/**
 * ticket 700, ticket 1946: while a search is typed, the one line that says results may be incomplete (the message index or the past chats are still
 * being read, or past chats are off). ⌘K and All chats say it in the same words. null = nothing to say.
 */
export function useIndexNote(on: boolean, query: string): string | null {
  const client = useClient();
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!on) { setNote(null); return; }
    let live = true;
    Promise.all([
      client.call('search.status', {}).catch(() => null),
      client.call('recall.status', {}).catch(() => null),
    ]).then(([search, recall]) => {
      if (!live) return;
      if (search?.state === 'building') setNote(SEARCH.copy.paletteBuilding(search.indexed, search.total));
      else if (recall && recall.enabled === false) setNote(LIBRARY.copy.indexOff);
      else if (recall && recall.state === 'building') setNote(LIBRARY.copy.recallBuilding);
      else setNote(null);
    });
    return () => { live = false; };
  }, [client, on, query]);
  return note;
}
