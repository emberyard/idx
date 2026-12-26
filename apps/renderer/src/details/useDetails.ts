import { paneKey, useFilesView } from '../panes/paneStore';
import { DETAILS } from '#config';
import { useCallback } from 'react';
import type { Actions } from '../store/actions';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { detailsMemory, useChatDetails } from './detailsMemory';
import { type ItemRef, itemKey, sameItem } from './itemRef';
import { useSubagentBoard } from '../subagents/boardStore';
import { useMemoryShown } from './memoryShown';
import { showAgentRun } from '../agentruns/agentsMemory';
import { type FocusAsk, focusAsk, moveFocus } from '../ui/focusPolicy';

/** The chip that opened the item showing now: Esc in the panel goes back to it (design 4.3). Module state: one panel per window. */
let opener: { chat: string; ref: ItemRef } | null = null;

const chipOf = (o: { chat: string; ref: ItemRef }): HTMLElement | null =>
  document.querySelector<HTMLElement>(`[data-detail-chip="${CSS.escape(`${o.ref.kind}:${o.ref.id}`)}"][data-chat="${CSS.escape(o.chat)}"]`);

/**
 * Keyboard open moves focus to the item header (the tab in front); a mouse open leaves focus alone. Retries while the tab mounts. With `want`
 * (the item's key) it waits for THAT tab to be in front: right after an open the strip has not re-rendered yet, so the header on the page is
 * still the previous item's tab, which can leave the strip a moment later and drop focus on the page.
 */
export function focusDetailsHeader(tries: number = DETAILS.focusRetries, want?: string, asked: FocusAsk = focusAsk()): void {
  const el = document.querySelector<HTMLElement>('[data-details-header]');
  if (el && (want == null || el.dataset['tabId'] === want)) { moveFocus(el, asked); return; }
  if (tries > 0) requestAnimationFrame(() => focusDetailsHeader(tries - 1, want, asked));
}

/**
 * Show an item in the chat's Details panel and bring the panel forward (a click or a key of the user's; nothing calls this by itself). The
 * non-hook form, so a terminal path or a plain function can open a file in Details too. A key press moves focus to the item header; a click does not.
 */
export function showInDetails(actions: Pick<Actions, 'openPanel'>, chat: string, ref: ItemRef, by: 'mouse' | 'keyboard' = 'mouse'): void {
  // A sub-agent run opens in the Agents group, never in Opened.
  if (ref.kind === 'agent') { showAgentRun(actions, chat, ref.id); return; }
  opener = { chat, ref };
  useSubagentBoard.getState().set(false); // ticket 704: an item opened on purpose replaces the board
  useMemoryShown.getState().set(null); // and a view about the chat
  detailsMemory.open(chat, ref);
  actions.openPanel('details');
  if (by === 'keyboard') { if (ref.kind === 'file') focusFile(ref.id); else focusDetailsHeader(DETAILS.focusRetries, itemKey(ref)); }
}

/** ticket 1899: a file opened by key: the focus goes to the file itself, so the arrows step through the answer's files at once ([ and ], W and Esc work there too). */
function focusFile(path: string, tries: number = DETAILS.focusRetries, asked: FocusAsk = focusAsk()): void {
  const el = document.querySelector<HTMLElement>('[data-details-body] [data-testid="file-view"]');
  if (el?.dataset['path'] === path) { moveFocus(el, asked); return; }
  if (tries > 0) requestAnimationFrame(() => focusFile(path, tries - 1, asked));
}

/**
 * What a chip (or a tray row, or the panel) does with Details for one chat. Nothing here runs by itself: every call is a click or a
 * key of the user's. `open` shows the item (an open tab comes to the front, a new one opens as a tab at the end) and brings the panel forward;
 * `toggle` is the chip's click: the item that is already showing closes (and the panel with it when nothing else is open).
 */
export function useDetails(chat: string | null) {
  const actions = useActions();
  const store = useIdxStore();
  const details = useChatDetails(chat);
  const onFiles = useIdx((s) => s.rightPanel.open && s.rightPanel.tab === 'files');
  const view = useFilesView(useIdx(paneKey));
  const showing = onFiles && view === 'opened';

  const open = useCallback((ref: ItemRef, by: 'mouse' | 'keyboard' = 'mouse') => {
    if (!chat) return;
    showInDetails(actions, chat, ref, by);
  }, [actions, chat]);

  /** ticket 1338: closing a tab never closes the pane; the last one leaves the pane's empty state. */
  const closeItem = useCallback((ref: ItemRef) => {
    if (!chat) return;
    detailsMemory.close(chat, ref);
  }, [chat]);

  /** A chip clicked again closes the item it showed; when that was the last tab, the pane goes too (the chip opened it). */
  const toggle = useCallback((ref: ItemRef, by: 'mouse' | 'keyboard' = 'mouse') => {
    if (chat && showing && sameItem(detailsMemory.get(chat).active, ref)) {
      closeItem(ref);
      if (detailsMemory.tabs(chat).length === 0) actions.closePanel();
    } else open(ref, by);
  }, [actions, chat, showing, open, closeItem]);

  /** Esc in the panel: the panel closes (what was open stays remembered) and focus goes back to the chip that opened it, else the message box. */
  const dismiss = useCallback(() => {
    actions.closePanel();
    const chip = opener && opener.chat === chat ? chipOf(opener) : null;
    if (chip) chip.focus();
    else store.setState((s) => ({ composerFocus: s.composerFocus + 1 }));
  }, [actions, chat, store]);

  /** Back (-1) or forward (+1) through the items shown. Keeps the opener, so Esc still returns to the chip that started this. */
  const go = useCallback((d: 1 | -1) => {
    if (!chat) return;
    if (detailsMemory.go(chat, d)) actions.openPanel('details');
  }, [actions, chat]);

  return { details, showing, open, toggle, closeItem, dismiss, go, isActive: (ref: ItemRef) => showing && sameItem(details.active, ref) };
}

/** Esc on a chip that focus came back to: on to the message box. */
export function useFocusComposer(): () => void {
  const store = useIdxStore();
  return useCallback(() => store.setState((s) => ({ composerFocus: s.composerFocus + 1 })), [store]);
}

export const _resetOpenerForTests = (): void => { opener = null; };
