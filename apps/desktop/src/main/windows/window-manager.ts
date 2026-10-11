import { LAYOUT } from '@idx/protocol/config';
import { TEAR_OFF_GRAB_PX, TOP_BAR_HEIGHT_PX, WINDOW_CASCADE_PX, WINDOW_DEFAULT_SIZE, WINDOW_MIN_SIZE } from '@idx/protocol/config-desktop';
import type { MoveOutcome, Point, WindowPatch, WindowState } from '../../shared/bridge';
import { IPC } from '../../shared/ipc';
import type { HostApi } from '../host/host-api';
import type { Log } from '../log';
import { clampWindowBounds, contains, defaultWindowBounds, type Rect } from './bounds';
import type { WindowPersister } from './persister';
import { planRestore } from './restore-planner';
import type { SavedWindow } from './types';
import { WindowModel } from './window-model';

export type WindowHandleEvent = 'bounds-changed' | 'close' | 'closed';

export interface WindowHandle {
  readonly nativeId: number;
  getBounds(): Rect;
  setBounds(bounds: Rect): void;
  isDestroyed(): boolean;
  isFocused(): boolean;
  focus(): void;
  close(): void;
  send(channel: string, payload: unknown): void;
  on(event: WindowHandleEvent, cb: () => void): void;
}

export interface WindowFactory {
  create(windowId: string, bounds: Rect): WindowHandle;
  /** Display work areas, primary first. */
  workAreas(): Rect[];
}

export type WindowEvent =
  | { type: 'closed'; windowId: string }
  | { type: 'resized'; windowId: string }
  | { type: 'project-moved'; projectId: string; from: string; to: string };

export interface WindowManagerDeps {
  factory: WindowFactory;
  host: Pick<HostApi, 'windowList' | 'projectList' | 'windowRegister' | 'windowUnregister'>;
  persister: WindowPersister;
  newId: () => string;
  log: Log;
}

const FALLBACK_AREA: Rect = { x: 0, y: 0, width: WINDOW_DEFAULT_SIZE.width, height: WINDOW_DEFAULT_SIZE.height };
const TEAR_OFF_GRAB = TEAR_OFF_GRAB_PX;
const CASCADE_PX = WINDOW_CASCADE_PX;

/** The first window's id and bounds, kept by main on disk so the next launch can open it before the host is up. */
export interface WindowHint { id: string; bounds: Rect }

const toState = (r: SavedWindow): WindowState => ({ id: r.id, projectIds: [...r.projectIds], activeProjectId: r.activeProjectId, layout: r.layout });

export class WindowManager {
  private readonly model = new WindowModel();
  private readonly handles = new Map<string, WindowHandle>();
  private readonly listeners = new Set<(e: WindowEvent) => void>();
  private quitting = false;
  /** IDX-30: the window opened before the host was ready; restore() adopts it instead of opening another. */
  private early: string | undefined;

  constructor(private readonly d: WindowManagerDeps) {}

  /** Reads ALL host window state before creating anything; arms the persister only afterwards. */
  async restore(): Promise<{ opened: number; skipped: number }> {
    if (this.d.persister.isArmed) throw new Error('WindowManager.restore() must run before the persister is armed');
    let saved: SavedWindow[] = [];
    let live = new Set<string>();
    try {
      const [windows, projects] = await Promise.all([this.d.host.windowList(), this.d.host.projectList()]);
      saved = windows;
      live = new Set(projects.filter((p) => !p.archived).map((p) => p.id));
    } catch (err) {
      this.d.log('error', `restore: could not read window state from host: ${String(err)}`);
    }
    const plan = planRestore(saved, live, this.d.factory.workAreas(), { min: WINDOW_MIN_SIZE, topBarPx: TOP_BAR_HEIGHT_PX });
    for (const s of plan.skipped) this.d.log('info', `restore: skipped window ${s.id}: ${s.reason}`);
    for (const n of plan.notes) this.d.log('info', `restore: ${n}`);
    const { open, replaced } = this.adoptEarly(plan.open);
    for (const w of open) this.createFrom(w);
    if (this.handles.size === 0) this.createFrom(this.freshRecord([]));
    this.d.persister.arm();
    await Promise.all(this.model.all().map((w) => this.register(w)));
    await this.pruneClosed(saved);
    await Promise.all(replaced.map((id) => this.unregister(id)));
    return { opened: this.handles.size, skipped: plan.skipped.length };
  }

  /**
   * IDX-30: open the first window before the host is ready (it renders a token-styled "Starting…" state and
   * hydrates when the host arrives). Uses last launch's id and bounds so restore can usually adopt it as is.
   * Nothing is registered or persisted here: the persister is still disarmed.
   */
  openEarly(hint: WindowHint | null): string {
    const record: SavedWindow = hint
      ? { id: hint.id, bounds: clampWindowBounds(hint.bounds, this.d.factory.workAreas(), WINDOW_MIN_SIZE, TOP_BAR_HEIGHT_PX), projectIds: [], activeProjectId: null, layout: null }
      : this.freshRecord([]);
    this.createFrom(record);
    this.early = record.id;
    return record.id;
  }

  /** The first open window's id and current bounds (saved by main for the next launch's early window). */
  hint(): WindowHint | undefined {
    for (const [id, h] of this.handles) if (!h.isDestroyed()) return { id, bounds: h.getBounds() };
    return undefined;
  }

  openNew(projectIds: string[] = [], bounds?: Rect): string {
    const free = projectIds.filter((p) => {
      const owner = this.model.windowOf(p);
      if (owner) this.d.log('info', `openNew: ${p} already open in ${owner}; not duplicated`);
      return owner === undefined;
    });
    const record = this.freshRecord(free, bounds ?? this.cascadeBounds());
    this.createFrom(record);
    void this.register(record);
    return record.id;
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

  moveProject(projectId: string, to: string | 'new', opts: { at?: Point; index?: number } = {}): MoveOutcome {
    const from = this.model.windowOf(projectId);
    if (from === undefined) return { ok: false, reason: `project ${projectId} is not open in any window` };
    if (to === from) return { ok: false, reason: 'project is already in that window' };
    const source = this.model.get(from);
    if (!source) return { ok: false, reason: `unknown window ${from}` };
    if (to === 'new' && source.projectIds.length === 1) return { ok: false, reason: 'project is the only one in its window' };
    if (to !== 'new' && !this.handles.has(to)) return { ok: false, reason: `unknown window ${to}` };
    const detached = this.model.detachProject(projectId);
    if (!detached) return { ok: false, reason: `could not detach ${projectId}` };

    let target: string;
    if (to === 'new') {
      const b = source.bounds;
      const bounds = opts.at
        ? { x: opts.at.x - TEAR_OFF_GRAB.x, y: opts.at.y - TEAR_OFF_GRAB.y, width: b.width, height: b.height }
        : { ...b, x: b.x + CASCADE_PX, y: b.y + CASCADE_PX };
      target = this.openNew([projectId], bounds);
    } else {
      this.model.attachProject(to, projectId, opts.index);
      target = to;
      this.afterChange(to);
    }
    this.emit({ type: 'project-moved', projectId, from, to: target });
    if (detached.sourceEmpty) this.handles.get(from)?.close();
    else this.afterChange(from);
    this.focus(target);
    return { ok: true, windowId: target };
  }

  update(windowId: string, patch: WindowPatch): WindowState | undefined {
    if (!this.handles.has(windowId)) return undefined;
    for (const p of patch.projectIds ?? []) {
      const owner = this.model.windowOf(p);
      if (owner !== undefined && owner !== windowId) this.moveProject(p, windowId);
    }
    const r = this.model.patch(windowId, patch);
    this.schedule(windowId);
    return r ? toState(r) : undefined;
  }

  getState(windowId: string): WindowState | undefined {
    const r = this.model.get(windowId);
    return r ? toState(r) : undefined;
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

  focused(): string | undefined {
    for (const [id, h] of this.handles) if (h.isFocused()) return id;
    return undefined;
  }

  anyFocused(): boolean { return this.focused() !== undefined; }

  first(): string | undefined { return this.handles.keys().next().value; }

  focus(windowId: string): void { this.handles.get(windowId)?.focus(); }

  focusProject(projectId: string): string | undefined {
    const id = this.model.windowOf(projectId);
    if (id === undefined) return undefined;
    this.model.patch(id, { activeProjectId: projectId });
    this.afterChange(id);
    this.focus(id);
    return id;
  }

  list(): Array<{ id: string; projectIds: string[] }> {
    return this.model.all().map((r) => ({ id: r.id, projectIds: r.projectIds }));
  }

  count(): number { return this.handles.size; }

  send(windowId: string, channel: string, payload: unknown): void { this.handles.get(windowId)?.send(channel, payload); }

  broadcast(channel: string, payload: unknown): void { for (const h of this.handles.values()) h.send(channel, payload); }

  setQuitting(): void { this.quitting = true; }

  onEvent(cb: (e: WindowEvent) => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  /**
   * Hands the early window its saved record: its own (same id) when the plan has it, else the first planned
   * window, moved under the early id (the old record is unregistered). With an empty plan it stays the fresh window.
   */
  private adoptEarly(planned: readonly SavedWindow[]): { open: SavedWindow[]; replaced: string[] } {
    const id = this.early;
    this.early = undefined;
    const handle = id === undefined ? undefined : this.handles.get(id);
    if (id === undefined || !handle || handle.isDestroyed()) return { open: [...planned], replaced: [] };
    const mine = planned.find((w) => w.id === id) ?? planned[0];
    if (!mine) return { open: [], replaced: [] };
    this.model.upsert({ ...mine, id });
    const b = handle.getBounds();
    if (b.x !== mine.bounds.x || b.y !== mine.bounds.y || b.width !== mine.bounds.width || b.height !== mine.bounds.height) handle.setBounds(mine.bounds);
    return { open: planned.filter((w) => w !== mine), replaced: mine.id === id ? [] : [mine.id] };
  }

  private async unregister(id: string): Promise<void> {
    try {
      await this.d.host.windowUnregister(id);
    } catch (err) {
      this.d.log('warn', `window.unregister failed for ${id}: ${String(err)}`);
    }
  }

  private freshRecord(projectIds: string[], bounds?: Rect): SavedWindow {
    const areas = this.d.factory.workAreas();
    const b = bounds
      ? clampWindowBounds(bounds, areas, WINDOW_MIN_SIZE, TOP_BAR_HEIGHT_PX)
      : defaultWindowBounds(areas[0] ?? FALLBACK_AREA, WINDOW_MIN_SIZE, LAYOUT.window.defaultFraction);
    return { id: this.d.newId(), bounds: b, projectIds: [...projectIds], activeProjectId: projectIds[0] ?? null, layout: null };
  }

  private createFrom(w: SavedWindow): void {
    this.model.upsert(w);
    const h = this.d.factory.create(w.id, w.bounds);
    this.handles.set(w.id, h);
    h.on('bounds-changed', () => {
      if (h.isDestroyed()) return;
      this.model.setBounds(w.id, h.getBounds());
      this.schedule(w.id);
      this.emit({ type: 'resized', windowId: w.id });
    });
    h.on('close', () => this.onClose(w.id));
    h.on('closed', () => {
      this.handles.delete(w.id);
      this.model.remove(w.id);
      this.emit({ type: 'closed', windowId: w.id });
    });
  }

  private onClose(windowId: string): void {
    if (this.quitting) return; // keep the record: quit-time windows restore next launch
    const r = this.model.get(windowId);
    if (!r) return;
    // User close: persist with no projects so restore skips it (planRestore logs the reason).
    void this.d.persister.saveNow({ ...r, projectIds: [], activeProjectId: null });
  }

  private afterChange(windowId: string): void {
    this.schedule(windowId);
    const r = this.model.get(windowId);
    if (r) this.send(windowId, IPC.windowState, toState(r));
  }

  private schedule(windowId: string): void {
    this.d.persister.schedule(windowId, () => this.model.get(windowId));
  }

  /** User-closed windows (projectIds: []) were just skipped by restore; drop their records so they don't pile up. */
  private async pruneClosed(saved: readonly SavedWindow[]): Promise<void> {
    const closed = saved.filter((w) => w.projectIds.length === 0 && !this.handles.has(w.id));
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
