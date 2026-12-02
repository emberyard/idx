import { create } from 'zustand';
import type { MenuEntry } from '../ui';

/**
 * ticket 1600: "All actions..." in a chat menu opens the command palette on THIS chat's actions. The menu that asked hands over the whole old
 * list (its Copy and More groups, Chat width, Detail level, Commit, Phone ...) as plain rows, with the same words and keys, so nothing the long
 * menu held is lost; the palette flattens the groups and runs the row's own handler.
 */
export interface ChatPaletteRow { id: string; label: string; keys?: string; hint?: string; /** A switch that is on (Allow phone access): the palette row says On. */ on?: boolean; run(): void }

/** Groups that only held other rows (Copy, More): their children are listed as they are. Any other submenu prefixes its rows ("Chat width: Wide"). */
const TRANSPARENT: readonly string[] = ['copy-group', 'more-group'];

export function flattenMenu(entries: readonly MenuEntry[], prefix = ''): ChatPaletteRow[] {
  const out: ChatPaletteRow[] = [];
  for (const e of entries) {
    if (e.kind !== 'item' || e.disabled || e.keepOpen) continue;
    const label = prefix ? `${prefix}: ${e.label}` : e.label;
    if (e.submenu) {
      out.push(...flattenMenu(e.submenu, TRANSPARENT.includes(e.id) ? prefix : label));
      continue;
    }
    const hint = e.description ?? e.tooltip;
    out.push({ id: e.id, label, run: e.onSelect, ...(e.keys ? { keys: e.keys } : {}), ...(hint ? { hint } : {}), ...(e.checked ? { on: true } : {}) });
  }
  return out;
}

interface Store { sessionId: string | null; rows: readonly ChatPaletteRow[]; set(sessionId: string, rows: readonly ChatPaletteRow[]): void }
export const useChatPalette = create<Store>((set) => ({ sessionId: null, rows: [], set: (sessionId, rows) => set({ sessionId, rows }) }));

/** Hand the chat's full action list to the palette and open it. */
export function openChatPalette(actions: { setPaletteOpen(open: boolean, scope?: 'chat'): void }, sessionId: string, full: readonly MenuEntry[]): void {
  useChatPalette.getState().set(sessionId, flattenMenu(full));
  actions.setPaletteOpen(true, 'chat');
}
