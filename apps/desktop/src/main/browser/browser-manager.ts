import { BROWSER, BROWSER_LOAD, cleanRecent, recentUrl } from '@idx/protocol/config';
import { PANES_DRIVE } from '@idx/protocol/config-panes';
import { VIEWER_PAGES_KEPT } from '@idx/protocol/config-viewer';
import type { BrowserDriveEvent, BrowserDriveResult } from '@idx/protocol/browser-drive';
import { annotateCallScript, annotatePageScript, type AnnotateTake } from '@idx/protocol/annotate-page';
import type { BrowserCommand, BrowserLoadError, BrowserSnapshot, BrowserTab, BrowserTabMove, BrowserTabsEvent, ConsoleEntry, DeviceMode, DevToolsMode, FindState, ThrottleId } from '../../shared/bridge';
import type { Rect, Size } from '../windows/bounds';
import type { BrowserKeyAction } from './browser-keys';
import { nextZoom, tabLayout } from './browser-layout';
import { movedTabs } from './tab-order';
import { classifyNetError } from './load-error';
import { hasBlockedScheme, isNavigableInPanel, isPageOpenableUrl, normalizeAddress, partitionFor, sanitizeAddressInput } from './url';
import { clampViewRect } from './view-bounds';
import { actBefore, clickPageScript, parsePageAnswer, readPageScript, typePageScript } from './drive-page';

export interface ViewHandle {
  /** IDX-1360 (L3-4): `byPage` = a restored tab a page navigated to (not the owner): loaded without the owner's rights. */
  load(url: string, opts?: { byPage?: boolean }): void;
  url(): string;
  title(): string;
  loading(): boolean;
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
  reload(): void;
  hardReload(): void;
  /** IDX-527: stops a load in progress. */
  stop(): void;
  /** IDX-559: the text selected in the page now ('' = none). */
  selection(): Promise<string>;
  /** IDX-516: runs one Annotate script (`@idx/protocol/annotate-page`) in the page's own isolated world and returns its JSON answer. */
  annotate(code: string): Promise<string>;
  /** Runs a read, click or type script in its own isolated world and returns its JSON answer. */
  run(code: string): Promise<string>;
  /** IDX-516: PNG of the box `view` (viewport CSS px, `vw` = the viewport's CSS width) with a margin, hidden overlay included by the caller. */
  captureRect(view: { x: number; y: number; w: number; h: number; vw: number }): Promise<Buffer>;
  /** Places the page (and docked DevTools, when open). */
  setBounds(page: Rect, devtools: Rect | null): void;
  /** PNG of what the page shows now (device mode: at the device's full resolution). */
  capture(): Promise<Buffer>;
  /** PNG of the whole page, beyond the viewport. */
  captureFull(): Promise<Buffer>;
  /** IDX-556: data: URLs of what the page (and docked DevTools) show on screen now, at screen resolution. */
  snapshot(): Promise<{ page: string; devtools: string | null }>;
  setZoom(factor: number): void;
  find(text: string, forward: boolean, next: boolean): void;
  stopFind(): void;
  /** Device emulation (CDP): null = off. `scale` fits the device viewport into the panel. */
  setDevice(device: DeviceMode | null, scale: number): void;
  setThrottle(id: ThrottleId): void;
  /** Opens / closes DevTools; 'bottom' docks a DevTools view under the page (the host attaches it with the page). */
  setDevTools(mode: DevToolsMode | null): void;
  destroy(): void;
}
export interface ViewCallbacks {
  onChange(): void;
  onOpenUrl(url: string): void;
  onNavigated(url: string): void;
  onConsole(entry: ConsoleEntry): void;
  onFavicon(dataUrl: string | null): void;
  onFound(r: { active: number; matches: number }): void;
  onKey(action: BrowserKeyAction): void;
  /** DevTools were closed from their own UI (the detached window's close button). */
  onDevToolsClosed(): void;
  /** Ticket 524: a main-frame navigation started (the previous failure no longer applies). */
  onLoadStart(): void;
  /** Ticket 524: the main frame failed to load (Chromium net error code, its name, the URL that failed). */
  onLoadFailed(code: number, description: string, url: string): void;
  /** Ticket 1863: the page's own process died. */
  onCrashed(): void;
  /** Ticket 524: the page finished loading and has nothing to show. */
  onBlank(url: string): void;
  /** The same address has something to show. Drops a blank error latched before the page had laid out. */
  onNotBlank?(url: string): void;
}
export interface ViewHost {
  attach(v: ViewHandle): void;
  detach(v: ViewHandle): void;
  contentSize(): Size;
  zoomFactor(): number;
}
/** What persists per project (IDX-65): tabs (url, title, zoom, device, throttle), the active tab, recent URLs. */
export interface SavedTab { id: string; url: string; title: string; zoom: number; device: DeviceMode | null; throttle: ThrottleId; /** IDX-1360: a page, not the owner, navigated the tab here. */ byPage?: boolean | undefined }
export interface SavedProject { tabs: SavedTab[]; activeId: string | null; recent: string[] }
export type SavedBrowser = Record<string, SavedProject>;

export interface BrowserDeps {
  /** `pdf`: the view may use Chromium's own PDF viewer (IDX-1899: the file viewer only). */
  createView(partition: string, cb: ViewCallbacks, opts?: { pdf?: boolean }): ViewHandle;
  hostFor(windowId: string): ViewHost | undefined;
  /** `windowIds`: the project's window plus any view window a tab of it is popped out into. */
  emitTabs(e: BrowserTabsEvent, extraWindowIds: string[]): void;
  newId(): string;
  searchUrl: string;
  /** `~` in a typed address (default: the OS home folder). */
  homeDir?: string;
  homeUrl: string;
  topInset: number;
  /** Persisted state at startup. */
  saved?: SavedBrowser;
  persist?(state: SavedBrowser): void;
  /** A page-focused key the panel UI handles, or pop-out / dock-back. */
  onKey?(projectId: string, tabId: string, action: BrowserKeyAction): void;
  /** A tab closed (a popped-out tab's view window and host row must go with it). */
  onTabClosed?(projectId: string, tabId: string): void;
  /** ticket 1919: false = no window has this project open, so its pages are let go sooner (`release`). */
  isProjectOpen?(projectId: string): boolean;
  /** IDX-1899: a page in the file viewer opened a web link: the project's Browser comes up with it. */
  showBrowser?(projectId: string): void;
  /** Coalesces bursty emits (console spam); default runs at once. */
  defer?(fn: () => void): void;
}

interface Tab {
  id: string;
  projectId: string;
  /** Created on first show (restored and start-page tabs load nothing until then). */
  view: ViewHandle | null;
  /** '' = start page. The view's URL wins once it exists. */
  url: string;
  title: string;
  favicon: string | null;
  zoom: number;
  device: DeviceMode | null;
  throttle: ThrottleId;
  devtools: DevToolsMode | null;
  console: ConsoleEntry[];
  errors: number;
  warnings: number;
  find: FindState | null;
  /** Device-mode scale last sent to the view (re-sent when the panel size changes it). */
  scale: number;
  /** The view was asked to load `url` (a restored tab loads on first show). */
  loaded: boolean;
  /** Ticket 524: why the panel shows an explanation, not the page. */
  error: BrowserLoadError | null;
  /** IDX-527: when the page last committed a navigation. */
  loadedAt: number | null;
  /** IDX-556: where the view was last placed (window DIP) and the window's zoom then; null = not on screen. */
  shown: { page: Rect; devtools: Rect | null; zoom: number } | null;
  /** IDX-1360 (L3-4): the address the owner last loaded in this tab ('' = none), and whether a page has since moved the tab elsewhere. */
  ownerUrl: string;
  byPage: boolean;
  /** ticket 1919: when the page was last on screen (or made), and when an agent last drove it. */
  seenAt: number;
  drivenAt: number;
}
interface Placement { windowId: string; rect: Rect }

export class BrowserManager {
  private readonly tabs = new Map<string, Tab>();
  private readonly order = new Map<string, string[]>();
  private readonly active = new Map<string, string>();
  private readonly recent = new Map<string, string[]>();
  private readonly placement = new Map<string, Placement>();
  /** Popped-out tabs: tabId → its view window's box. They never show in the project panel. */
  private readonly popped = new Map<string, Placement>();
  private readonly attached = new Map<string, string>(); // tabId → windowId it is a child view of
  private readonly pendingEmit = new Set<string>();
  /** IDX-1899: pages the file viewer shows. Real pages under the panel's own rules, never in a tab strip, never saved. Oldest first. */
  private viewers: string[] = [];

  constructor(private readonly d: BrowserDeps) {
    this.searchTemplate = d.searchUrl;
    let cleaned = false;
    for (const [projectId, p] of Object.entries(d.saved ?? {})) {
      try { partitionFor(projectId); } catch { continue; }
      const ids: string[] = [];
      for (const s of p.tabs) {
        if (this.tabs.has(s.id)) continue;
        this.tabs.set(s.id, this.blank(s.id, projectId, { url: s.url, title: s.title, zoom: s.zoom, device: s.device, throttle: s.throttle, byPage: s.byPage === true, ownerUrl: s.byPage === true ? '' : s.url }));
        ids.push(s.id);
      }
      this.order.set(projectId, ids);
      const act = p.activeId && ids.includes(p.activeId) ? p.activeId : ids[0];
      if (act) this.active.set(projectId, act);
      // IDX-631: lists saved before this release can hold sign-in pages and tokens in query strings: clean them once, then save.
      const kept = cleanRecent(p.recent, this.searchTemplate).slice(0, BROWSER.recentMax);
      if (kept.length !== p.recent.length || kept.some((u, i) => u !== p.recent[i])) cleaned = true;
      this.recent.set(projectId, kept);
    }
    if (cleaned) this.persist();
  }

  private blank(id: string, projectId: string, s: Partial<Tab> = {}): Tab {
    return {
      id, projectId, view: null, url: '', title: '', favicon: null, zoom: 1, device: null, throttle: 'none', devtools: null,
      console: [], errors: 0, warnings: 0, find: null, scale: 1, loaded: false, error: null, loadedAt: null, shown: null, ownerUrl: '', byPage: false, seenAt: 0, drivenAt: 0, ...s,
    };
  }

  /** IDX-527: the Settings ▸ Browser choices. `startUrl` '' = IDX's own start page (nothing loaded). */
  private searchTemplate: string;
  private startUrl = '';
  setPrefs(p: { searchUrl: string; startUrl: string }): void { this.searchTemplate = p.searchUrl; this.startUrl = p.startUrl; }

  /**
   * ticket 1948: the page an agent opened last in each project (behind the person's own tab). Its reads, clicks and typing stay on it whatever
   * the person picks; once it is closed they fail, never landing on the tab in front.
   */
  private readonly agentTab = new Map<string, string>();

  /** A new tab: on the start page unless given an address. `front: false` opens it behind the tab the person is on. */
  openTab(projectId: string, input?: string, front = true): string {
    partitionFor(projectId); // validates the id
    // IDX-657: an address this project already has open goes to that tab (a chat links the same report after every update);
    // a local file is read again, since an agent may have rewritten it. A new empty tab is always new.
    const same = input !== undefined && input.trim() !== '' && !hasBlockedScheme(input) ? this.tabWithUrl(projectId, normalizeAddress(input, this.searchTemplate, this.d.homeDir)) : null;
    if (same) {
      if (front) this.activate(same.id);
      if (/^file:/i.test(same.url)) {
        // An error page is still that file: the next open reads it again (the file may exist now).
        if (same.view) same.view.reload();
        else this.navigate(same.id, same.url);
      }
      return same.id;
    }
    const id = this.d.newId();
    this.tabs.set(id, this.blank(id, projectId));
    this.order.set(projectId, [...(this.order.get(projectId) ?? []), id]);
    if (input !== undefined && input.trim() !== '') this.navigate(id, input);
    else if (this.startUrl !== '') this.navigate(id, this.startUrl); // IDX-527: a new tab opens the start page setting (Chrome-like)
    if (front) this.activate(id);
    else { this.sync(projectId); this.emit(projectId); }
    this.persist();
    return id;
  }

  /**
   * IDX-1899: the page of one local file for the file viewer. A page kept from before (nothing shows it now) comes back as it was left; past
   * `VIEWER_PAGES_KEPT` the ones used longest ago close. Only file: addresses; the page is placed with `setTabPanel` and closed with `closeTab`.
   */
  openViewer(projectId: string, input: string): string {
    partitionFor(projectId);
    const url = normalizeAddress(input, this.searchTemplate, this.d.homeDir);
    if (!/^file:/i.test(url)) throw new Error('only a local file opens in the viewer');
    const kept = this.viewers.find((v) => { const t = this.tabs.get(v); return t?.projectId === projectId && t.ownerUrl === url && !this.popped.has(v); });
    const id = kept ?? this.d.newId();
    this.viewers = [...this.viewers.filter((v) => v !== id), id];
    if (!kept) this.tabs.set(id, this.blank(id, projectId));
    const t = this.tabs.get(id)!;
    // One that failed, or that a link took elsewhere, starts again at the file.
    if (!kept || t.error || this.urlOf(t) !== url) this.navigate(id, url); else this.emit(projectId);
    const idle = this.viewers.filter((v) => v !== id && !this.popped.has(v));
    for (const old of idle.slice(0, Math.max(0, idle.length - VIEWER_PAGES_KEPT))) this.closeTab(old);
    return id;
  }

  isViewer(tabId: string): boolean { return this.viewers.includes(tabId); }

  activate(tabId: string): void {
    const t = this.tabs.get(tabId);
    if (!t) return;
    this.active.set(t.projectId, tabId);
    this.sync(t.projectId);
    this.emit(t.projectId);
    this.persist();
  }

  /** ticket 341: move a tab within its project's strip. Only on request; remembered with the project's tabs. */
  moveTab(tabId: string, to: BrowserTabMove): void {
    const t = this.tabs.get(tabId);
    if (!t) return;
    const ids = this.order.get(t.projectId) ?? [];
    const next = movedTabs(ids, tabId, to);
    if (!next) return;
    this.order.set(t.projectId, next);
    this.emit(t.projectId);
    this.persist();
  }

  closeTab(tabId: string): void {
    const t = this.tabs.get(tabId);
    if (!t) return;
    this.detachTab(tabId);
    const wasPopped = this.popped.delete(tabId);
    t.view?.destroy();
    this.tabs.delete(tabId);
    if (this.isViewer(tabId)) {
      this.viewers = this.viewers.filter((v) => v !== tabId);
      this.emit(t.projectId);
      return;
    }
    const ids = this.order.get(t.projectId) ?? [];
    const idx = ids.indexOf(tabId);
    const rest = ids.filter((x) => x !== tabId);
    this.order.set(t.projectId, rest);
    if (this.active.get(t.projectId) === tabId) {
      const next = rest[Math.min(idx, rest.length - 1)];
      if (next === undefined) this.active.delete(t.projectId);
      else this.active.set(t.projectId, next);
    }
    this.sync(t.projectId);
    this.emit(t.projectId);
    this.persist();
    // Always told (a popped window may still be opening): main drops the tab's view row and its window.
    void wasPopped;
    this.d.onTabClosed?.(t.projectId, tabId);
  }

  list(projectId: string): BrowserTab[] {
    return this.rows(projectId, this.order.get(projectId) ?? []);
  }

  private viewersOf(projectId: string): string[] { return this.viewers.filter((v) => this.tabs.get(v)?.projectId === projectId); }

  private rows(projectId: string, ids: readonly string[]): BrowserTab[] {
    const activeId = this.active.get(projectId);
    return ids.flatMap((id) => {
      const t = this.tabs.get(id);
      if (!t) return [];
      const v = t.view;
      return [{
        id, projectId, url: this.urlOf(t), title: v ? v.title() || t.title : t.title,
        isLoading: v?.loading() ?? false, canGoBack: v?.canGoBack() ?? false, canGoForward: v?.canGoForward() ?? false,
        active: id === activeId, favicon: t.favicon, zoom: t.zoom, device: t.device, throttle: t.throttle, devtools: t.devtools,
        errors: t.errors, warnings: t.warnings, find: t.find, poppedWindowId: this.popped.get(id)?.windowId ?? null, error: t.error, loadedAt: t.loadedAt,
      }];
    });
  }

  state(projectId: string): BrowserTabsEvent {
    const viewers = this.rows(projectId, this.viewersOf(projectId));
    return { projectId, tabs: this.list(projectId), recent: [...(this.recent.get(projectId) ?? [])], ...(viewers.length > 0 ? { viewers } : {}) };
  }

  projectOf(tabId: string): string | undefined { return this.tabs.get(tabId)?.projectId; }

  navigate(tabId: string, input: string): void {
    const t = this.tabs.get(tabId);
    if (!t) return;
    // Ticket 524: a refused address is explained in the panel, never silently ignored.
    if (hasBlockedScheme(input)) { this.setError(t, { kind: 'blocked', url: sanitizeAddressInput(input).slice(0, BROWSER_LOAD.urlMaxChars), code: null, detail: '' }); return; }
    const url = normalizeAddress(input, this.searchTemplate, this.d.homeDir);
    if (!isNavigableInPanel(url)) { this.setError(t, { kind: 'unsupported', url: url.slice(0, BROWSER_LOAD.urlMaxChars), code: null, detail: '' }); return; }
    t.error = null;
    t.url = url;
    t.ownerUrl = url;
    t.byPage = false;
    t.loaded = true;
    this.ensureView(t).load(url);
    this.sync(t.projectId);
    this.emit(t.projectId);
  }

  private setError(t: Tab, e: BrowserLoadError): void {
    t.error = e;
    this.sync(t.projectId); // the native view comes off the panel, the explanation shows
    this.emit(t.projectId);
  }

  back(tabId: string): void { const v = this.tabs.get(tabId)?.view; if (v?.canGoBack()) v.goBack(); }
  forward(tabId: string): void { const v = this.tabs.get(tabId)?.view; if (v?.canGoForward()) v.goForward(); }
  reload(tabId: string): void { this.tabs.get(tabId)?.view?.reload(); }

  /** IDX-657: this project's tab showing `url` (its address now, or the one it failed on), ignoring a trailing "#"; null = none. */
  private tabWithUrl(projectId: string, url: string): Tab | null {
    const key = (u: string): string => { try { return new URL(u).href.replace(/#$/, ''); } catch { return u; } };
    if (!/^(https?|file):/i.test(url)) return null; // only web pages and files are matched
    for (const id of this.order.get(projectId) ?? []) {
      const t = this.tabs.get(id);
      if (t && key(this.urlOf(t)) === key(url)) return t;
    }
    return null;
  }

  /** "Attach page screenshot to chat": PNG of the tab; null for an unknown tab, the start page or a failed capture. */
  async capture(tabId: string): Promise<Buffer | null> {
    const v = this.tabs.get(tabId)?.view;
    if (!v) return null;
    try { return await v.capture(); } catch { return null; }
  }

  async captureFull(tabId: string): Promise<Buffer | null> {
    const v = this.tabs.get(tabId)?.view;
    if (!v) return null;
    try { return await v.captureFull(); } catch { return null; }
  }

  /**
   * IDX-556: a still of the tab exactly as it is on screen now (page and docked DevTools, each with its rect in the
   * renderer's CSS px), to stand in for it while a menu or dialog covers it. Null when it is not on screen or capture failed.
   */
  async still(tabId: string): Promise<BrowserSnapshot | null> {
    const t = this.tabs.get(tabId);
    const shown = t?.shown;
    if (!t?.view || !shown || !this.attached.has(tabId)) return null;
    const css = (r: Rect): Rect => ({ x: r.x / shown.zoom, y: r.y / shown.zoom, width: r.width / shown.zoom, height: r.height / shown.zoom });
    try {
      const shot = await t.view.snapshot();
      if (!shot.page) return null;
      return {
        page: { src: shot.page, rect: css(shown.page) },
        devtools: shot.devtools && shown.devtools ? { src: shot.devtools, rect: css(shown.devtools) } : null,
      };
    } catch { return null; }
  }

  /** IDX-559: the page's selected text; '' for an unknown tab, the start page or a failed read. */
  async selectionOf(tabId: string): Promise<string> {
    const v = this.tabs.get(tabId)?.view;
    if (!v) return '';
    try { return await v.selection(); } catch { return ''; }
  }

  /** Open, move or read a page in this project's browser. `ok: false` carries a sentence the person can read. */
  async drive(req: BrowserDriveEvent): Promise<BrowserDriveResult> {
    const actBy = Date.now() + PANES_DRIVE.actByMs; // the host started its own, longer, clock just before this
    const fail = (error: string, extra?: { tabId?: string; url?: string }): BrowserDriveResult => ({
      id: req.id, ok: false, error: error.slice(0, PANES_DRIVE.errorMax),
      ...(extra?.tabId ? { tabId: extra.tabId } : {}),
      ...(extra?.url ? { url: extra.url.slice(0, PANES_DRIVE.urlMax) } : {}),
    });
    try {
      if (req.op === 'open') {
        if (!req.url) return fail(PANES_DRIVE.copy.needUrl);
        let id: string;
        // ticket 1948: the person's tab stays in front. A project with no tab and no panel on screen has nothing to replace.
        try { id = this.openTab(req.projectId, req.url, !this.active.has(req.projectId) && !this.placement.has(req.projectId)); } catch { return fail(PANES_DRIVE.copy.noProject); }
        const t = this.tabs.get(id);
        if (!t) return fail(PANES_DRIVE.copy.noTab);
        if (t.error?.kind === 'blocked') return fail(PANES_DRIVE.copy.blocked, { tabId: id, url: t.error.url });
        if (t.error?.kind === 'unsupported') return fail(PANES_DRIVE.copy.unsupported, { tabId: id, url: t.error.url });
        this.agentTab.set(req.projectId, id);
        const view = this.drivenView(t);
        return this.settled(req.id, t, await this.settle(view));
      }
      const t = this.tabFor(req.projectId, req.tabId);
      if (!t) return fail(PANES_DRIVE.copy.noTab);
      if (!t.view && t.url === '') return fail(PANES_DRIVE.copy.noPage);
      if (req.op === 'back' || req.op === 'forward' || req.op === 'reload') {
        const view = this.drivenView(t);
        if (req.op === 'back') { if (view.canGoBack()) view.goBack(); }
        else if (req.op === 'forward') { if (view.canGoForward()) view.goForward(); }
        else view.reload();
        return this.settled(req.id, t, await this.settle(view));
      }
      if ((req.op === 'click' || req.op === 'type') && !req.selector) return fail(PANES_DRIVE.copy.needSelector);
      if (req.op === 'type' && req.text === undefined) return fail(PANES_DRIVE.copy.needText);
      const view = this.drivenView(t);
      const loaded = await this.settle(view);
      const script = req.op === 'read' ? readPageScript() : actBefore(actBy, req.op === 'click' ? clickPageScript(req.selector!) : typePageScript(req.selector!, req.text ?? ''));
      let raw: string | null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), Math.max(0, actBy - Date.now())); });
      try { raw = await Promise.race([view.run(script), late]); } catch { return fail(PANES_DRIVE.copy.noAnswer, { tabId: t.id }); } finally { clearTimeout(timer); }
      // No answer by now is not "nothing happened": a click that opened a dialog cannot return. Only the page's own late answer says so.
      if (raw === null) return fail(req.op !== 'read' ? PANES_DRIVE.copy.unsure : loaded ? PANES_DRIVE.copy.noAnswer : PANES_DRIVE.copy.stillLoading, { tabId: t.id });
      const parsed = parsePageAnswer(raw);
      const base = this.told(req.id, t);
      if (!parsed.ok) return { ...base, ok: false, error: parsed.error ?? PANES_DRIVE.copy.noAnswer };
      const text = [loaded ? '' : PANES_DRIVE.copy.stillLoading, parsed.text ?? ''].filter(Boolean).join('\n').slice(0, PANES_DRIVE.textMax);
      return { ...base, ...(text ? { text } : {}) };
    } catch {
      return fail(PANES_DRIVE.copy.noAnswer);
    }
  }

  /** The tab's live page, loading its address when it has none yet. */
  private liveView(t: Tab): ViewHandle {
    const view = this.ensureView(t);
    if (!t.loaded && t.url !== '') { t.loaded = true; view.load(t.url, t.byPage ? { byPage: true } : undefined); }
    return view;
  }

  private drivenView(t: Tab): ViewHandle {
    t.drivenAt = Date.now();
    const view = this.liveView(t);
    // ticket 1948: a page never shown has no size of its own; give the agent a desktop window to read and click in.
    if (!t.shown && !this.attached.has(t.id)) view.setBounds(BROWSER.driveViewport, null);
    return view;
  }

  /**
   * ticket 1919: a page nobody is looking at stops being a running process; the tab and its address stay, and it loads again when
   * next shown. Lets go of pages of projects no window has open, of pages long off screen, and of the oldest beyond the cap.
   * Never a page on screen or popped out, one with DevTools, or one an agent drove lately (its form and in-page state would go).
   */
  release(now = Date.now()): void {
    const R = BROWSER.release;
    const idle = [...this.tabs.values()]
      .filter((t) => t.view && !this.attached.has(t.id) && !this.popped.has(t.id) && !t.devtools && !this.isViewer(t.id) && now - t.drivenAt >= R.agentHoldMs)
      .sort((a, b) => a.seenAt - b.seenAt);
    let over = idle.length - R.maxOffscreen;
    const touched = new Set<string>();
    for (const t of idle) {
      const after = this.d.isProjectOpen?.(t.projectId) === false ? R.closedAfterMs : R.idleAfterMs;
      if (over <= 0 && now - t.seenAt < after) continue;
      over -= 1;
      t.url = this.urlOf(t);
      t.title = t.view!.title() || t.title;
      t.view!.destroy();
      t.view = null;
      t.loaded = false;
      t.find = null;
      t.shown = null;
      touched.add(t.projectId);
    }
    for (const projectId of touched) { this.emit(projectId); this.persist(); }
  }

  private tabFor(projectId: string, tabId?: string): Tab | undefined {
    if (tabId) {
      const t = this.tabs.get(tabId);
      return t && t.projectId === projectId ? t : undefined;
    }
    const id = this.agentTab.get(projectId) ?? this.active.get(projectId);
    return id ? this.tabs.get(id) : undefined;
  }

  private told(id: string, t: Tab): BrowserDriveResult {
    const url = this.urlOf(t).slice(0, PANES_DRIVE.urlMax);
    const title = (t.view?.title() || t.title).slice(0, PANES_DRIVE.titleMax);
    return { id, ok: true, tabId: t.id, ...(url !== '' ? { url } : {}), ...(title !== '' ? { title } : {}) };
  }

  private settled(id: string, t: Tab, loaded: boolean): BrowserDriveResult {
    return { ...this.told(id, t), ...(loaded ? {} : { text: PANES_DRIVE.copy.stillLoading }) };
  }

  /** True once the page stopped loading; false when it was still loading at the limit. */
  private async settle(view: ViewHandle): Promise<boolean> {
    const start = Date.now();
    while (view.loading()) {
      if (Date.now() - start >= PANES_DRIVE.settleMs) return false;
      await new Promise((resolve) => setTimeout(resolve, PANES_DRIVE.pollMs));
    }
    return true;
  }

  /**
   * IDX-516: Annotate. `start` puts the highlight overlay in the page, `take` collects the pick (and tells if the script is gone: a navigation
   * replaces the document), `resume` lets the person pick again, `stop` removes the overlay. A failed read is "not alive", never an exception.
   */
  async annotate(tabId: string, op: 'start' | 'take' | 'resume' | 'stop'): Promise<AnnotateTake> {
    const v = this.tabs.get(tabId)?.view;
    const gone: AnnotateTake = { alive: false, pick: null };
    if (!v) return gone;
    try {
      const raw = await v.annotate(op === 'start' ? annotatePageScript() : annotateCallScript(op));
      const r = JSON.parse(raw) as Partial<AnnotateTake>;
      return { alive: r.alive === true, pick: r.pick ?? null, ...(r.esc ? { esc: true } : {}) };
    } catch { return gone; }
  }

  /** IDX-516: the cropped screenshot of a pick: the overlay is hidden while the page is captured, then shown again. Null on any failure. */
  async annotateShot(tabId: string, view: { x: number; y: number; w: number; h: number; vw: number }): Promise<Buffer | null> {
    const v = this.tabs.get(tabId)?.view;
    if (!v) return null;
    try {
      await v.annotate(annotateCallScript('hideOverlay')).catch(() => '');
      try { return await v.captureRect(view); } finally { await v.annotate(annotateCallScript('show')).catch(() => ''); }
    } catch { return null; }
  }

  consoleOf(tabId: string): ConsoleEntry[] { return [...(this.tabs.get(tabId)?.console ?? [])]; }

  /** IDX-65 page-level actions. `openIn` is main's (shell), handled by the caller. */
  command(tabId: string, cmd: BrowserCommand): void {
    const t = this.tabs.get(tabId);
    if (!t) return;
    switch (cmd.type) {
      case 'zoom':
        t.zoom = nextZoom(t.zoom, cmd.dir);
        t.view?.setZoom(t.zoom);
        break;
      case 'find':
        if (cmd.text === '') { t.view?.stopFind(); t.find = null; break; }
        t.find = { text: cmd.text, active: t.find?.text === cmd.text ? t.find.active : 0, matches: t.find?.text === cmd.text ? t.find.matches : 0 };
        t.view?.find(cmd.text, cmd.forward, cmd.next);
        break;
      case 'stopFind':
        t.view?.stopFind();
        t.find = null;
        break;
      case 'hardReload':
        t.view?.hardReload();
        break;
      case 'stop':
        t.view?.stop();
        break;
      case 'devtools':
        if (!t.view) break;
        t.devtools = cmd.mode;
        this.detachTab(tabId); // re-attached below with (or without) its DevTools view
        t.view.setDevTools(cmd.mode);
        break;
      case 'device':
        t.device = cmd.device;
        t.scale = -1; // force the view to take the new emulation on the next sync
        break;
      case 'throttle':
        t.throttle = cmd.id;
        t.view?.setThrottle(cmd.id);
        break;
      case 'clearConsole':
        t.console = [];
        t.errors = 0;
        t.warnings = 0;
        break;
      case 'openIn':
        return;
    }
    this.sync(t.projectId);
    this.emit(t.projectId);
    this.persist();
  }

  setPanel(windowId: string, projectId: string, rect: Rect | null): void {
    if (rect === null) {
      this.placement.delete(projectId);
    } else {
      for (const [pid, p] of [...this.placement]) {
        if (pid !== projectId && p.windowId === windowId) { this.placement.delete(pid); this.sync(pid); }
      }
      this.placement.set(projectId, { windowId, rect });
    }
    this.sync(projectId);
  }

  /**
   * Hide is always honoured from the window that placed the panel, even when the project already left that window
   * (v0.1.6 bug: a hide that failed the ownership check left the page drawn over Home).
   */
  clearPanel(windowId: string, projectId: string): void {
    if (this.placement.get(projectId)?.windowId !== windowId) return;
    this.placement.delete(projectId);
    this.sync(projectId);
  }

  /**
   * The window's front project changed (another project, a new chat, Home = null): only the front project's panel
   * may show a page. Main enforces it so a missed renderer hide can never leave a native view over other UI.
   */
  onWindowFront(windowId: string, activeProjectId: string | null): void {
    for (const [pid, p] of [...this.placement]) {
      if (p.windowId === windowId && pid !== activeProjectId) { this.placement.delete(pid); this.sync(pid); }
    }
    for (const v of this.viewers) {
      const pid = this.projectOf(v);
      if (pid && pid !== activeProjectId && this.popped.get(v)?.windowId === windowId) { this.popped.delete(v); this.sync(pid); }
    }
  }

  /** Native views attached to a window right now (diagnostics and tests). */
  attachedIn(windowId: string): string[] { return [...this.attached].filter(([, w]) => w === windowId).map(([id]) => id); }

  /** IDX-65 pop-out: a view window shows exactly this tab; null = it stopped (docked back, window closing). */
  setTabPanel(windowId: string, tabId: string, rect: Rect | null): void {
    const t = this.tabs.get(tabId);
    if (!t) return;
    const was = this.popped.get(tabId);
    if (rect === null) {
      if (was?.windowId !== windowId) return;
      this.popped.delete(tabId);
    } else {
      this.popped.set(tabId, { windowId, rect });
    }
    this.sync(t.projectId);
    if (!was !== !this.popped.get(tabId)) this.emit(t.projectId);
  }

  onWindowResized(windowId: string): void {
    for (const [pid, p] of this.placement) if (p.windowId === windowId) this.sync(pid);
    for (const [tabId, p] of this.popped) if (p.windowId === windowId) { const pid = this.projectOf(tabId); if (pid) this.sync(pid); }
  }

  onWindowClosed(windowId: string): void {
    for (const [pid, p] of [...this.placement]) if (p.windowId === windowId) this.placement.delete(pid);
    for (const [tabId, w] of [...this.attached]) {
      if (w !== windowId) continue;
      this.attached.delete(tabId); // window gone, views went with it
      const t = this.tabs.get(tabId);
      if (t) t.seenAt = Date.now();
    }
    const projects = new Set<string>();
    for (const [tabId, p] of [...this.popped]) {
      if (p.windowId !== windowId) continue;
      this.popped.delete(tabId);
      const pid = this.projectOf(tabId);
      if (pid) projects.add(pid);
    }
    for (const pid of projects) { this.sync(pid); this.emit(pid); }
  }

  onProjectMoved(projectId: string): void {
    this.placement.delete(projectId);
    for (const v of this.viewersOf(projectId)) this.popped.delete(v);
    this.sync(projectId);
  }

  destroyProject(projectId: string): void {
    for (const id of [...(this.order.get(projectId) ?? []), ...this.viewersOf(projectId)]) this.closeTab(id);
    this.order.delete(projectId);
    this.agentTab.delete(projectId);
    this.placement.delete(projectId);
    this.recent.delete(projectId);
    this.persist();
  }

  /** IDX-638: the start page's "Clear recent": this project's Recent list only (tabs stay). */
  clearRecent(projectId: string): void {
    if (!this.recent.get(projectId)?.length) return;
    this.recent.delete(projectId);
    this.emit(projectId);
    this.persist();
  }

  /** Projects with saved or open tabs (dev-server scans and restore). */
  projects(): string[] { return [...this.order.keys()]; }

  /** What persists: every project's tabs, active tab and recents. */
  snapshot(): SavedBrowser {
    const out: SavedBrowser = {};
    for (const [projectId, ids] of this.order) {
      const tabs = ids.flatMap((id) => {
        const t = this.tabs.get(id);
        return t ? [{ id, url: this.urlOf(t), title: t.view?.title() || t.title, zoom: t.zoom, device: t.device, throttle: t.throttle, ...(t.byPage ? { byPage: true } : {}) }] : [];
      });
      const recent = this.recent.get(projectId) ?? [];
      if (tabs.length === 0 && recent.length === 0) continue;
      out[projectId] = { tabs, activeId: this.active.get(projectId) ?? null, recent: [...recent] };
    }
    return out;
  }

  private urlOf(t: Tab): string {
    // A failed or empty load keeps the address that was asked for (the view may report an error page's own URL).
    if (t.error && t.error.kind !== 'blocked' && t.error.kind !== 'unsupported') return t.error.url;
    const u = t.view?.url() ?? '';
    // A view that has not committed its first navigation yet still reports the address it was asked for.
    return u !== '' && u !== this.d.homeUrl ? u : t.url;
  }

  private ensureView(t: Tab): ViewHandle {
    if (t.view) return t.view;
    const projectId = t.projectId;
    const view = this.d.createView(partitionFor(projectId), {
      onChange: () => { this.emit(projectId); this.persist(); },
      // Defence in depth: the native handler already filters, but a page may only ever open http(s) tabs.
      onOpenUrl: (url) => {
        if (!isPageOpenableUrl(url)) return;
        const viewer = this.isViewer(t.id);
        // A page behind the person's own tab (an agent's) opens its links behind it too.
        const id = this.openTab(projectId, url, viewer || this.active.get(projectId) === t.id);
        if (this.agentTab.get(projectId) === t.id) this.agentTab.set(projectId, id);
        if (viewer) this.d.showBrowser?.(projectId);
      },
      onNavigated: (url) => { if (!/^chrome-error:/i.test(url)) this.noteVisit(t, url); },
      onLoadStart: () => { if (t.error) { t.error = null; this.sync(projectId); this.emit(projectId); } },
      onLoadFailed: (code, description, url) => {
        const kind = classifyNetError(code);
        if (kind === null) return;
        this.setError(t, { kind, url: url.slice(0, BROWSER_LOAD.urlMaxChars), code, detail: description.slice(0, BROWSER_LOAD.detailMaxChars) });
      },
      onCrashed: () => { this.setError(t, { kind: 'crashed', url: this.urlOf(t).slice(0, BROWSER_LOAD.urlMaxChars), code: null, detail: '' }); },
      onBlank: (url) => { if (!t.error) this.setError(t, { kind: 'blank', url: url.slice(0, BROWSER_LOAD.urlMaxChars), code: null, detail: '' }); },
      onNotBlank: (url) => {
        const kept = url.slice(0, BROWSER_LOAD.urlMaxChars);
        if (t.error?.kind !== 'blank' || t.error.url !== kept) return;
        t.error = null;
        this.sync(projectId);
        this.emit(projectId);
      },
      onConsole: (e) => {
        t.console.push(e);
        if (t.console.length > BROWSER.consoleMax) t.console.splice(0, t.console.length - BROWSER.consoleMax);
        if (e.level === 'error') t.errors += 1;
        else if (e.level === 'warning') t.warnings += 1;
        else return;
        this.emitSoon(projectId);
      },
      onFavicon: (f) => { t.favicon = f; this.emitSoon(projectId); },
      onFound: (r) => { if (t.find) { t.find = { ...t.find, ...r }; this.emit(projectId); } },
      onKey: (action) => this.onKey(t, action),
      onDevToolsClosed: () => {
        if (t.devtools === null) return;
        t.devtools = null;
        this.detachTab(t.id);
        this.sync(projectId);
        this.emit(projectId);
      },
    }, this.isViewer(t.id) && /\.pdf(#|$)/i.test(t.url) ? { pdf: true } : undefined);
    t.view = view;
    t.seenAt = Date.now();
    if (t.zoom !== 1) view.setZoom(t.zoom);
    if (t.throttle !== 'none') view.setThrottle(t.throttle);
    t.scale = -1;
    return view;
  }

  private onKey(t: Tab, action: BrowserKeyAction): void {
    switch (action) {
      case 'zoomIn': this.command(t.id, { type: 'zoom', dir: 'in' }); return;
      case 'zoomOut': this.command(t.id, { type: 'zoom', dir: 'out' }); return;
      case 'zoomReset': this.command(t.id, { type: 'zoom', dir: 'reset' }); return;
      case 'reload': this.reload(t.id); return;
      case 'hardReload': this.command(t.id, { type: 'hardReload' }); return;
      case 'devtools': this.command(t.id, { type: 'devtools', mode: t.devtools ? null : 'bottom' }); return;
      case 'back': this.back(t.id); return;
      case 'forward': this.forward(t.id); return;
      case 'newTab': this.openTab(t.projectId); return;
      default:
        // The viewer has no address, device or tab row, and is not a window of its own.
        if (this.isViewer(t.id) && action !== 'find' && action !== 'close' && action !== 'maximize' && action !== 'annotate') return;
        this.d.onKey?.(t.projectId, t.id, action);
    }
  }

  private noteVisit(t: Tab, url: string): void {
    t.url = url;
    t.byPage = url !== t.ownerUrl; // IDX-1360 (L3-4): anything but the owner's own address was reached by the page
    t.loadedAt = Date.now();
    // IDX-527: local files are remembered too (the start page offers the last one).
    // IDX-631: never a sign-in page, never a query string or fragment (tokens, codes, tracking); a search keeps only its text.
    const kept = recentUrl(url, this.searchTemplate);
    if (kept) {
      const list = [kept, ...(this.recent.get(t.projectId) ?? []).filter((u) => u !== kept)].slice(0, BROWSER.recentMax);
      this.recent.set(t.projectId, list);
    }
    // A new page has its own find results and console.
    t.find = null;
    t.console = [];
    t.errors = 0;
    t.warnings = 0;
    this.emit(t.projectId);
    this.persist();
  }

  private sync(projectId: string): void {
    const place = this.placement.get(projectId);
    const activeId = this.active.get(projectId);
    for (const tabId of [...(this.order.get(projectId) ?? []), ...this.viewersOf(projectId)]) {
      const t = this.tabs.get(tabId);
      if (!t) continue;
      const pop = this.popped.get(tabId);
      const where = pop ?? (tabId === activeId ? place : undefined);
      // The start page is drawn by the panel itself: no native view over it.
      if (!where || t.error || (t.view === null && t.url === '')) { this.detachTab(tabId); continue; }
      const host = this.d.hostFor(where.windowId);
      const r = host ? clampViewRect(where.rect, host.contentSize(), this.d.topInset, host.zoomFactor()) : null;
      if (!host || !r) { this.detachTab(tabId); continue; }
      const view = this.liveView(t); // a restored (or let go) tab loads on first show
      const lay = tabLayout(r, t.device, t.devtools);
      if (t.scale !== lay.scale) { view.setDevice(t.device, lay.scale); t.scale = lay.scale; }
      if (this.attached.get(tabId) !== where.windowId) {
        this.detachTab(tabId);
        host.attach(view);
        this.attached.set(tabId, where.windowId);
      }
      view.setBounds(lay.page, lay.devtools);
      t.shown = { page: lay.page, devtools: lay.devtools, zoom: host.zoomFactor() };
    }
  }

  private detachTab(tabId: string): void {
    const windowId = this.attached.get(tabId);
    if (windowId === undefined) return;
    const t = this.tabs.get(tabId);
    const host = this.d.hostFor(windowId);
    if (t?.view && host) host.detach(t.view);
    if (t) { t.shown = null; t.seenAt = Date.now(); }
    this.attached.delete(tabId);
  }

  private emitSoon(projectId: string): void {
    if (!this.d.defer) { this.emit(projectId); return; }
    if (this.pendingEmit.has(projectId)) return;
    this.pendingEmit.add(projectId);
    this.d.defer(() => { this.pendingEmit.delete(projectId); this.emit(projectId); });
  }

  private emit(projectId: string): void {
    const extra = new Set<string>();
    for (const [tabId, p] of this.popped) if (this.tabs.get(tabId)?.projectId === projectId) extra.add(p.windowId);
    this.d.emitTabs(this.state(projectId), [...extra]);
  }

  private persist(): void { this.d.persist?.(this.snapshot()); }
}
