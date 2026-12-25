import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { Connection } from '@idx/phone-core';
import { PHONE_CONNECTION } from '@idx/protocol/config-phone-connection';
import { restoreChat, saveChat } from './cache';
import { liveConnection, onWake } from './live';
import { loadChat, loadEarlierPage } from './net';
import { openStoreOf } from './phoneStore';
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

const SAVE_AFTER_MS = PHONE_CONNECTION.savedChats.saveAfterMs;
const connectionFor = (given: Connection | undefined): Connection | null => given ?? liveConnection();

/**
 * ticket 1904: a finger is down on a chat's row: its saved copy is read and the Mac is asked now, about 100 ms before the page starts to slide in, so none
 * of it runs during the slide. The page uses that same read. Safe to call for a tap that becomes a scroll: a chat already read since is not read again.
 */
const WARM_MS = 2000;
let warm: { id: string; at: number; read: Promise<void> } | null = null;
export function warmChat(chatId: string): void {
  if (warm?.id === chatId && Date.now() - warm.at < WARM_MS) return;
  restoreChat(chatId);
  const c = liveConnection();
  if (c?.state !== 'online') return;
  const read = loadChat(c, chatId);
  read.catch(() => undefined);
  warm = { id: chatId, at: Date.now(), read };
}
function readNow(c: Connection, chatId: string): Promise<void> {
  const w = warm;
  warm = null;
  return w?.id === chatId && Date.now() - w.at < WARM_MS ? w.read : loadChat(c, chatId);
}

/**
 * Ticket 1899: loads a chat and keeps it fresh: the saved copy in the first frame, then ONE read when the chat opens and one per reconnect
 * or return to the front. A screen that uses this must not call `loadChat` itself for those. `given` = the screen's own connection.
 */
export function useChatLoad(chatId: string, given?: Connection): ChatLoad {
  const loaded = useApp((s) => s.chats[chatId]?.loaded === true);
  const rows = useApp((s) => (s.chats[chatId]?.messages.length ?? 0) > 0);
  const earlier = useApp((s) => s.chats[chatId]?.earlier === true);
  const conn = useApp((s) => s.conn);
  const [failed, setFailed] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const turn = useRef(0);

  // Before the first paint: no blank thread while the Mac is asked.
  useLayoutEffect(() => { restoreChat(chatId); }, [chatId]);

  const load = useCallback(() => {
    const c = connectionFor(given);
    if (!c) return;
    const mine = (turn.current += 1);
    setFailed(false);
    void readNow(c, chatId).then(
      // A moment later, so writing the copy never holds up the rows being drawn.
      () => { if (mine === turn.current) { const mac = openStoreOf(); setTimeout(() => saveChat(chatId, mac), SAVE_AFTER_MS); } },
      () => { if (mine === turn.current) setFailed(true); },
    );
  }, [given, chatId]);

  useEffect(() => {
    if (useApp.getState().conn === 'online') load();
    // A new socket (events were missed), or the app is back in front on the same one.
    const offs = [connectionFor(given)?.onOnline?.(load), onWake(load)];
    const mac = openStoreOf();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'background') saveChat(chatId, mac); });
    return () => {
      turn.current += 1;
      for (const off of offs) off?.();
      sub.remove();
      saveChat(chatId, mac); // what arrived while it was open
    };
  }, [given, chatId, load]);

  const busy = useRef(false);
  const loadEarlier = useCallback(async (): Promise<boolean> => {
    const c = connectionFor(given);
    if (!c || busy.current) return false;
    busy.current = true;
    setLoadingEarlier(true);
    try {
      return await loadEarlierPage(c, chatId);
    } catch {
      return false; // the next pull at the top tries again
    } finally {
      busy.current = false;
      setLoadingEarlier(false);
    }
  }, [given, chatId]);

  const away = conn === 'offline' || conn === 'unpaired';
  const state: ChatLoadState = loaded ? 'ready' : rows ? 'cached' : failed || away ? 'failed' : 'loading';
  // Before the Mac answered it is not known what is above the saved copy.
  const hasEarlier = loaded && earlier && conn === 'online';
  // One object while nothing changed: the thread that takes it is not drawn again when only the screen around it is.
  return useMemo(() => ({ state, loadEarlier, hasEarlier, loadingEarlier, retry: load }), [state, loadEarlier, hasEarlier, loadingEarlier, load]);
}
