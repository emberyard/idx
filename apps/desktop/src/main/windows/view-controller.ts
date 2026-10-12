import { viewTargetKey } from '@idx/protocol/schemas';
import type { HostApi } from '../host/host-api';
import type { Log } from '../log';
import type { ViewRecord, ViewSpec } from './types';
import type { WindowManager } from './window-manager';

export type PopOutOutcome = { ok: true; windowId: string; existing: boolean } | { ok: false; reason: string };

export interface ViewControllerDeps {
  windows: Pick<WindowManager, 'openViewWindow' | 'closeWindow' | 'unregisterWindow' | 'focus' | 'windowOf' | 'openNew' | 'kindOf' | 'isQuitting'>;
  host: Pick<HostApi, 'viewList' | 'viewOpen' | 'viewClose' | 'viewLocate'>;
  /** Tells the window a view docked into which session / tab to bring forward (held until a fresh window subscribes). */
  docked(windowId: string, view: ViewRecord, freshWindow: boolean): void;
  log: Log;
}

/**
 * IDX-7 Phase 1 (Confluence 224657557): pop a session / terminal / diff / file out into its own window and dock it
 * back. The host owns the views (one row per target); this only decides which window places them. The three Zed
 * PR #55404 failure modes are handled here on purpose:
 *  - closing a detached window docks its views back (nothing is lost);
 *  - a closed source window: Dock back goes to the window that holds the project now, else the source window if it is
 *    still open, else a new project window;
 *  - nothing here subscribes per window: every lookup asks the host, so a closed window leaves no dangling listener.
 */
export class ViewController {
  /** Docks in flight, so a double click / close-while-docking never docks one view twice. */
  private readonly docking = new Set<string>();
  /** Pop-outs in flight by target: a double trigger (key + menu, a double click) shares one window, never two. */
  private readonly popping = new Map<string, Promise<PopOutOutcome>>();

  constructor(private readonly d: ViewControllerDeps) {}

  popOut(sourceWindowId: string, spec: ViewSpec): Promise<PopOutOutcome> {
    const key = viewTargetKey(spec);
    if (key === null) return Promise.resolve({ ok: false, reason: 'nothing to pop out' });
    const inFlight = this.popping.get(key);
    if (inFlight) return inFlight.then((r) => (r.ok ? { ...r, existing: true } : r));
    const p = this.doPopOut(sourceWindowId, spec, key).finally(() => { this.popping.delete(key); });
    this.popping.set(key, p);
    return p;
  }

  private async doPopOut(sourceWindowId: string, spec: ViewSpec, key: string): Promise<PopOutOutcome> {
    const placed = (await this.d.host.viewList()).find((v) => viewTargetKey(v) === key);
    if (placed) {
      if (this.d.windows.kindOf(placed.windowId) !== undefined) {
        // Hard rule: one window per view. Opening it again jumps to it; it is never copied.
        this.d.windows.focus(placed.windowId);
        return { ok: true, windowId: placed.windowId, existing: true };
      }
      this.d.log('warn', `view ${placed.id} pointed at a closed window ${placed.windowId}; replaced`);
      await this.d.host.viewClose(placed.id);
    }
    const windowId = this.d.windows.openViewWindow(sourceWindowId);
    const home = this.d.windows.kindOf(sourceWindowId) === 'project' ? sourceWindowId : null;
    try {
      const r = await this.d.host.viewOpen(spec, windowId, home);
      if (r.existing) {
        // Lost a race with another pop-out of the same target: keep theirs, drop ours.
        this.d.windows.closeWindow(windowId);
        this.d.windows.focus(r.view.windowId);
        return { ok: true, windowId: r.view.windowId, existing: true };
      }
      if (this.d.windows.kindOf(windowId) === undefined) {
        // The new window was closed before the view landed (verify-refute race): the row must not outlive it.
        await this.d.host.viewClose(r.view.id);
        return { ok: false, reason: 'the window was closed before the view opened' };
      }
    } catch (err) {
      this.d.windows.closeWindow(windowId);
      return { ok: false, reason: `could not pop out: ${String(err)}` };
    }
    this.d.log('info', `popped out ${key} to ${windowId} (home ${home ?? 'none'})`);
    this.d.windows.focus(windowId);
    return { ok: true, windowId, existing: false };
  }

  /** Dock back one view. `closeWindow`: close its view window when that leaves it empty (not when it is already closing). */
  async dock(viewId: string, opts: { closeWindow: boolean } = { closeWindow: true }): Promise<string | undefined> {
    if (this.docking.has(viewId)) return undefined;
    // Quitting: leave the view where it is (it restores there); never open a window on the way out.
    if (this.d.windows.isQuitting()) return undefined;
    this.docking.add(viewId);
    try {
      const all = await this.d.host.viewList();
      const view = all.find((v) => v.id === viewId);
      if (!view) return undefined;
      const { windowId: target, fresh } = this.home(view);
      await this.d.host.viewClose(view.id);
      const othersInWindow = all.some((v) => v.id !== view.id && v.windowId === view.windowId);
      if (opts.closeWindow && !othersInWindow && this.d.windows.kindOf(view.windowId) === 'view') this.d.windows.closeWindow(view.windowId);
      this.d.windows.focus(target);
      this.d.docked(target, view, fresh);
      this.d.log('info', `docked ${view.kind} view ${view.id} back into ${target}${fresh ? ' (new window)' : ''}`);
      return target;
    } finally {
      this.docking.delete(viewId);
    }
  }

  /** ⌥⌘B / "Dock back" in a view window: every view it shows goes home, then the window closes. */
  async dockWindow(windowId: string): Promise<void> {
    const mine = (await this.d.host.viewList()).filter((v) => v.windowId === windowId);
    for (const v of mine) await this.dock(v.id, { closeWindow: true });
    if (mine.length === 0 && this.d.windows.kindOf(windowId) === 'view') this.d.windows.closeWindow(windowId);
  }

  /** The user closed a view window: dock everything it showed, then let its record leave the restore set. */
  async onViewWindowClosing(windowId: string): Promise<void> {
    try {
      const mine = (await this.d.host.viewList()).filter((v) => v.windowId === windowId);
      for (const v of mine) await this.dock(v.id, { closeWindow: false });
    } catch (err) {
      this.d.log('warn', `dock on close failed for ${windowId}: ${String(err)}`);
    } finally {
      await this.d.windows.unregisterWindow(windowId);
    }
  }

  async focusView(viewId: string): Promise<boolean> {
    const v = (await this.d.host.viewList()).find((x) => x.id === viewId);
    if (!v || this.d.windows.kindOf(v.windowId) === undefined) return false;
    this.d.windows.focus(v.windowId);
    return true;
  }

  /** The open view window showing this session, if it is popped out (attention routing). */
  async windowOfSession(sessionId: string): Promise<string | undefined> {
    try {
      const v = await this.d.host.viewLocate({ sessionId });
      return v && this.d.windows.kindOf(v.windowId) !== undefined ? v.windowId : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * Where Dock back goes: the window that holds the project now (normally the source); else the source window if it
   * is still open (the project goes back on its strip); else a new project window with the project.
   */
  private home(view: ViewRecord): { windowId: string; fresh: boolean } {
    const owner = this.d.windows.windowOf(view.projectId);
    // The target renderer brings the project forward itself on `docked` (openProject persists its strip through main).
    if (owner !== undefined) return { windowId: owner, fresh: false };
    const home = view.homeWindowId;
    if (home !== null && this.d.windows.kindOf(home) === 'project') return { windowId: home, fresh: false };
    return { windowId: this.d.windows.openNew([view.projectId]), fresh: true };
  }
}
