import { useCallback, useEffect } from 'react';
import type { Connection } from '@idx/phone-core';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { attentionMark, laterFromInbox, tidyFromInbox } from './net';
import { sendTidy, useArmedAction } from './safeAllow';
import { upsertSession, useApp } from './store';
import { hideRows, markSent } from './workList';

/**
 * Ticket 2010: Later and Archive from a list, the same on the Inbox, Chats and a project's page: the row leaves at once, the Mac hears of
 * it when Undo is over. `note`, `cancel` and `arm` are the list's Undo line.
 */
export function useTidy(conn: Connection | undefined) {
  const { note, cancel, arm } = useArmedAction(PHONE_V2.undoMs);
  const tidy = useCallback((id: string, words: string, say: string, run: (c: Connection) => Promise<unknown>, failed: string): void => {
    if (!conn) return;
    hideRows([id]);
    arm(words, () => {
      markSent(id);
      const mark = attentionMark(useApp.getState().attention, id);
      sendTidy(id, say, (wanted, again) => tidyFromInbox(conn, id, mark, () => run(conn), wanted, again), failed);
    });
  }, [conn, arm]);
  const later = useCallback((id: string) => tidy(id, PHONE_WORDS.later.undo, 'later', (k) => laterFromInbox(k, id), PHONE_WORDS.later.failed), [tidy]);
  const archive = useCallback((id: string) => tidy(id, PHONE_NATIVE.inbox.undoArchive, 'archive', async (k) => { upsertSession(await k.call('session.archive', { id })); }, PHONE_V2.copy.archiveFailed), [tidy]);
  return { note, cancel, arm, later, archive };
}

/** A list's note clears by itself, but only once the person has had it in front of them. */
export function useNoteFades(front: boolean): void {
  const note = useApp((x) => x.inboxNote);
  useEffect(() => {
    if (!note || !front) return undefined;
    const t = setTimeout(() => useApp.setState((x) => (x.inboxNote === note ? { inboxNote: null } : {})), APPROVAL_FLOW.sentLineMs);
    return () => clearTimeout(t);
  }, [note, front]);
}
