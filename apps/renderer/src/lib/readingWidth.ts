import { CHAT_WIDTH, LAYOUT, type ChatWidthId } from '#config';
import { size } from '@idx/tokens';
import { autoSize, scaleOf } from '../display/displayScale';
import { preload } from '../host/preload';
import { useIdx } from '../store/context';
import { type ChatWidth, usePrefs } from '../theme/prefs';
import { toast } from '../ui/Toast';

/**
 * Reading-column max width per chat width (ticket 231, see `CHAT_WIDTH` in config). The chat column is the `@container`; the
 * transcript, the composer, the limit banner and the new-chat hero share this class so their edges line up, and the blocks
 * inside (tool steps, tables, code) fill that column.
 * - `auto`    like `medium` until the column passes ~1550 px, then wider, capped at `chat-auto-max` (1152 px = 1.5x the prose line; ticket 926)
 * - `narrow`  `chat` (736 px)
 * - `medium`  what Normal was: 62% of the column, 736 to 960 px
 * - `wide`    `chat-wide` (1152 px)
 * - `full`    the whole column
 */
export const READING_WIDTH: Readonly<Record<ChatWidth, string>> = {
  auto: 'max-w-chat-auto', narrow: 'max-w-chat', medium: 'max-w-chat-fluid', wide: 'max-w-chat-wide', full: 'max-w-none',
};

const px = (v: string): number => Number.parseFloat(v);

/**
 * The Auto reading column in CSS px for a window `windowPx` wide (real px) at Display size Auto: the same `clamp(chat, chat-share
 * of the chat column, chat-auto-max)` the CSS draws (`container-chat-auto`), with the column = the window in CSS px (after the
 * Display size zoom) minus the sidebar. Returns the width and the share of the real window it covers.
 */
export function autoReadingWidth(windowPx: number): { cssPx: number; share: number } {
  const zoom = scaleOf(autoSize(windowPx));
  const css = windowPx / zoom;
  const column = css - (css >= LAYOUT.wide.minWidth ? LAYOUT.wide.sidebarDefault : LAYOUT.sidebar.default);
  const cssPx = Math.min(px(size['chat-auto-max']), Math.max(px(size.chat), (px(size['chat-share']) / 100) * column));
  return { cssPx, share: (cssPx * zoom) / windowPx };
}

/** Where the width in force came from: this window's own pick, the project's remembered one, or the Settings default. */
export type ChatWidthSource = 'window' | 'project' | 'default';

export function resolveChatWidth(
  prefs: { chatWidth: ChatWidth; chatWidthByProject: Record<string, ChatWidth>; chatWidthByWindow: Record<string, ChatWidth> },
  projectId: string | null, windowId: string,
): { width: ChatWidth; source: ChatWidthSource } {
  const own = prefs.chatWidthByWindow[windowId];
  if (own) return { width: own, source: 'window' };
  const mine = projectId ? prefs.chatWidthByProject[projectId] : undefined;
  if (mine) return { width: mine, source: 'project' };
  return { width: prefs.chatWidth, source: 'default' };
}

/** The width in force for the project in front of this window (null project = Home). */
export function currentChatWidth(projectId: string | null): { width: ChatWidth; source: ChatWidthSource } {
  return resolveChatWidth(usePrefs.getState(), projectId, preload().windowId);
}

/** Pick a width. `window`: this window only. `project`: remembered for the project. `default`: the Settings default, and nothing else overrides it. */
export function setChatWidth(width: ChatWidth, scope: ChatWidthSource, projectId: string | null): void {
  const { chatWidthByProject, chatWidthByWindow, update } = usePrefs.getState();
  const windowId = preload().windowId;
  if (scope === 'window') update({ chatWidthByWindow: { ...chatWidthByWindow, [windowId]: width } });
  else if (scope === 'project' && projectId) update({ chatWidthByProject: { ...chatWidthByProject, [projectId]: width } });
  else update({ chatWidth: width });
}

/** Drop this window's and this project's own picks: the Settings default applies again. */
export function clearChatWidth(projectId: string | null): void {
  const { chatWidthByProject, chatWidthByWindow, update } = usePrefs.getState();
  const windowId = preload().windowId;
  const win = { ...chatWidthByWindow };
  delete win[windowId];
  const proj = { ...chatWidthByProject };
  if (projectId) delete proj[projectId];
  update({ chatWidthByWindow: win, chatWidthByProject: proj });
}

/** The shortcut / palette step: the next width in the cycle, kept where the current one lives (window pick, else the project; Home: the window). */
export function cycleChatWidth(projectId: string | null): ChatWidthId {
  const { width, source } = currentChatWidth(projectId);
  const order = CHAT_WIDTH.cycle;
  const next = order[(order.indexOf(width) + 1) % order.length]!;
  const scope: ChatWidthSource = source === 'window' || !projectId ? 'window' : 'project';
  setChatWidth(next, scope, projectId);
  toast({ title: CHAT_WIDTH.copy.toast(CHAT_WIDTH.labels[next], scope === 'window' ? CHAT_WIDTH.copy.scopeWindow : CHAT_WIDTH.copy.scopeProject) });
  return next;
}

/** The chat width in force here, with where it came from and the project it would be remembered for. */
export function useChatWidth(): { width: ChatWidth; source: ChatWidthSource; projectId: string | null } {
  const projectId = useIdx((s) => s.activeProjectId);
  const windowId = preload().windowId;
  const width = usePrefs((p) => p.chatWidth);
  const byProject = usePrefs((p) => p.chatWidthByProject);
  const byWindow = usePrefs((p) => p.chatWidthByWindow);
  return { ...resolveChatWidth({ chatWidth: width, chatWidthByProject: byProject, chatWidthByWindow: byWindow }, projectId, windowId), projectId };
}

export function useReadingWidth(): string {
  return READING_WIDTH[useChatWidth().width];
}

/**
 * ticket 1162: the message box's width. Auto and Normal follow the shared reading measure (`--chat-measure`, 760 CSS px max, in
 * styles.css) so the box and the conversation column agree; Narrow (smaller already), Wide and Full are the person's explicit pick and stay.
 */
export function useComposerWidth(): string {
  const { width } = useChatWidth();
  return width === 'auto' || width === 'medium' ? 'max-w-(--chat-measure)' : READING_WIDTH[width];
}
