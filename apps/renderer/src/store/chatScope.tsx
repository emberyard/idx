import { createContext, useContext } from 'react';
import { useIdx } from './context';
import { selectActiveSessionId } from './selectors';

/**
 * ticket 217: which chat a chat view (header, transcript, composer, its pickers) shows. The store still has ONE focused chat
 * per project (`activeSessionByProject`; the shortcuts and actions act on it), but several chat views can be on screen
 * at once (columns). Each column wraps its view in a scope; a view outside any scope (Home, a pop-out, the single
 * column of a narrow window) follows the focused chat exactly as before.
 *
 * `sessionId === null` inside a scope is a draft column (a new chat nobody has sent into yet).
 */
export interface ChatScope {
  sessionId: string | null;
  /** This view's chat is the focused one: the only view that owns keys, composer focus and a pending card's focus. */
  focused: boolean;
  /** 0-based slot of this view and how many chat views are on screen (1 = no columns). */
  column: number;
  columns: number;
  /** The approvals rail is docked beside the columns (else its list is the "Needs you" sheet in the focused column's header). */
  rail: boolean;
  /** A placed chat too narrow for its panel buttons: they are rows of its ... menu instead. */
  tuck?: boolean;
  /** ticket 1602: the draft box on Home. Its first send goes to the all-projects coordinator (the CEO chat), never to a chat or project in front. */
  coordinator?: boolean;
  /** ticket 2035: the chat is read beside the Inbox list, which draws its header (Open chat, Mark reviewed). */
  reader?: boolean;
}

const ChatScopeContext = createContext<ChatScope | null>(null);
export const ChatScopeProvider = ChatScopeContext.Provider;
export const useChatScope = (): ChatScope | null => useContext(ChatScopeContext);

/** The chat this view shows: its column's chat, else the focused chat of the window's project. */
export function useChatSessionId(): string | null {
  const scope = useContext(ChatScopeContext);
  const active = useIdx(selectActiveSessionId);
  return scope ? scope.sessionId : active;
}

/** True outside columns, and in the focused column: the view that handles window-level keys and takes composer focus. */
export const useChatFocused = (): boolean => useContext(ChatScopeContext)?.focused ?? true;
