import type { FocusPane } from './closeFocused';
import type { IdxState } from './store';

/**
 * ticket 461: ⌘T makes a new item of the kind that has focus, like a browser or VS Code: a terminal when the terminal has it
 * (a right-panel Terminal tab or the terminal drawer), a Browser tab when the Browser panel has it, else a chat in this
 * project (the composer, transcript, sidebar, Files / Diff panel, or nothing focused). The focus comes from the same
 * source as ⌘W (`FocusPane`: `data-close-pane`, the last click when nothing is focused; keys pressed in a Browser page
 * arrive from main as the `newTab` action in desktop/src/main/browser/browser-keys.ts).
 */
export type NewTarget = 'terminal' | 'browser' | 'chat';

type NewState = Pick<IdxState, 'view' | 'activeProjectId' | 'rightPanel' | 'drawer'>;

export function newTarget(s: NewState, pane: FocusPane): NewTarget {
  if (s.view !== 'chat' || !s.activeProjectId) return 'chat';
  if (pane === 'drawer' && s.drawer.open) return 'terminal';
  if (pane === 'panel' && s.rightPanel.open) {
    if (s.rightPanel.tab === 'terminal') return 'terminal';
    if (s.rightPanel.tab === 'browser') return 'browser';
  }
  return 'chat';
}
