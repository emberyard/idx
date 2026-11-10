import { QUICK_CHAT_ID_LENGTH, QUICK_CHAT_NAME_PREFIX, WINDOW_TITLE } from '@idx/protocol/config';
import { DOCK_MENU } from '@idx/protocol/config-desktop';
import type { MenuCommand } from '../../shared/bridge';
import type { ProjectSummary } from '../host/host-api';
import type { DockEntry } from './attention';

/**
 * IDX-159: the Dock icon's right-click menu, as data (electron.ts turns it into a native menu). Shaped like the best
 * Mac apps (Safari, Slack, VS Code, Xcode): short groups with separators, no paths, titles cut short. macOS lists the
 * app's open windows above it by itself, so window titles (WINDOW_TITLE) are what make that part useful.
 *
 *   Needs you (N)   chats needing a permission or answer, "<project> — <chat>", oldest first, capped + All that need you…
 *   Pinned               pinned projects in their manual order, capped
 *   Recent               other projects, most recently opened first, capped (never a pinned one again)
 *   New Chat · New Sandbox · Search… · New Window · Add Projects from Yantra… (only when Yantra data exists)
 */
export type DockAction =
  | { type: 'session'; projectId: string; sessionId: string }
  /** Follows the ONE open rule (WindowManager.openPlace); ⌥-click opens it in a new window instead. */
  | { type: 'project'; projectId: string }
  | { type: 'command'; command: MenuCommand }
  | { type: 'newWindow' };
export type DockRow =
  | { kind: 'heading'; label: string }
  | { kind: 'separator' }
  | { kind: 'item'; label: string; action: DockAction };

export interface DockMenuInput {
  waiting: readonly DockEntry[];
  projects: readonly ProjectSummary[];
  yantra: boolean;
}

const C = DOCK_MENU.copy;
const PLACEHOLDER = new RegExp(`^${QUICK_CHAT_NAME_PREFIX}-[a-z0-9]{${QUICK_CHAT_ID_LENGTH}}$`);

/** Cuts to `max` characters with an ellipsis; whitespace runs collapse first. */
export function clip(text: string, max: number = DOCK_MENU.labelMax): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** "<project> — <chat>": the chat gives way first, the project keeps at least half the room. */
export function waitingLabel(label: string, max: number = DOCK_MENU.labelMax): string {
  const at = label.indexOf(' — ');
  if (label.length <= max || at < 0) return clip(label, max);
  const head = clip(label.slice(0, at), Math.floor(max / 2));
  return `${head} — ${clip(label.slice(at + 3), Math.max(1, max - head.length - 3))}`;
}

/** A project row: a sandbox project reads "Sandbox · <name>", like its window. */
export function projectRowLabel(p: Pick<ProjectSummary, 'name' | 'kind'>): string {
  return clip(p.kind === 'sandbox' ? `${WINDOW_TITLE.sandboxPrefix}${p.name}` : p.name);
}

/** Listed in the Dock: not archived, not a quick chat (those are chats, reached from Waiting or Home), and named. */
const listed = (p: ProjectSummary): boolean =>
  !p.archived && !(p.kind === 'sandbox' && p.quick !== false) && !PLACEHOLDER.test(p.name) && p.name.trim() !== '';

export function dockPlaces(projects: readonly ProjectSummary[]): { pinned: ProjectSummary[]; recent: ProjectSummary[] } {
  const seen = new Set<string>();
  const once = (p: ProjectSummary): boolean => (seen.has(p.id) ? false : (seen.add(p.id), true));
  const usable = projects.filter(listed);
  const pinned = usable.filter((p) => p.pinned === true)
    .sort((a, b) => (a.pinRank ?? Number.MAX_SAFE_INTEGER) - (b.pinRank ?? Number.MAX_SAFE_INTEGER) || (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
    .filter(once).slice(0, DOCK_MENU.pinnedMax);
  const recent = usable.filter((p) => p.pinned !== true && (p.lastOpenedAt ?? 0) > 0)
    .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
    .filter(once).slice(0, DOCK_MENU.recentMax);
  return { pinned, recent };
}

export function buildDockMenu(input: DockMenuInput): DockRow[] {
  const rows: DockRow[] = [];
  const group = (part: DockRow[]): void => {
    if (part.length === 0) return;
    if (rows.length > 0) rows.push({ kind: 'separator' });
    rows.push(...part);
  };
  const waiting = input.waiting;
  group(waiting.length === 0 ? [] : [
    { kind: 'heading', label: C.waiting(waiting.length) },
    ...waiting.slice(0, DOCK_MENU.waitingMax).map((e): DockRow => ({ kind: 'item', label: waitingLabel(e.label), action: { type: 'session', projectId: e.projectId, sessionId: e.sessionId } })),
    // IDX-1163: the Inbox lists every chat that needs you; ⌘⇧U then walks them.
    ...(waiting.length > DOCK_MENU.waitingMax ? [{ kind: 'item', label: C.allWaiting, action: { type: 'command', command: 'go-inbox' } } as DockRow] : []),
  ]);
  const { pinned, recent } = dockPlaces(input.projects);
  const place = (p: ProjectSummary): DockRow => ({ kind: 'item', label: projectRowLabel(p), action: { type: 'project', projectId: p.id } });
  group(pinned.length === 0 ? [] : [{ kind: 'heading', label: C.pinned }, ...pinned.map(place)]);
  group(recent.length === 0 ? [] : [{ kind: 'heading', label: C.recent }, ...recent.map(place)]);
  group([
    { kind: 'item', label: C.newChat, action: { type: 'command', command: 'new-chat' } },
    { kind: 'item', label: C.newSandbox, action: { type: 'command', command: 'new-sandbox' } },
    { kind: 'item', label: C.search, action: { type: 'command', command: 'command-palette' } },
    { kind: 'item', label: C.newWindow, action: { type: 'newWindow' } },
    ...(input.yantra ? [{ kind: 'item', label: C.yantra, action: { type: 'command', command: DOCK_MENU.yantraCommand } } as DockRow] : []),
  ]);
  return rows;
}

/**
 * Rebuilds the Dock menu at most once per `debounceMs`, from the latest of each input (attention refreshes, project
 * changes and the Yantra check arrive separately). `last` is what was applied (the live test hook reads it).
 */
export class DockMenuController {
  private state: DockMenuInput = { waiting: [], projects: [], yantra: false };
  private timer: ReturnType<typeof setTimeout> | null = null;
  last: DockRow[] = [];

  constructor(private readonly apply: (rows: DockRow[]) => void, private readonly debounceMs: number = DOCK_MENU.debounceMs) {}

  update(patch: Partial<DockMenuInput>): void {
    this.state = { ...this.state, ...patch };
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, this.debounceMs);
  }

  flush(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.last = buildDockMenu(this.state);
    this.apply(this.last);
  }
}
