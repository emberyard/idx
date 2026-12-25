import { useCallback, useEffect } from 'react';
import type { Connection } from '@idx/phone-core';
import { APPROVAL_FLOW } from '@idx/protocol/config-approval-card';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { attentionMark, laterFromInbox, tidyFromInbox } from './net';
import { keptTidies, sendTidy, useArmedAction, type KeptTidy } from './safeAllow';
import { upsertSession, useApp } from './store';
import { hideRows, markSent } from './workList';

/** One Later or Archive on its way. The Mac is always asked first whether the chat has something new to say. */
function sendKeptTidy(conn: Connection, t: KeptTidy): void {
  const id = t.chatId;
  const later = t.say === 'later';
  const act = later ? () => laterFromInbox(conn, id) : async () => { upsertSession(await conn.call('session.archive', { id })); };
  sendTidy(t, (wanted) => tidyFromInbox(conn, id, t.mark, act, wanted), later ? PHONE_WORDS.later.failed : PHONE_V2.copy.archiveFailed);
}

/** The app started (or came back to this Mac): Later and Archive that never reached it are tried again, or said as not done. */
export function restoreTidies(conn: Connection): void {
  for (const t of keptTidies()) {
    hideRows([t.chatId]);
    markSent(t.chatId);
    sendKeptTidy(conn, t);
  }
}

/**
 * Ticket 2010: Later and Archive from a list, the same on the Inbox, Chats and a project's page: the row leaves at once, the Mac hears of
 * it when Undo is over. `note`, `cancel` and `arm` are the list's Undo line.
 */
export function useTidy(conn: Connection | undefined) {
  const { note, cancel, arm } = useArmedAction(PHONE_V2.undoMs);
  const tidy = useCallback((id: string, say: KeptTidy['say'], words: string): void => {
    if (!conn) return;
    // What the chat wanted when it was pressed: a request that arrives during the Undo time keeps the chat where it is.
    const mark = attentionMark(useApp.getState().attention, id);
    hideRows([id]);
    arm(words, () => {
      markSent(id);
      sendKeptTidy(conn, { chatId: id, say, mark, at: Date.now() });
    });
  }, [conn, arm]);
  const later = useCallback((id: string) => tidy(id, 'later', PHONE_WORDS.later.undo), [tidy]);
  const archive = useCallback((id: string) => tidy(id, 'archive', PHONE_NATIVE.inbox.undoArchive), [tidy]);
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
