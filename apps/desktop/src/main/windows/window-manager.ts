import { LAYOUT, LIFECYCLE, TILE_LIMITS, WINDOW_PLACE } from '@idx/protocol/config';
import { TEAR_OFF_GRAB_PX, TOP_BAR_HEIGHT_PX, VIEW_WINDOW, WINDOW_CASCADE_PX, WINDOW_DEFAULT_SIZE, WINDOW_MIN_SIZE, WINDOW_PAGE_RECOVERY, RESTORE_READ } from '@idx/protocol/config-desktop';
import type { MoveOutcome, Point, WindowPatch, WindowState } from '../../shared/bridge';
import { IPC } from '../../shared/ipc';
import type { HostApi } from '../host/host-api';
import type { Log } from '../log';
import { clampWindowBounds, contains, defaultWindowBounds, recallBounds, type DisplayArea, type Rect, type SavedDisplay } from './bounds';
import { mergeRoster, type WindowRosterEntry, type WindowRole } from './window-roster';
import type { WindowPersister } from './persister';
import { planRestore } from './restore-planner';
import { isViewWindow, type SavedWindow, type WindowKind } from './types';
import { WindowModel } from './window-model';
import { decideOpen, type OpenMode } from './open-rule';

export type WindowHandleEvent = 'bounds-changed' | 'close' | 'closed';

export interface WindowHandle {
  readonly nativeId: number;
  getBounds(): Rect;
  setBounds(bounds: Rect): void;
  isDestroyed(): boolean;
  isFocused(): boolean;
  /** IDX-7 live check: the native content area (the renderer must fill it). */
  getContentBounds?(): Rect;
  focus(): void;
  close(): void;
  send(channel: string, payload: unknown): void;
  on(event: WindowHandleEvent, cb: () => void): void;
  /** IDX-1710: the page (renderer) process ended while the window stays open. Absent in tests that predate it. */
  onPageGone?(cb: (reason: string, exitCode: number) => void): void;
  /** IDX-1710: the page finished loading (first load or a reload). */
  onPageLoaded?(cb: () => void): void;
  /** IDX-1710: load the page again (after its process died). */
  reload?(): void;
}

export interface WindowFactory {
  create(windowId: string, bounds: Rect, kind?: WindowKind): WindowHandle;
  /** Display work areas, primary first. */
  workAreas(): Rect[];
  /** Ticket 719: displays with ids, primary first. Absent in tests that predate it (work areas are used, ids 0, 1, …). */
  displays?(): DisplayArea[];
  /** Ticket 519: the screen a window's bounds sit on, when the factory knows (Electron). */
  displayOf?(bounds: Rect): { id: string; width: number; height: number };
}

export type WindowEvent =
  | { type: 'closed'; windowId: string }
  | { type: 'resized'; windowId: string }
  | { type: 'project-moved'; projectId: string; from: string; to: string }
  /** IDX-7: the user is closing a view window (not a quit): its views dock back, nothing is lost. */
  | { type: 'view-window-closing'; windowId: string }
  /** IDX-299: the user is closing a project window (not a quit): the host stops the idle chats of its projects. */
  | { type: 'project-window-closing'; windowId: string; projectIds: string[] };

export interface WindowManagerDeps {
  factory: WindowFactory;
  host: Pick<HostApi, 'windowList' | 'projectList' | 'windowRegister' | 'windowUnregister'>;
  persister: WindowPersister;
  newId: () => string;
  log: Log;
  /** IDX-1710: clock for the page-reload budget (tests). */
  now?: () => number;
  /** IDX-7: popped-out views for restore (absent in tests that predate views = no view windows restore). */
  viewHost?: Pick<HostApi, 'viewList' | 'viewClose' | 'sessionTitles'>;
  /** Ticket 719: place and role of every window, written as they change (a crash reads this, not only the debounced host save). */
  roster?: { read(): WindowRosterEntry[]; write(entries: readonly WindowRosterEntry[]): void };
}

const FALLBACK_AREA: Rect = { x: 0, y: 0, width: WINDOW_DEFAULT_SIZE.width, height: WINDOW_DEFAULT_SIZE.height };
const TEAR_OFF_GRAB = TEAR_OFF_GRAB_PX;
const CASCADE_PX = WINDOW_CASCADE_PX;

/** The first window's id and bounds, kept by main on disk so the next launch can open it before the host is up. */
export interface WindowHint { id: string; bounds: Rect }

/** Polish A: a window the user closed (vs a Home window that simply has no tabs, which restores). */
const markClosed = (layout: unknown): Record<string, unknown> => ({ ...(layout && typeof layout === 'object' ? layout as Record<string, unknown> : {}), [CLOSED_MARK]: true });
export const CLOSED_MARK = 'closedByUser';

/**
 * IDX-165: the renderer-facing key (`dedicatedProjectId`): present only while the window is LOCKED to its one project.
 * Records saved before IDX-165 carry it for every single-project window; they migrate as unlocked (the key is stripped).
 */
export const DEDICATED_KEY = 'dedicatedProjectId';
/** IDX-165: where main keeps the lock (opt-in, never automatic). Only meaningful while the window holds exactly one project. */
export const LOCK_KEY = 'windowLocked';
const layoutObj = (l: unknown): Record<string, unknown> => (l && typeof l === 'object' ? l as Record<string, unknown> : {});
const PLACE_KEYS = [WINDOW_PLACE.roleKey, WINDOW_PLACE.displayKey, WINDOW_PLACE.originXKey, WINDOW_PLACE.originYKey] as const;
function savedDisplay(layout: unknown): SavedDisplay | undefined {
  const l = layoutObj(layout);
  const id = l[WINDOW_PLACE.displayKey];
  const originX = l[WINDOW_PLACE.originXKey];
  const originY = l[WINDOW_PLACE.originYKey];
  if (typeof id !== 'number' || typeof originX !== 'number' || typeof originY !== 'number') return undefined;
  return { id, originX, originY };
}
const lockedOf = (r: SavedWindow): string | undefined => (layoutObj(r.layout)[LOCK_KEY] === true && r.projectIds.length === 1 ? r.projectIds[0] : undefined);
/**
 * The layout main stores and sends: no legacy role key; while the window is validly locked (exactly one project) both
 * the lock and the renderer-facing `dedicatedProjectId` (the host hands the stored layout to a fresh window).
 */
const cleanLayout = (r: SavedWindow): unknown => {
  const { [DEDICATED_KEY]: _legacy, ...rest } = layoutObj(r.layout);
  if (rest[LOCK_KEY] === true && r.projectIds.length === 1) rest[DEDICATED_KEY] = r.projectIds[0];
  else delete rest[LOCK_KEY];
  return r.layout === null && Object.keys(rest).length === 0 ? null : rest;
};

const toState = (r: SavedWindow): WindowState => ({ id: r.id, projectIds: [...r.projectIds], activeProjectId: r.activeProjectId, layout: cleanLayout(r) });

export class WindowManager {
  private readonly model = new WindowModel();
  private readonly handles = new Map<string, WindowHandle>();
  private readonly listeners = new Set<(e: WindowEvent) => void>();
  private quitting = false;
  /** IDX-731: the number of the last state pushed to each window, and the newest renderer change (`rev`) main has applied for it. */
  private readonly pushSeq = new Map<string, number>();
  private readonly appliedRev = new Map<string, number>();
  /** IDX-30: the window opened before the host was ready; restore() adopts it instead of opening another. */
  private early: string | undefined;
  /** IDX-7: view windows closed by dock back (their views are already docked). */
  private readonly closingFromCode = new Set<string>();
  /** IDX-7: view.list failed at restore: view window records are not pruned (nothing is dropped on a hiccup). */
  private viewsUnreadable = false;
  /** Polish A: project windows the user closed this run, newest last (Window ▸ Reopen Closed Window, ⌘⇧T). */
  private readonly closedWindows: SavedWindow[] = [];
  /** Ticket 719: ids the user closed, so a crash before the host save does not bring them back. */
  private readonly closedIds = new Set<string>();
  /** IDX-1710: windows whose page process is gone right now (closing one is not the person closing its projects). */
  private readonly pageGone = new Set<string>();
  /** IDX-1710: when each window's page was last reloaded after dying (the reload budget). */
  private readonly pageReloads = new Map<string, number[]>();
  /** IDX-1710: windows being closed (a page ending then is part of the close, not a crash). */
  private readonly closing = new Set<string>();
  /** IDX-1710: closed while their page was gone: the host record still holds these projects for the next start. */
  private readonly keptOnClose = new Map<string, SavedWindow>();

  constructor(private readonly d: WindowManagerDeps) {}

  /** Reads ALL host window state before creating anything; arms the persister only afterwards. */
  async restore(): Promise<{ opened: number; skipped: number }> {
    if (this.d.persister.isArmed) throw new Error('WindowManager.restore() must run before the persister is armed');
    const got = await this.readSaved(RESTORE_READ.tries);
    // ticket 1926: nothing was read, so nothing may be written yet: the persister stays disarmed (no save, roster or register) until a later
    // read succeeds, so the saved tabs are never overwritten by an empty window.
    if (!got) {
      this.early = undefined;
      if (![...this.handles.keys()].some((id) => !this.isView(id))) this.createFrom(this.freshRecord([]));
      this.readLater();
      return { opened: this.handles.size, skipped: 0 };
    }
    return this.apply(got, false);
  }

  private async readSaved(tries: number): Promise<{ saved: SavedWindow[]; live: Set<string> } | undefined> {
    for (let i = 0; i < tries; i++) {
      if (i > 0) await new Promise<void>((r) => { setTimeout(r, RESTORE_READ.waitMs); });
      try {
        const [saved, projects] = await Promise.all([this.d.host.windowList(), this.d.host.projectList()]);
        return { saved, live: new Set(projects.filter((p) => !p.archived).map((p) => p.id)) };
      } catch (err) {
        this.d.log('error', `restore: could not read window state from host: ${String(err)}`);
      }
    }
    return undefined;
  }

  private readLater(): void {
    setTimeout(() => {
      if (this.quitting || this.d.persister.isArmed) return;
      void this.readSaved(1).then(async (got) => {
        if (!got) { this.readLater(); return; }
        if (this.quitting) return;
        this.early = this.mainWindowId(); // what was opened meanwhile is joined with what was saved
        await this.apply(got, true);
      }).catch((err: unknown) => this.d.log('warn', `restore: ${String(err)}`));
    }, RESTORE_READ.laterMs).unref?.();
  }

  /** `late`: windows are already in use: nothing they hold is dropped or moved, and saved tabs are added to them. */
  private async apply(got: { saved: SavedWindow[]; live: Set<string> }, late: boolean): Promise<{ opened: number; skipped: number }> {
    let { saved } = got;
    const { live } = got;
    const views = await this.readViews();
    saved = mergeRoster(saved, this.d.roster?.read() ?? []);
    const displays = this.displays();
    saved = saved.map((w) => ({ ...w, bounds: recallBounds(w.bounds, savedDisplay(w.layout), displays, isViewWindow(w) ? VIEW_WINDOW.minSize : WINDOW_MIN_SIZE, TOP_BAR_HEIGHT_PX) }));
    const plan = planRestore(saved, live, displays.map((d) => d.area), { min: WINDOW_MIN_SIZE, topBarPx: TOP_BAR_HEIGHT_PX, viewMin: VIEW_WINDOW.minSize }, views);
    for (const s of plan.skipped) this.d.log('info', `restore: skipped window ${s.id}: ${s.reason}`);
    for (const n of plan.notes) this.d.log('info', `restore: ${n}`);
    for (const dv of plan.dropViews) {
      this.d.log('info', `restore: dropped view ${dv.id}: ${dv.reason}`);
      await this.d.viewHost?.viewClose(dv.id).catch((err: unknown) => this.d.log('warn', `view.close failed for ${dv.id}: ${String(err)}`));
    }
    const { open, replaced } = this.adoptEarly(plan.open, late);
    for (const w of open) {
      const projectIds = w.projectIds.filter((p) => this.model.windowOf(p) === undefined);
      if (late && (this.handles.has(w.id) || (w.projectIds.length > 0 && projectIds.length === 0))) continue;
      this.createFrom(late ? { ...w, projectIds } : w);
    }
    // A view window alone has no strip or sidebar: a launch always has at least one project window (Home if empty).
    if (![...this.handles.keys()].some((id) => !this.isView(id))) this.createFrom(this.freshRecord([]));
    this.d.persister.arm();
    this.publishRoster();
    await Promise.all(this.model.all().map((w) => this.register(w)));
    await this.pruneClosed(saved);
    await Promise.all(replaced.map((id) => this.unregister(id)));
    return { opened: this.handles.size, skipped: plan.skipped.length };
  }

  /** IDX-7: the host's popped-out views and live session ids for restore; unreadable = none (nothing is guessed). */
  private async readViews(): Promise<{ views: Awaited<ReturnType<HostApi['viewList']>>; liveSessionIds: ReadonlySet<string> | null }> {
    if (!this.d.viewHost) return { views: [], liveSessionIds: null };
    try {
      const [views, titles] = await Promise.all([this.d.viewHost.viewList(), this.d.viewHost.sessionTitles()]);
      return { views, liveSessionIds: new Set(Object.keys(titles)) };
    } catch (err) {
      this.d.log('warn', `restore: could not read views from host: ${String(err)}`);
      this.viewsUnreadable = true; // their windows are skipped this launch but kept for the next one
      return { views: [], liveSessionIds: null };
    }
  }

  /**
   * IDX-30: open the first window before the host is ready (it renders a token-styled "Starting…" state and
   * hydrates when the host arrives). Uses last launch's id and bounds so restore can usually adopt it as is.
   * Nothing is registered or persisted here: the persister is still disarmed.
   */
  openEarly(hint: WindowHint | null): string {
    const record: SavedWindow = hint
      ? { id: hint.id, bounds: clampWindowBounds(hint.bounds, this.d.factory.workAreas(), WINDOW_MIN_SIZE, TOP_BAR_HEIGHT_PX), projectIds: [], activeProjectId: null, layout: { [WINDOW_PLACE.roleKey]: WINDOW_PLACE.roleMain } }
      : this.freshRecord([]);
    this.createFrom(record);
    this.early = record.id;
    return record.id;
  }

  /** The first open window's id and current bounds (saved by main for the next launch's early window). */
  hint(): WindowHint | undefined {
    for (const [id, h] of this.handles) if (!h.isDestroyed() && !this.isView(id)) return { id, bounds: h.getBounds() };
    return undefined;
  }

  openNew(projectIds: string[] = [], bounds?: Rect, opts: { sessionId?: string; role?: WindowRole } = {}): string {
    const free = projectIds.filter((p) => {
      const owner = this.model.windowOf(p);
      if (owner) this.d.log('info', `openNew: ${p} already open in ${owner}; not duplicated`);
      return owner === undefined;
    });
    const record = this.freshRecord(free, bounds ?? this.cascadeBounds());
    record.layout = { ...layoutObj(record.layout), [WINDOW_PLACE.roleKey]: opts.role ?? (this.mainWindowId() === undefined ? WINDOW_PLACE.roleMain : WINDOW_PLACE.roleDetached) };
    if (opts.sessionId && free[0]) record.layout = { ...layoutObj(record.layout), activeSessionByProject: { [free[0]]: opts.sessionId } };
    this.createFrom(record);
    void this.register(record);
    return record.id;
  }

  /**
   * IDX-7: a view window (one popped-out view, slim chrome, no projects of its own), beside `near` (the source
   * window) or at `bounds` (restore uses createFrom). The caller places the view on the host with this id.
   */
  openViewWindow(near?: string): string {
    const src = near === undefined ? undefined : this.handles.get(near);
    const size = VIEW_WINDOW.defaultSize;
    let bounds: Rect | undefined;
    if (src && !src.isDestroyed()) {
      const b = src.getBounds();
      // Beside the source's right edge, top-aligned, stepping down like a cascade; clamped onto a display.
      bounds = { x: b.x + b.width - Math.round(size.width / 2), y: b.y + CASCADE_PX, ...size };
    }
    const areas = this.d.factory.workAreas();
    const record: SavedWindow = {
      id: this.d.newId(),
      kind: 'view',
      bounds: bounds ? clampWindowBounds(bounds, areas, VIEW_WINDOW.minSize, TOP_BAR_HEIGHT_PX) : defaultWindowBounds(areas[0] ?? FALLBACK_AREA, VIEW_WINDOW.minSize, LAYOUT.window.defaultFraction / 2),
      projectIds: [],
      activeProjectId: null,
      layout: null,
    };
    this.createFrom(record);
    void this.register(record);
    return record.id;
  }

  /** Polish A: whether Window ▸ Reopen Closed Window has anything to bring back. */
  canReopenClosed(): boolean { return this.closedWindows.length > 0; }

  /**
   * Polish A: reopens the last closed project window at its bounds with its tabs, chat in front and layout. Its chats
   * never stopped (closing a window keeps them running), so it comes back exactly as it was. Projects archived since,
   * or open in another window now, are left where they are; a window left with none of its projects is skipped unless
   * it was a Home window to begin with. Returns the reopened window id, or undefined when nothing was left to reopen.
   */
  async reopenClosed(): Promise<string | undefined> {
    let live: Set<string> | null = null;
    try {
      live = new Set((await this.d.host.projectList()).filter((p) => !p.archived).map((p) => p.id));
    } catch (err) {
      this.d.log('warn', `reopenClosed: project list unavailable: ${String(err)}`);
    }
    for (let rec = this.closedWindows.pop(); rec; rec = this.closedWindows.pop()) {
      const projectIds = rec.projectIds.filter((p) => (live === null || live.has(p)) && this.model.windowOf(p) === undefined);
      if (rec.projectIds.length > 0 && projectIds.length === 0) {
        this.d.log('info', `reopenClosed: skipped ${rec.id}: its projects are archived or open elsewhere`);
        continue;
      }
      const activeProjectId = rec.activeProjectId !== null && projectIds.includes(rec.activeProjectId) ? rec.activeProjectId : projectIds[0] ?? null;
      const bounds = clampWindowBounds(rec.bounds, this.d.factory.workAreas(), WINDOW_MIN_SIZE, TOP_BAR_HEIGHT_PX);
      // A fresh id: the closed record (saved with no projects so restore skips it) is dropped at the next launch.
      const record: SavedWindow = { ...rec, id: this.d.newId(), bounds, projectIds, activeProjectId };
      this.createFrom(record);
      void this.register(record);
      this.focus(record.id);
      this.d.log('info', `reopenClosed: ${rec.id} → ${record.id} with ${projectIds.length} project(s)`);
      // IDX-1710: a window closed while its page was gone kept its record for the next start; it lives on under the new id now.
      if (this.keptOnClose.delete(rec.id)) void this.unregister(rec.id);
      return record.id;
    }
    return undefined;
  }

  kindOf(windowId: string): WindowKind | undefined {
    const r = this.model.get(windowId);
    return r ? (r.kind ?? 'project') : undefined;
  }

  isView(windowId: string): boolean { return isViewWindow(this.model.get(windowId)); }

  /** Closes a window from code (dock back): no `view-window-closing` re-entry, the record is unregistered. */
  closeWindow(windowId: string): void {
    this.closingFromCode.add(windowId);
    this.handles.get(windowId)?.close();
    void this.unregister(windowId);
  }

  /** IDX-7 live check: every window's kind and native content area. Ticket 719: role is main or detached. */
  /** Live checks: pretend the screens (primary first). Null uses the factory. Each window hears the screen it sits on. */
  setTestDisplays(list: DisplayArea[]): void {
    this.testDisplays = list;
    for (const [id, h] of this.handles) {
      if (h.isDestroyed()) continue;
      const info = this.displayFor(h.getBounds());
      if (info) h.send(IPC.displayChanged, info);
    }
  }

  /** The screen a window sits on when a test override is set; otherwise null (the caller uses Electron). */
  displayFor(bounds: Rect): { id: string; width: number; height: number } | null {
    if (!this.testDisplays || this.testDisplays.length === 0) return null;
    const home = this.displayOf(bounds);
    if (!home) return null;
    return { id: String(home.id), width: home.area.width, height: home.area.height };
  }

  /**
   * Ticket 519: put this project on the other screen. One project in the window moves that window.
   * Several projects open (or focus) a window on the other screen and move this project into it.
   * The chat stays with the project. Each screen keeps the tile arrangement it already had.
   */
  moveToOtherDisplay(projectId: string, from: string): MoveOutcome {
    const areas = this.displays();
    const source = this.model.get(from);
    const handle = this.handles.get(from);
    if (!source || !handle || !source.projectIds.includes(projectId)) return { ok: false, reason: `project ${projectId} is not open in this window` };
    const bounds = handle.getBounds();
    const here = this.displayOf(bounds);
    const other = areas.find((d) => d.id !== here?.id);
    if (!other || areas.length < 2) return { ok: false, reason: 'only one screen' };
    const placeOn = (b: Rect): Rect => ({
      x: other.area.x + TILE_LIMITS.screenInset,
      y: other.area.y + TILE_LIMITS.screenInset,
      width: Math.min(b.width, Math.max(WINDOW_MIN_SIZE.width, other.area.width - TILE_LIMITS.screenPad)),
      height: Math.min(b.height, Math.max(WINDOW_MIN_SIZE.height, other.area.height - TILE_LIMITS.screenPad)),
    });
    if (source.projectIds.length === 1) {
      const next = placeOn(bounds);
      handle.setBounds(next);
      this.model.setBounds(from, handle.getBounds());
      this.schedule(from);
      const info = this.displayFor(handle.getBounds()) ?? this.d.factory.displayOf?.(handle.getBounds());
      if (info) handle.send(IPC.displayChanged, info);
      this.focus(from);
      return { ok: true, windowId: from };
    }
    const onOther = this.model.all().find((w) => {
      if (w.id === from || isViewWindow(w)) return false;
      const b = this.handles.get(w.id)?.getBounds() ?? w.bounds;
      return this.displayOf(b)?.id === other.id;
    });
    if (onOther) return this.moveProject(projectId, onOther.id);
    const spot = placeOn(bounds);
    return this.moveProject(projectId, 'new', { at: { x: spot.x + TEAR_OFF_GRAB.x, y: spot.y + TEAR_OFF_GRAB.y } });
  }

  private testDisplays: DisplayArea[] | null = null;

  /** Live checks set a frame without waiting for the OS move event. The roster is written now, before a crash. */
  noteBounds(windowId: string): void {
    const h = this.handles.get(windowId);
    if (!h || h.isDestroyed()) return;
    this.model.setBounds(windowId, h.getBounds());
    this.schedule(windowId);
  }

  describe(): Array<{ id: string; kind: WindowKind; role: WindowRole | 'view'; bounds: Rect; content: Rect | undefined; focused: boolean }> {
    return [...this.handles].filter(([, h]) => !h.isDestroyed()).map(([id, h]) => ({
      id, kind: this.kindOf(id) ?? 'project', role: this.isView(id) ? 'view' as const : this.roleOf(id), bounds: h.getBounds(), content: h.getContentBounds?.(), focused: h.isFocused(),
    }));
  }

  /**
   * Ticket 719: move a detached window's project back into the main window. The detached window closes when it
   * has nothing left. A locked main window is unlocked: Re-attach is an explicit request to put the project there.
   */
  reattach(projectId: string): MoveOutcome {
    const from = this.model.windowOf(projectId);
    if (from === undefined) return { ok: false, reason: `project ${projectId} is not open in any window` };
    const main = this.mainWindowId();
    if (main === undefined || main === from || this.roleOf(from) !== WINDOW_PLACE.roleDetached) return { ok: false, reason: 'already in the main window' };
    if (this.isLocked(main)) this.setLocked(main, false);
    const out = this.moveProject(projectId, main);
    if (!out.ok) return out;
    const left = this.model.get(from);
    if (left && left.projectIds.length === 0) this.handles.get(from)?.close();
    return out;
  }

  /**
   * IDX-41: a new window (⌘⇧N, Dock ▸ New Window) steps down-right from the frontmost one, on its display, like
   * every Mac app. It used to open at the default centred spot, exactly on top of the first window, as if nothing
   * had happened.
   */
  private cascadeBounds(): Rect | undefined {
    const live = [...this.handles.values()].filter((h) => !h.isDestroyed());
    const ref = live.find((h) => h.isFocused()) ?? live.at(-1);
    if (!ref) return undefined;
    const b = ref.getBounds();
    return { ...b, x: b.x + CASCADE_PX, y: b.y + CASCADE_PX };
  }

  /**
   * Moves a project to another window (`to`) or a new one ('new'). One project = one window: it is detached from the
   * window that holds it first, so it is never in two. A LOCKED target refuses unless `opts.unlock` (then it unlocks
   * and takes it); the refusal carries `needsUnlock` and asks the target window's user ("Unlock this window to add it?").
   * The source keeps its other tabs untouched; a source left with none stays open on the "Open a project" state.
   */
  moveProject(projectId: string, to: string | 'new', opts: { at?: Point; index?: number; unlock?: boolean } = {}): MoveOutcome {
    const from = this.model.windowOf(projectId);
    if (from === undefined) {
      // IDX-66: "Open in own window" (or a drag out of the sidebar) on a project no window holds: it opens alone in a new one.
      if (to !== 'new') return { ok: false, reason: `project ${projectId} is not open in any window` };
      const at = opts.at;
      const base = this.cascadeBounds();
      const target = this.openNew([projectId], at && base ? { ...base, x: at.x - TEAR_OFF_GRAB.x, y: at.y - TEAR_OFF_GRAB.y } : base, { role: WINDOW_PLACE.roleDetached });
      this.focus(target);
      return { ok: true, windowId: target };
    }
    if (to === from) return { ok: false, reason: 'project is already in that window' };
    const source = this.model.get(from);
    if (!source) return { ok: false, reason: `unknown window ${from}` };
    if (to === 'new' && source.projectIds.length === 1) return { ok: false, reason: 'project is the only one in its window' };
    if (to !== 'new' && !this.handles.has(to)) return { ok: false, reason: `unknown window ${to}` };
    // IDX-7: a view window has no strip; a project dragged or moved onto one stays where it was.
    if (to !== 'new' && this.isView(to)) return { ok: false, reason: 'a view window holds no projects' };
    if (to !== 'new' && this.isLocked(to)) {
      if (opts.unlock !== true) {
        this.focus(to);
        this.send(to, IPC.unlockPrompt, { projectId });
        return { ok: false, reason: 'that window is locked', needsUnlock: true, windowId: to };
      }
      this.setLocked(to, false);
    }
    const detached = this.model.detachProject(projectId);
    if (!detached) return { ok: false, reason: `could not detach ${projectId}` };

    let target: string;
    if (to === 'new') {
      const b = source.bounds;
      const bounds = opts.at
        ? { x: opts.at.x - TEAR_OFF_GRAB.x, y: opts.at.y - TEAR_OFF_GRAB.y, width: b.width, height: b.height }
        : { ...b, x: b.x + CASCADE_PX, y: b.y + CASCADE_PX };
      target = this.openNew([projectId], bounds, { role: WINDOW_PLACE.roleDetached });
    } else {
      this.model.attachProject(to, projectId, opts.index);
      target = to;
      this.afterChange(to, true);
    }
    this.emit({ type: 'project-moved', projectId, from, to: target });
    // The source keeps its other tabs; with none left it stays open as an empty window ("Open a project"), unlocked.
    this.dropStaleLock(from);
    if (detached.sourceEmpty) this.model.patch(from, { layout: { ...layoutObj(this.model.get(from)?.layout), emptyHome: true } });
    this.afterChange(from, true);
    this.focus(target);
    return { ok: true, windowId: target };
  }

  private dropStaleLock(windowId: string): void {
    const r = this.model.get(windowId);
    if (r) this.model.patch(windowId, { layout: cleanLayout(r) });
  }

  update(windowId: string, patch: WindowPatch): WindowState | undefined {
    if (!this.handles.has(windowId)) return undefined;
    // IDX-731: the renderer's change number and the newest push it had seen travel with the patch, never into the model.
    const { rev, seenSeq, ...modelPatch } = patch;
    // IDX-576: a renderer change that left this window earlier can arrive after a newer one (the socket was busy) and put
    // the project just left back in front. A lower rev is already covered by a later change: do not write it, and do not
    // move tabs it still names.
    if (rev !== undefined && rev < (this.appliedRev.get(windowId) ?? 0)) {
      if (seenSeq !== undefined && seenSeq < (this.pushSeq.get(windowId) ?? 0)) this.push(windowId);
      const kept = this.model.get(windowId);
      return kept ? toState(kept) : undefined;
    }
    patch = modelPatch;
    // A Bring Here / move already pushed a newer tab list. This change was built before that push arrived, so its
    // project ids are the list from before the move. Applying them would drop the tab the move just added.
    const latestPush = this.pushSeq.get(windowId) ?? 0;
    if (seenSeq !== undefined && seenSeq < latestPush) {
      const { projectIds: _staleIds, ...rest } = patch;
      const here = this.model.get(windowId);
      if (rest.activeProjectId && here && !here.projectIds.includes(rest.activeProjectId)) delete rest.activeProjectId;
      patch = rest;
    }
    // IDX-7: a view window never claims projects (its renderer shows one project's view, it does not own it).
    if (this.isView(windowId)) patch = patch.layout === undefined ? {} : { layout: patch.layout };
    for (const p of patch.projectIds ?? []) {
      const owner = this.model.windowOf(p);
      if (owner !== undefined && owner !== windowId) this.moveProject(p, windowId);
    }
    // IDX-165: the lock is main's: whatever layout the renderer sends, the role key never comes from it.
    const keep = this.model.get(windowId);
    if (patch.layout !== undefined && patch.layout !== null && typeof patch.layout === 'object' && keep) {
      const { [DEDICATED_KEY]: _role, [LOCK_KEY]: _lock, ...mine } = patch.layout as Record<string, unknown>;
      const kept = layoutObj(keep.layout);
      for (const key of PLACE_KEYS) if (kept[key] !== undefined) mine[key] = kept[key];
      patch = { ...patch, layout: { ...mine, ...(kept[LOCK_KEY] === true ? { [LOCK_KEY]: true } : {}) } };
    }
    const r = this.model.patch(windowId, patch);
    this.dropStaleLock(windowId);
    // Set before the save is snapshotted, so that echo carries this change's rev and not the previous one.
    if (rev !== undefined) this.appliedRev.set(windowId, rev);
    this.schedule(windowId, patch.projectIds !== undefined); // IDX-431: tab open / close / reorder is written at once
    // IDX-731: the renderer made this change before it saw our latest push (that push was ignored as older than the change):
    // send the merged result now, so the window ends on the state main holds.
    if (r && seenSeq !== undefined && seenSeq < (this.pushSeq.get(windowId) ?? 0)) this.push(windowId);
    return r ? toState(r) : undefined;
  }

  getState(windowId: string): WindowState | undefined {
    const r = this.model.get(windowId);
    return r ? toState(r) : undefined;
  }

  /** IDX-731: for the live check: the number of the last push and the renderer change it includes. */
  pushNumbers(windowId: string): { seq: number; rev: number } {
    return { seq: this.pushSeq.get(windowId) ?? 0, rev: this.appliedRev.get(windowId) ?? 0 };
  }

  /** IDX-731: the state with its push number and the renderer change it already includes. */
  private stamped(windowId: string, r: SavedWindow, seq: number): WindowState {
    return { ...toState(r), seq, rev: this.appliedRev.get(windowId) ?? 0 };
  }

  private push(windowId: string): void {
    const r = this.model.get(windowId);
    if (!r) return;
    const seq = (this.pushSeq.get(windowId) ?? 0) + 1;
    this.pushSeq.set(windowId, seq);
    this.send(windowId, IPC.windowState, this.stamped(windowId, r, seq));
  }

  windowOf(projectId: string): string | undefined { return this.model.windowOf(projectId); }

  findByNativeId(nativeId: number): string | undefined {
    for (const [id, h] of this.handles) if (h.nativeId === nativeId) return id;
    return undefined;
  }

  windowAt(p: Point): string | undefined {
    for (const [id, h] of this.handles) if (!h.isDestroyed() && contains(h.getBounds(), p)) return id;
    return undefined;
  }

  /** IDX-416 live checks only (the IDX_TEST_WINDOWS_HOOK): pretend this window is focused (null = none is), so "never notify while he is looking" is testable on hidden windows. */
  testFocus: string | null | undefined;

  focused(): string | undefined {
    if (this.testFocus !== undefined) return this.testFocus ?? undefined;
    for (const [id, h] of this.handles) if (h.isFocused()) return id;
    return undefined;
  }

  anyFocused(): boolean { return this.focused() !== undefined; }

  /** IDX-416: what the focused window shows in front (its active project and that project's open chat), or null when none is focused. */
  viewing(): { projectId: string; sessionId: string | null } | null {
    const id = this.focused();
    const st = id === undefined ? undefined : this.getState(id);
    if (!st?.activeProjectId) return null;
    const by = layoutObj(st.layout)['activeSessionByProject'];
    const sid = by && typeof by === 'object' ? (by as Record<string, unknown>)[st.activeProjectId] : undefined;
    // ticket 1921: with Settings, Home or any other view in front, no chat is being looked at.
    return { projectId: st.activeProjectId, sessionId: typeof sid === 'string' && layoutObj(st.layout)['otherView'] !== true ? sid : null };
  }

  /** The first project window (menu routing, relaunch); a view window only when no project window is open. */
  first(): string | undefined {
    for (const id of this.handles.keys()) if (!this.isView(id)) return id;
    return this.handles.keys().next().value;
  }

  focus(windowId: string): void {
    const h = this.handles.get(windowId);
    if (!h) return;
    this.d.log('info', `focus window ${windowId} (${this.kindOf(windowId) ?? 'project'})`);
    h.focus();
  }

  focusProject(projectId: string): string | undefined {
    const id = this.model.windowOf(projectId);
    if (id === undefined) return undefined;
    this.model.patch(id, { activeProjectId: projectId });
    this.afterChange(id);
    this.focus(id);
    return id;
  }

  /** Project windows ("Move to Window ›", tab targets); view windows hold no projects. */
  list(): Array<{ id: string; projectIds: string[]; locked: boolean; detached: boolean }> {
    return this.model.all().filter((r) => !isViewWindow(r)).map((r) => ({ id: r.id, projectIds: r.projectIds, locked: lockedOf(r) !== undefined, detached: this.roleOf(r.id) === WINDOW_PLACE.roleDetached }));
  }

  count(): number { return this.handles.size; }

  send(windowId: string, channel: string, payload: unknown): void { this.handles.get(windowId)?.send(channel, payload); }

  broadcast(channel: string, payload: unknown): void { for (const h of this.handles.values()) h.send(channel, payload); }

  setQuitting(): void { this.quitting = true; }

  isQuitting(): boolean { return this.quitting; }

  onEvent(cb: (e: WindowEvent) => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  /**
   * Hands the early window its saved record: its own (same id) when the plan has it, else the first planned
   * window, moved under the early id (the old record is unregistered). With an empty plan it stays the fresh window.
   */
  private adoptEarly(planned: readonly SavedWindow[], late = false): { open: SavedWindow[]; replaced: string[] } {
    const id = this.early;
    this.early = undefined;
    const handle = id === undefined ? undefined : this.handles.get(id);
    if (id === undefined || !handle || handle.isDestroyed()) return { open: [...planned], replaced: [] };
    // IDX-7: the early window is a project window; a view window record is never adopted into it.
    const projects = planned.filter((w) => !isViewWindow(w));
    const mine = projects.find((w) => w.id === id) ?? projects[0];
    if (!mine) return { open: [...planned], replaced: [] };
    const now = late ? this.model.get(id) : undefined;
    this.model.upsert(this.ensureRole(now && now.projectIds.length > 0
      ? { ...mine, id, bounds: handle.getBounds(), projectIds: [...new Set([...mine.projectIds.filter((p) => (this.model.windowOf(p) ?? id) === id), ...now.projectIds])], activeProjectId: now.activeProjectId, layout: { ...layoutObj(mine.layout), ...layoutObj(now.layout) } }
      : { ...mine, id }));
    if (late) this.push(id);
    const b = handle.getBounds();
    if (!late && (b.x !== mine.bounds.x || b.y !== mine.bounds.y || b.width !== mine.bounds.width || b.height !== mine.bounds.height)) handle.setBounds(mine.bounds);
    return { open: planned.filter((w) => w !== mine), replaced: mine.id === id ? [] : [mine.id] };
  }

  unregisterWindow(id: string): Promise<void> { return this.unregister(id); }

  private async unregister(id: string): Promise<void> {
    try {
      await this.d.host.windowUnregister(id);
    } catch (err) {
      this.d.log('warn', `window.unregister failed for ${id}: ${String(err)}`);
    }
  }

  private workAreas(): Rect[] {
    if (this.testDisplays && this.testDisplays.length > 0) return this.testDisplays.map((d) => d.area);
    return this.d.factory.workAreas();
  }

  private freshRecord(projectIds: string[], bounds?: Rect): SavedWindow {
    const areas = this.workAreas();
    const b = bounds
      ? clampWindowBounds(bounds, areas, WINDOW_MIN_SIZE, TOP_BAR_HEIGHT_PX)
      : defaultWindowBounds(areas[0] ?? FALLBACK_AREA, WINDOW_MIN_SIZE, LAYOUT.window.defaultFraction);
    // IDX-165: every new window is an ordinary container of projects (unlocked); the lock is opt-in (setLocked).
    return { id: this.d.newId(), bounds: b, projectIds: [...projectIds], activeProjectId: projectIds[0] ?? null, layout: null };
  }

  /** IDX-165: whether the window is locked to its one project (a locked window never takes another project). */
  isLocked(windowId: string): boolean {
    const r = this.model.get(windowId);
    return r !== undefined && lockedOf(r) !== undefined;
  }

  /** IDX-165: the opt-in lock. Needs exactly one project in the window; turning it off is always allowed. */
  setLocked(windowId: string, on: boolean): { ok: true } | { ok: false; reason: string } {
    const r = this.model.get(windowId);
    if (!r || isViewWindow(r)) return { ok: false, reason: `unknown window ${windowId}` };
    if (on && r.projectIds.length !== 1) return { ok: false, reason: 'a window locks to exactly one project' };
    const rest = { ...layoutObj(r.layout) };
    if (on) rest[LOCK_KEY] = true; else delete rest[LOCK_KEY];
    this.model.patch(windowId, { layout: rest });
    this.dropStaleLock(windowId);
    this.afterChange(windowId);
    return { ok: true };
  }

  /**
   * IDX-165 THE open rule (sidebar, project browser, ⌘K, Home, All chats, Dock, notifications all come here); the
   * decision itself is the pure `decideOpen` (open-rule.ts). One project = one window, so alternates MOVE, never copy.
   * Returns where it ended up and whether the renderer should add the tab in the asking window itself (`here`).
   */
  openPlace(projectId: string, from: string | undefined, opts: { mode?: OpenMode; newWindow?: boolean; sessionId?: string } = {}): { windowId: string; here: boolean } {
    const mode: OpenMode = opts.mode ?? (opts.newWindow ? 'newWindow' : 'default');
    const owner = this.model.windowOf(projectId);
    const asking = from !== undefined && this.model.get(from) !== undefined && !this.isView(from) ? from : undefined;
    const d = decideOpen({ mode, owner, from: asking, fromLocked: asking !== undefined && this.isLocked(asking), ownerSize: owner === undefined ? 0 : this.model.get(owner)?.projectIds.length ?? 0 });
    const showChat = (windowId: string): void => { if (opts.sessionId) this.send(windowId, IPC.focusSession, { projectId, sessionId: opts.sessionId }); };
    switch (d.do) {
      case 'here':
        return { windowId: asking ?? owner ?? from ?? '', here: true };
      case 'focus':
        if (d.windowId !== from) { this.focusProject(projectId); showChat(d.windowId); }
        return { windowId: d.windowId, here: d.windowId === from };
      case 'move-to-new-window': {
        const out = this.moveProject(projectId, 'new');
        if (out.ok) showChat(out.windowId);
        return { windowId: out.ok ? out.windowId : d.windowId, here: false };
      }
      case 'bring-here': {
        const out = this.moveProject(projectId, asking as string);
        if (out.ok) showChat(out.windowId);
        return { windowId: out.ok ? out.windowId : d.windowId, here: false };
      }
      case 'ask-unlock':
        this.focus(d.windowId);
        this.send(d.windowId, IPC.unlockPrompt, { projectId });
        return { windowId: d.windowId, here: false };
      case 'new-window': {
        // The new window's renderer is not loaded yet: the chat to show rides in its record (hydrate reads it).
        const id = this.openNew([projectId], this.cascadeBounds(), opts.sessionId ? { sessionId: opts.sessionId } : {});
        this.focus(id);
        return { windowId: id, here: false };
      }
    }
  }

  /** IDX-76: a notification or Dock click has no asking window: the focused one, else the first project window. */
  defaultOpener(): string | undefined {
    const f = this.focused();
    if (f !== undefined && !this.isView(f)) return f;
    return this.first() !== undefined && !this.isView(this.first() as string) ? this.first() : undefined;
  }

  private createFrom(w: SavedWindow): void {
    const stamped = this.ensureRole(w);
    this.model.upsert({ ...stamped, layout: stamped.kind === 'view' ? stamped.layout : cleanLayout(stamped) });
    const h = this.d.factory.create(w.id, w.bounds, w.kind ?? 'project');
    this.handles.set(w.id, h);
    h.on('bounds-changed', () => {
      if (h.isDestroyed()) return;
      const bounds = h.getBounds();
      this.model.setBounds(w.id, bounds);
      this.schedule(w.id);
      const screen = this.displayFor(bounds) ?? this.d.factory.displayOf?.(bounds);
      if (screen) h.send(IPC.displayChanged, screen);
      this.emit({ type: 'resized', windowId: w.id });
    });
    this.reconcileKept();
    h.on('close', () => this.onClose(w.id));
    h.onPageGone?.((reason, exitCode) => this.onPageGone(w.id, reason, exitCode));
    h.onPageLoaded?.(() => { this.pageGone.delete(w.id); });
    h.on('closed', () => {
      this.pageGone.delete(w.id);
      this.pageReloads.delete(w.id);
      this.closing.delete(w.id);
      this.handles.delete(w.id);
      this.pushSeq.delete(w.id);
      this.appliedRev.delete(w.id);
      this.model.remove(w.id);
      this.publishRoster();
      this.emit({ type: 'closed', windowId: w.id });
    });
  }

  /**
   * IDX-1710: the window's page process ended (a stray `pkill` matching its command line, a crash, out of memory) while the
   * window stays open. Electron leaves a dead, blank window; it is reloaded (the page hydrates its tabs from main's record),
   * at most `WINDOW_PAGE_RECOVERY.maxReloads` times a minute, and the window is marked so closing it keeps its projects.
   */
  private onPageGone(windowId: string, reason: string, exitCode: number): void {
    const h = this.handles.get(windowId);
    if (!h || h.isDestroyed() || this.quitting || this.closing.has(windowId)) return;
    this.pageGone.add(windowId);
    const now = (this.d.now ?? Date.now)();
    const recent = (this.pageReloads.get(windowId) ?? []).filter((t) => now - t < WINDOW_PAGE_RECOVERY.windowMs);
    const reload = h.reload !== undefined && recent.length < WINDOW_PAGE_RECOVERY.maxReloads;
    if (reload) recent.push(now);
    this.pageReloads.set(windowId, recent);
    this.d.log('error', `window ${windowId}: page process gone (${reason}, exit ${exitCode}); ${reload
      ? `reloading it (${recent.length}/${WINDOW_PAGE_RECOVERY.maxReloads} this minute)`
      : 'not reloading again this minute; closing it keeps its projects'}`);
    if (reload) h.reload?.();
  }

  /**
   * IDX-1710: a project the person opened again in a live window leaves the kept record of a window closed while its page was
   * gone, so the next start does not take it back from the window it is in now. A kept record with nothing left is retired.
   */
  private reconcileKept(): void {
    for (const [id, rec] of this.keptOnClose) {
      const left = rec.projectIds.filter((p) => this.model.windowOf(p) === undefined);
      if (left.length === rec.projectIds.length) continue;
      if (left.length === 0) {
        this.keptOnClose.delete(id);
        void this.unregister(id);
        continue;
      }
      const next: SavedWindow = { ...rec, projectIds: left, activeProjectId: rec.activeProjectId !== null && left.includes(rec.activeProjectId) ? rec.activeProjectId : left[0] ?? null };
      this.keptOnClose.set(id, next);
      void this.d.persister.saveNow(next);
    }
  }

  private onClose(windowId: string): void {
    this.closing.add(windowId);
    if (this.quitting) return; // keep the record: quit-time windows restore next launch
    const r = this.model.get(windowId);
    if (r && !isViewWindow(r) && this.pageGone.has(windowId)) {
      // IDX-1710: the person closed a dead (blank) window, not its projects. Keep the record with its tabs so the next start
      // brings them back; Reopen Closed Window brings them back now. No closed mark, and not in the roster's closed list.
      this.d.log('warn', `window ${windowId} closed while its page was gone: its ${r.projectIds.length} project(s) are kept for Reopen Closed Window and the next start`);
      if (r.projectIds.length > 0) {
        this.closedWindows.push({ ...r, projectIds: [...r.projectIds] });
        if (this.closedWindows.length > LIFECYCLE.closedWindowsMax) this.closedWindows.shift();
        this.keptOnClose.set(windowId, { ...r, projectIds: [...r.projectIds] });
      }
      void this.d.persister.saveNow({ ...r, projectIds: [...r.projectIds], layout: layoutObj(r.layout) });
      return;
    }
    this.closedIds.add(windowId);
    this.publishRoster();
    if (!r) return;
    if (isViewWindow(r)) {
      // IDX-7: closing a popped-out window docks its views back (nothing is lost); its record leaves the restore set.
      if (this.closingFromCode.delete(windowId)) return;
      this.d.persister.cancel(windowId);
      // The listener (ViewController) docks the views first, then unregisters the window: unregistering first would
      // take the views with it (host cascade) before they found their way home.
      this.emit({ type: 'view-window-closing', windowId });
      return;
    }
    // Polish A: remembered (with its tabs and layout) so Window ▸ Reopen Closed Window / ⌘⇧T can bring it back. A
    // window with no tabs left (emptied by a move, or a bare Home window) has nothing to bring back.
    if (r.projectIds.length > 0) {
      this.closedWindows.push({ ...r, projectIds: [...r.projectIds] });
      this.emit({ type: 'project-window-closing', windowId, projectIds: [...r.projectIds] });
      if (this.closedWindows.length > LIFECYCLE.closedWindowsMax) this.closedWindows.shift();
    }
    // User close: persist with no projects and the closed mark so restore skips it (planRestore logs the reason).
    void this.d.persister.saveNow({ ...r, projectIds: [], activeProjectId: null, layout: markClosed(r.layout) });
  }

  private afterChange(windowId: string, structural = false): void {
    // IDX-1143: push first. A structural save snapshots at once, so saving first stamped the record with the PREVIOUS push number (none
    // at all before a window's first push). That host echo arrived after the newer pushes and, unnumbered, was taken as a real move: it
    // put back the tab list from before a Bring Here. Numbered with this push, it is a duplicate the window drops.
    this.push(windowId);
    this.schedule(windowId, structural);
  }

  /** The row plus the push number and renderer rev this save includes (IDX-576). Zero means "not numbered yet". */
  private snapshot(windowId: string): SavedWindow | undefined {
    const w = this.model.get(windowId);
    if (!w) return undefined;
    const seq = this.pushSeq.get(windowId) ?? 0;
    const rev = this.appliedRev.get(windowId) ?? 0;
    return { ...w, ...(seq > 0 ? { seq } : {}), ...(rev > 0 ? { rev } : {}) };
  }

  private schedule(windowId: string, structural = false): void {
    this.reconcileKept();
    this.publishRoster();
    if (structural) this.d.persister.scheduleNow(windowId, () => this.snapshot(windowId));
    else this.d.persister.schedule(windowId, () => this.snapshot(windowId));
  }

  /** The project window marked main, else the first project window. */
  private mainWindowId(): string | undefined {
    const projects = this.model.all().filter((r) => !isViewWindow(r));
    return projects.find((r) => layoutObj(r.layout)[WINDOW_PLACE.roleKey] === WINDOW_PLACE.roleMain)?.id ?? projects[0]?.id;
  }

  private roleOf(windowId: string): WindowRole {
    const role = layoutObj(this.model.get(windowId)?.layout)[WINDOW_PLACE.roleKey];
    return role === WINDOW_PLACE.roleDetached ? WINDOW_PLACE.roleDetached : WINDOW_PLACE.roleMain;
  }

  private ensureRole(w: SavedWindow): SavedWindow {
    if (isViewWindow(w)) return w;
    const layout = layoutObj(w.layout);
    const role = layout[WINDOW_PLACE.roleKey];
    if (role === WINDOW_PLACE.roleMain || role === WINDOW_PLACE.roleDetached) return { ...w, layout };
    const main = this.mainWindowId();
    const next = main === undefined || main === w.id ? WINDOW_PLACE.roleMain : WINDOW_PLACE.roleDetached;
    return { ...w, layout: { ...layout, [WINDOW_PLACE.roleKey]: next } };
  }

  private displays(): DisplayArea[] {
    if (this.testDisplays && this.testDisplays.length > 0) return this.testDisplays;
    const listed = this.d.factory.displays?.();
    if (listed && listed.length > 0) return listed;
    return this.d.factory.workAreas().map((area, i) => ({ id: i, area }));
  }

  private displayOf(bounds: Rect): DisplayArea | undefined {
    const displays = this.displays();
    const grab = { x: bounds.x + 8, y: bounds.y + 8 };
    return displays.find((d) => contains(d.area, grab)) ?? displays[0];
  }

  /** Writes place and role now (ticket 719), ahead of the debounced host save. */
  private publishRoster(): void {
    // The early window is created with no projects, and a bounds event can fire while the host is still booting.
    // Writing that empty row would make the next restore treat the real window as closed (ticket 719).
    if (!this.d.roster || !this.d.persister.isArmed) return;
    const live = this.model.all().filter((r) => !isViewWindow(r)).map((r) => this.rosterEntry(r));
    const closed = [...this.closedIds].filter((id) => !this.handles.has(id)).map((id) => this.closedEntry(id));
    this.d.roster.write([...live, ...closed]);
  }

  private rosterEntry(r: SavedWindow): WindowRosterEntry {
    const b = this.handles.get(r.id)?.getBounds() ?? r.bounds;
    const home = this.displayOf(b);
    return {
      id: r.id,
      role: this.roleOf(r.id),
      bounds: { ...b },
      displayId: home?.id ?? null,
      originX: home?.area.x ?? 0,
      originY: home?.area.y ?? 0,
      projectIds: [...r.projectIds],
      activeProjectId: r.activeProjectId,
      closed: false,
    };
  }

  private closedEntry(id: string): WindowRosterEntry {
    const remembered = this.closedWindows.find((w) => w.id === id);
    return {
      id,
      role: WINDOW_PLACE.roleDetached,
      bounds: remembered?.bounds ?? { x: 0, y: 0, width: WINDOW_MIN_SIZE.width, height: WINDOW_MIN_SIZE.height },
      displayId: null,
      originX: 0,
      originY: 0,
      projectIds: [],
      activeProjectId: null,
      closed: true,
    };
  }

  /** User-closed windows (projectIds: []) were just skipped by restore; drop their records so they don't pile up. */
  private async pruneClosed(saved: readonly SavedWindow[]): Promise<void> {
    // A view window has no projects by design: it is pruned only when restore skipped it (not open now).
    const closed = saved.filter((w) => w.projectIds.length === 0 && !this.handles.has(w.id) && !(this.viewsUnreadable && isViewWindow(w)));
    // (A Home window with no tabs is open again now, so `handles.has` keeps it.)
    await Promise.all(closed.map(async (w) => {
      try {
        await this.d.host.windowUnregister(w.id);
      } catch (err) {
        this.d.log('warn', `window.unregister failed for ${w.id}: ${String(err)}`);
      }
    }));
  }

  private async register(w: SavedWindow): Promise<void> {
    if (!this.d.persister.isArmed) return;
    try {
      await this.d.host.windowRegister(w);
    } catch (err) {
      this.d.log('warn', `window.register failed for ${w.id}: ${String(err)}`);
    }
  }

  private emit(e: WindowEvent): void {
    for (const cb of this.listeners) cb(e);
  }
}
