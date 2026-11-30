import type { PanelTab } from '../host/rpc';
import type { FocusPane } from './closeFocused';
import type { IdxState } from './store';

/**
 * ticket 461, narrowed by ticket 633: ⌘T makes a new item in the focused AREA only, like a browser or VS Code: a terminal when
 * the terminal has it (a right-panel Terminal tab or the terminal drawer), a Browser tab when the Browser panel has it, a chat
 * in this project from the chat side (composer, transcript, sidebar, project strip, or nothing focused). Files / Diff have no
 * tabs: `none`, a quiet note, never a chat in another area. The area comes from the same source as ⌘W (`focusedArea`: the
 * focused element's `data-close-pane`, else the last area that had focus, so a just-closed panel still owns the key; keys
 * pressed in a Browser page arrive from main as the `newTab` action in desktop/src/main/browser/browser-keys.ts).
 */
export type NewTarget = 'terminal' | 'browser' | 'chat' | 'none';

type NewState = Pick<IdxState, 'view' | 'activeProjectId' | 'rightPanel' | 'drawer'>;

/** `kind`: the panel group in focus (`focusedKind`); without one the panel's last asked tab decides. */
export function newTarget(s: NewState, pane: FocusPane, kind?: PanelTab | null): NewTarget {
  if (s.view !== 'chat' || !s.activeProjectId) return 'chat';
  if (pane === 'drawer') return 'terminal';
  if (pane === 'panel') {
    // The focused group's kind, open or just closed with its last tab (the group keeps the key).
    const t = kind ?? s.rightPanel.tab;
    if (t === 'terminal') return 'terminal';
    if (t === 'browser') return 'browser';
    return 'none';
  }
  return 'chat';
}
