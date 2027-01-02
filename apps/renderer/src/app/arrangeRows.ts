import { GROUPS } from '#config';
import type { Actions } from '../store/actions';
import type { IdxState } from '../store/store';
import { arrangeChats, type ArrangeMode, type Edge, moveChat } from '../store/placement';

export interface ArrangeRow { id: string; /** In the chat menu, under "Arrange chats". */ label: string; /** In the command palette, where it stands alone. */ palette: string; run: () => void }

/** The ways to rearrange the open chats without the mouse, for the chat menu and the command palette. Only what would change something and fits is listed. */
export function arrangeRows(s: IdxState, actions: Pick<Actions, 'arrangeChats' | 'moveChatTo' | 'toggleFillChat'>, chat: string | null): { modes: ArrangeRow[]; moves: ArrangeRow[]; fill: ArrangeRow[] } {
  const cols = s.activeProjectId && s.view === 'chat' ? s.columns[s.activeProjectId] : undefined;
  const area = s.chatArea;
  const at = cols?.slots.indexOf(chat) ?? -1;
  if (!cols || !area || cols.slots.length < 2 || s.columnFit < 2 || at < 0) return { modes: [], moves: [], fill: [] };
  const c = GROUPS.copy;
  const fill = cols.full ? c.unfill : c.fill;
  return {
    modes: (['row', 'col', 'grid'] as const satisfies readonly ArrangeMode[]).filter((m) => arrangeChats(cols, area, m))
      .map((m) => ({ id: `arrange-${m}`, label: c.arrangeModes[m], palette: c.paletteArrange(c.arrangeModes[m]), run: () => actions.arrangeChats(m) })),
    moves: cols.full ? [] : (['left', 'right', 'top', 'bottom'] as const satisfies readonly Edge[]).filter((e) => moveChat(cols, area, at, e))
      .map((e) => ({ id: `move-chat-${e}`, label: c.moveChat[e], palette: c.moveChat[e], run: () => actions.moveChatTo(e, at) })),
    fill: [{ id: 'whole-view', label: fill, palette: fill, run: () => actions.toggleFillChat(at) }],
  };
}
