import { useMemo } from 'react';
import { useIdx, useIdxStore } from '../store/context';
import { turnList } from '../store/turn';
import { usePrefs } from '../theme/prefs';

/**
 * ticket 502: every chat's turn. The store changes on every streamed message, so the list is rebuilt only when this signature (id, turn,
 * flag per chat; a few bytes each) changes. `reminderDue` is not part of it: rows ask `useTurn` for that.
 */
export function useTurnEntries() {
  const store = useIdxStore();
  const marks = usePrefs((s) => s.turnMarks);
  const sig = useIdx((s) => turnList(s, marks, 0).map((x) => `${x.session.id}|${x.info.turn}|${x.info.cause}|${x.info.flagged ? 1 : 0}|${x.info.remindAt ?? ''}`).join(','));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the signature stands for the state it was read from
  return useMemo(() => turnList(store.getState(), marks, 0), [store, marks, sig]);
}
