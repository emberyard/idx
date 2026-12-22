import { MASTER_CHAT } from '#config';
import type { WorkCounts, WorkRow } from '@idx/protocol/schemas';
import { useCallback, useEffect, useState } from 'react';
import { useClient } from '../store/context';
import { useCatchUp } from '../store/resync';

/**
 * ticket 1587 (slice 3): the work list for the All chats page: the items of one project (or every project), read from the host and read again on every
 * `work.changed`. Nothing is read while the switch is off. The counts are the host's (`work.counts`), never counted here.
 */
export function useWorkRows(projectId: string | null, on: boolean): { rows: WorkRow[]; counts: WorkCounts | null } {
  const client = useClient();
  const [state, setState] = useState<{ rows: WorkRow[]; counts: WorkCounts | null }>({ rows: [], counts: null });
  const read = useCallback(() => {
    const scope = projectId === null ? { all: true } : { projectId };
    void Promise.all([
      client.call('work.list', { ...scope, includeDone: true, limit: MASTER_CHAT.limits.listMax }),
      client.call('work.counts', projectId === null ? {} : { projectId }),
    ]).then(([rows, counts]) => setState({ rows: Array.isArray(rows) ? rows : [], counts: counts ?? null }), () => undefined);
  }, [client, projectId]);
  useEffect(() => {
    if (!on) { setState((s) => (s.rows.length === 0 && s.counts === null ? s : { rows: [], counts: null })); return; }
    read();
    return client.on('work.changed', read);
  }, [client, on, read]);
  useCatchUp('work-board', () => { if (on) read(); });
  return state;
}
