import { MASTER_CHAT, WORK_STATES, type WorkState } from '@idx/protocol/config-master';
import type { WorkRow } from '../host/rpc';

const C = MASTER_CHAT.master.copy;

export interface WorkGroup {
  key: string;
  label: string;
  /** Set when the group is a state (no thread names in the list); absent for a named thread. */
  state?: WorkState;
  rows: WorkRow[];
}

/**
 * ticket 1587: the Work column's groups. When ANY item has a thread name (`group`) the column groups by it (header rows, no folds): threads in the
 * order the host's list reaches them (so the thread holding what needs you comes first), items without a name last under one quiet header. With no
 * thread name anywhere it groups by state, as before. Closed items are cut to `doneShown` in total (the host's count says how many there are).
 */
export function workGroups(rows: readonly WorkRow[], doneShown: number): WorkGroup[] {
  let doneLeft = doneShown;
  const shown = rows.filter((r) => { if (r.state !== 'done') return true; if (doneLeft <= 0) return false; doneLeft -= 1; return true; });
  if (shown.some((r) => r.group)) {
    const order: string[] = [];
    const by = new Map<string, WorkRow[]>();
    for (const r of shown) {
      const k = r.group ?? '';
      if (!by.has(k)) { by.set(k, []); if (k !== '') order.push(k); }
      by.get(k)!.push(r);
    }
    const keys = by.has('') ? [...order, ''] : order;
    return keys.map((k) => ({ key: `g:${k}`, label: k === '' ? C.noGroup : k, rows: by.get(k)! }));
  }
  return WORK_STATES.map((state) => ({ key: state, label: C.groupLabel[state], state, rows: shown.filter((r) => r.state === state) })).filter((g) => g.rows.length > 0);
}
