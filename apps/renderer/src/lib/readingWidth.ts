import { CHAT_WIDTH, LAYOUT, type ChatWidthId } from '#config';
import { size, text } from '@idx/tokens';
import { DEFAULT_SIZES, sidebarWidthFor } from '../shell/layout';
import { autoSize, scaleOf } from '../display/displayScale';
import { preload } from '../host/preload';
import { readingColumnPx } from './readingFrame';
import { useIdx } from '../store/context';
import { type ChatWidth, usePrefs } from '../theme/prefs';
import { toast } from '../ui/Toast';
import { useEffect, useState } from 'react';

/**
 * Reading-column max width per chat width (ticket 231, ticket 1259). The chat column is the `@container`; the transcript, the composer, the
 * limit banner and the new-chat hero share this one class so their edges line up. What differs per width is the CSS variables the chat
 * column carries (`chatWidthVars`): the column (`--chat-measure`), the longest prose line (`--chat-prose`) and the widest code block,
 * table or diff (`--chat-block`). Standard keeps the window's reading frame from `:root` (`useReadingFrame`).
 */
export const READING_WIDTH: Readonly<Record<ChatWidth, string>> = {
  auto: 'max-w-chat-auto', standard: 'max-w-chat-auto', wide: 'max-w-chat-auto', full: 'max-w-chat-auto',
};

export type ChatWidthDrawn = Exclude<ChatWidth, 'auto'>;

/** The width actually drawn: Auto is Wide on a window at least `CHAT_WIDTH.autoWideFrom` real px wide, Standard below. */
export function effectiveChatWidth(width: ChatWidth, windowPx: number): ChatWidthDrawn {
  if (width !== 'auto') return width;
  return windowPx >= CHAT_WIDTH.autoWideFrom ? 'wide' : 'standard';
}

/** The longest line of answer text at every chat width (the `prose-measure` token, in em of the text). */
const PROSE = 'var(--idx-size-prose-measure)';

/** Auto's line in em of the answer text, from the config cap (a `ch` is wider than a letter, ticket 1485). */
const AUTO_LINE_EM = Math.floor(CHAT_WIDTH.autoMaxLineChars / CHAT_WIDTH.charsPerEm);

/** The CSS variables the chat column carries for a drawn width. `cqw` is the chat column (`@container` in ChatView). */
export function chatWidthVars(drawn: ChatWidthDrawn | 'auto'): Record<string, string> {
  const g = 'var(--idx-size-gutter)';
  // The whole column (gutters included) never passes the region less `COLUMN_MARGIN` on each side.
  const fit = (col: string): string => `calc(min(${col}, 100cqw - ${2 * COLUMN_MARGIN}px) - 2 * ${g})`;
  // Ticket 1899: in Auto the column IS the text line (autoMaxLineChars characters: 720 px at 16 px text, 765 at 17), so your message, the answer and the message
  // box end at one edge at every window size. Only a table or code block that needs it grows right, up to clamp(820, 62% of the chat region, 1200).
  if (drawn === 'auto') {
    const measure = `min(${AUTO_LINE_EM} * var(--idx-text-read), 100cqw - ${2 * COLUMN_MARGIN}px - 2 * ${g})`;
    return { '--chat-measure': measure, '--chat-prose': measure, '--chat-block': fit(`clamp(${CHAT_WIDTH.autoMin}px, ${CHAT_WIDTH.autoShare}cqw, ${CHAT_WIDTH.autoMax}px)`) };
  }
  if (drawn === 'standard') return { '--chat-measure': fit(`${CHAT_WIDTH.autoMin}px`), '--chat-prose': PROSE, '--chat-block': fit(`${CHAT_WIDTH.autoMin}px`) };
  // Wide: up to 1400 px of column (code, tables and diffs get the room; the answer line stays at its prose measure).
  if (drawn === 'wide') return { '--chat-measure': fit(`clamp(${CHAT_WIDTH.autoMin}px, ${CHAT_WIDTH.autoShare}cqw, ${CHAT_WIDTH.wideMax}px)`), '--chat-prose': `${CHAT_WIDTH.proseChars}ch`, '--chat-block': fit(`${CHAT_WIDTH.wideMax}px`) };
  const fill = `calc(100cqw - ${2 * CHAT_WIDTH.fullMargin}px)`;
  return { '--chat-measure': fill, '--chat-prose': PROSE, '--chat-block': fill };
}

/** The column in CSS px (gutters included) drawn for a chat region `regionPx` wide: Auto one text line of `readPx` text, Standard 820, Wide clamp(820, 62%, 1400); never past the region less `COLUMN_MARGIN` each side. */
export function autoColumnPx(regionPx: number, drawn: 'auto' | 'standard' | 'wide' = 'auto', readPx: number = Number.parseFloat(text.read[0])): number {
  const want = drawn === 'auto' ? AUTO_LINE_EM * readPx + 2 * Number.parseFloat(size.gutter)
    : drawn === 'standard' ? CHAT_WIDTH.autoMin : Math.min(CHAT_WIDTH.wideMax, Math.max(CHAT_WIDTH.autoMin, (regionPx * CHAT_WIDTH.autoShare) / 100));
  return Math.min(want, regionPx - 2 * COLUMN_MARGIN);
}
/** Outside the column's own gutter: a column narrower than the reading width puts the message box 24 px from the sheet's edge (ticket 2029). */
const COLUMN_MARGIN = 24 - Number.parseFloat(size.gutter);

/**
 * The column the CSS draws (gutters included) for a drawn width, a window `windowPx` real px wide and a chat area `panePx` CSS px wide:
 * the same `min(100%, measure + 2 gutters)` as `container-chat-auto`. Pure, for tests and the live sweep.
 */
export function chatColumnPx(drawn: ChatWidthDrawn, windowPx: number, panePx: number): number {
  const gutter = Number.parseFloat(size.gutter);
  const measure = drawn === 'wide' ? CHAT_WIDTH.wideProse : drawn === 'full' ? panePx - 2 * CHAT_WIDTH.fullMargin : readingColumnPx(windowPx) - 2 * gutter;
  return Math.min(panePx, measure + 2 * gutter);
}

/** The real window width (Display size zoom never changes it), kept current. */
function useRealWindowWidth(): number {
  const [w, setW] = useState(() => (typeof window === 'undefined' ? 0 : window.outerWidth || window.innerWidth));
  useEffect(() => {
    const read = () => setW(window.outerWidth || window.innerWidth);
    // ticket 1207: a window resized in one step (setBounds, a restore, a snap) can fire 'resize' before outerWidth has its new value, which left
    // Auto drawing Wide in a 720 px window. Read it again on the next frame and once the move has settled.
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const on = () => {
      read();
      cancelAnimationFrame(raf); raf = requestAnimationFrame(read);
      if (timer) clearTimeout(timer);
      timer = setTimeout(read, CHAT_WIDTH.resizeSettleMs);
    };
    window.addEventListener('resize', on);
    return () => { window.removeEventListener('resize', on); cancelAnimationFrame(raf); if (timer) clearTimeout(timer); };
  }, []);
  return w;
}

/** The drawn width here and the style the chat column carries for it. */
export function useChatWidthFrame(): { drawn: ChatWidthDrawn; style: Record<string, string> } {
  const { width } = useChatWidth();
  const drawn = effectiveChatWidth(width, useRealWindowWidth());
  return { drawn, style: chatWidthVars(width === 'auto' ? 'auto' : drawn) };
}

/**
 * The Auto reading column in CSS px for a window `windowPx` wide (real px) at Display size Auto: what the CSS draws (`container-chat-auto`),
 * the reading column for that window (`readingColumnPx`, gutters included), or the whole chat column when that is narrower. The column = the window in
 * CSS px (after the Display size zoom) minus the sidebar. Returns the width and the share of the real window it covers.
 */
export function autoReadingWidth(windowPx: number): { cssPx: number; share: number } {
  const zoom = scaleOf(autoSize(windowPx));
  const css = windowPx / zoom;
  const column = css - sidebarWidthFor(DEFAULT_SIZES.sidebar, css);
  const cssPx = Math.min(column, readingColumnPx(windowPx));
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
