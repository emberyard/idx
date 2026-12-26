import { HOME_PAGE } from '@idx/protocol/config-home';
import type { ChatResult } from '@idx/protocol/schemas';
import { PHONE_REMOTE } from '#config';
import { useEffect, useRef, useState } from 'react';
import { useClient, useIdx } from '../store/context';
import { startOfLocalDay } from './inboxModel';
import { useResync } from '../store/resync';

/**
 * ticket 1163: Done today = `session.results` since local midnight (the host returns at most `PHONE_REMOTE.results.catchupMax`). Asked when the
 * page opens, again `HOME_PAGE.resultsDebounceMs` after any chat leaves Working (a turn just finished), and when the connection comes back.
 * One quiet failure keeps the last answer: an empty list is never invented.
 */
export function useDoneToday(): { results: readonly ChatResult[]; loaded: boolean } {
  const client = useClient();
  const connection = useIdx((s) => s.connection);
  // The ids that are Working, as one string: it changes only when a chat starts or stops, never with a streamed word.
  const workingKey = useIdx((s) => Object.values(s.sessions).filter((x) => x.status === 'working').map((x) => x.id).sort().join(','));
  const [state, setState] = useState<{ results: readonly ChatResult[]; loaded: boolean }>({ results: [], loaded: false });
  const first = useRef(true);
  const sync = useResync('done-today');
  useEffect(() => {
    if (connection !== 'open') return;
    let alive = true;
    const run = (): void => {
      client.call('session.results', { since: startOfLocalDay(Date.now()), limit: PHONE_REMOTE.results.catchupMax })
        .then((results) => { if (alive) setState({ results: Array.isArray(results) ? results : [], loaded: true }); })
        .catch(() => { if (alive) setState((s) => ({ ...s, loaded: true })); });
    };
    // The first ask is at once; a later change of the Working set waits for the host to write the result row.
    const timer = window.setTimeout(run, first.current ? 0 : HOME_PAGE.resultsDebounceMs);
    first.current = false;
    return () => { alive = false; window.clearTimeout(timer); };
  }, [client, connection, workingKey, sync]);
  return state;
}
