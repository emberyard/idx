import { SIDEBAR_SWITCH, type SidebarSide } from '#config';
import { create } from 'zustand';
import { useNeedsYouList } from '../store/attention';
import { useIdx } from '../store/context';
import { isQuickChat } from '../store/selectors';
import { usePrefs } from '../theme/prefs';
import { Tabs } from '../ui';

/**
 * ticket 1563: where the Chats | Projects switch is drawn. The window shell puts it in the sidebar's top row when there is room beside the window chrome,
 * and says so here; with less room the sidebar draws it in its own row under the top row (never clipped). Starts "dropped" until the shell has measured.
 */
export const useSwitchPlace = create<{ dropped: boolean }>(() => ({ dropped: true }));

/** Which side of the switch holds a waiting chat: chats with no project are the Chats side, every other chat is the Projects side. */
export function useSidebarNeeds(): Record<SidebarSide, number> {
  const list = useNeedsYouList();
  const projects = useIdx((s) => s.projects);
  const out: Record<SidebarSide, number> = { chats: 0, projects: 0 };
  for (const e of list) { const p = projects[e.projectId]; out[p && isQuickChat(p) ? 'chats' : 'projects']++; }
  return out;
}

export const useSidebarSide = (): SidebarSide => usePrefs((p) => p.sidebarSide);

/** The two-part switch. A dot sits on the side that is not showing only when something there needs the person (Needs you, never a finished reply). */
export function SidebarSwitch() {
  const side = useSidebarSide();
  const needs = useSidebarNeeds();
  const dot = (s: SidebarSide) => (s !== side && needs[s] > 0
    ? <span data-switch-dot={s} role="img" aria-label={SIDEBAR_SWITCH.dotHint(SIDEBAR_SWITCH[s])} className="size-1.5 rounded-full bg-attn-text" /> : undefined);
  return (
    <div data-testid="sidebar-switch" className="app-no-drag flex min-w-0 shrink-0 items-center">
      <Tabs label={SIDEBAR_SWITCH.label} value={side} onValueChange={(v: SidebarSide) => usePrefs.getState().update({ sidebarSide: v })}
        items={SIDEBAR_SWITCH.sides.map((s) => ({ value: s, label: SIDEBAR_SWITCH[s], testId: `sidebar-switch-${s}`, ...(dot(s) ? { adornment: dot(s) } : {}) }))} />
    </div>
  );
}

/** The switch in its own row under the top row (when it did not fit beside the window chrome). */
export function SidebarSwitchRow() {
  const dropped = useSwitchPlace((s) => s.dropped);
  if (!dropped) return null;
  return <div data-testid="sidebar-switch-row" className="flex shrink-0 justify-end px-3 pt-1"><SidebarSwitch /></div>;
}
