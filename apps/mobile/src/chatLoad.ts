import { useCallback, useEffect, useState } from 'react';
import type { Connection } from '@idx/phone-core';
import { liveConnection } from './live';
import { loadChat } from './net';
import { useApp } from './store';

/**
 * `ready` = the rows came from the Mac since the app started. `cached` = the copy saved on this phone is on screen while the Mac is asked
 * (or cannot be reached). `loading` = nothing to show yet. `failed` = nothing to show and the Mac said no or is not reachable.
 */
export type ChatLoadState = 'cached' | 'loading' | 'ready' | 'failed';
export interface ChatLoad {
  state: ChatLoadState;
  /** Reads the 80 rows before the oldest one held and puts them above it. False = nothing was added. Safe to call while one runs. */
  loadEarlier: () => Promise<boolean>;
  hasEarlier: boolean;
  loadingEarlier: boolean;
  /** Asks the Mac again (after `failed`). */
  retry: () => void;
}

/** Ticket 1899: loads a chat and keeps it fresh. A screen that uses this must not call `loadChat` itself. Minimal body for now. */
export function useChatLoad(chatId: string, given?: Connection): ChatLoad {
  const loaded = useApp((s) => s.chats[chatId]?.loaded === true);
  const online = useApp((s) => s.conn === 'online');
  const [failed, setFailed] = useState(false);
  const retry = useCallback(() => {
    const conn = given ?? liveConnection();
    if (!conn) return;
    setFailed(false);
    void loadChat(conn, chatId).catch(() => setFailed(true));
  }, [given, chatId]);
  useEffect(() => { if (online) retry(); }, [online, retry]);
  return { state: loaded ? 'ready' : failed ? 'failed' : 'loading', loadEarlier: async () => false, hasEarlier: false, loadingEarlier: false, retry };
}
