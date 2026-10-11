import type { BrowserTab } from '../../shared/bridge';
import type { Rect, Size } from '../windows/bounds';
import { hasBlockedScheme, isNavigableInPanel, isPageOpenableUrl, normalizeAddress, partitionFor } from './url';
import { clampViewRect } from './view-bounds';

export interface ViewHandle {
  load(url: string): void;
  url(): string;
  title(): string;
  loading(): boolean;
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
  reload(): void;
  setBounds(r: Rect): void;
  /** PNG of what the page shows now. */
  capture(): Promise<Buffer>;
  destroy(): void;
}
export interface ViewCallbacks { onChange(): void; onOpenUrl(url: string): void }
export interface ViewHost {
  attach(v: ViewHandle): void;
  detach(v: ViewHandle): void;
  contentSize(): Size;
  zoomFactor(): number;
}
export interface BrowserDeps {
  createView(partition: string, cb: ViewCallbacks): ViewHandle;
  hostFor(windowId: string): ViewHost | undefined;
  emitTabs(projectId: string, tabs: BrowserTab[]): void;
  newId(): string;
  searchUrl: string;
  homeUrl: string;
  topInset: number;
}

interface Tab { id: string; projectId: string; view: ViewHandle }
interface Placement { windowId: string; rect: Rect }

export class BrowserManager {
  private readonly tabs = new Map<string, Tab>();
  private readonly order = new Map<string, string[]>();
  private readonly active = new Map<string, string>();
  private readonly placement = new Map<string, Placement>();
  private readonly attached = new Map<string, string>(); // tabId → windowId it is a child view of

  constructor(private readonly d: BrowserDeps) {}

  openTab(projectId: string, input?: string): string {
    const id = this.d.newId();
    const view = this.d.createView(partitionFor(projectId), {
      onChange: () => this.emit(projectId),
      // Defence in depth: the native handler already filters, but a page may only ever open http(s) tabs.
      onOpenUrl: (url) => { if (isPageOpenableUrl(url)) this.openTab(projectId, url); },
    });
    this.tabs.set(id, { id, projectId, view });
    this.order.set(projectId, [...(this.order.get(projectId) ?? []), id]);
    view.load(input === undefined || hasBlockedScheme(input) ? this.d.homeUrl : normalizeAddress(input, this.d.searchUrl));
    this.activate(id);
    return id;
  }

  activate(tabId: string): void {
    const t = this.tabs.get(tabId);
    if (!t) return;
    this.active.set(t.projectId, tabId);
    this.sync(t.projectId);
    this.emit(t.projectId);
  }

  closeTab(tabId: string): void {
    const t = this.tabs.get(tabId);
    if (!t) return;
    this.detachTab(tabId);
    t.view.destroy();
    this.tabs.delete(tabId);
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
  }

  list(projectId: string): BrowserTab[] {
    const activeId = this.active.get(projectId);
    return (this.order.get(projectId) ?? []).flatMap((id) => {
      const t = this.tabs.get(id);
      if (!t) return [];
      const v = t.view;
      return [{ id, projectId, url: v.url(), title: v.title(), isLoading: v.loading(), canGoBack: v.canGoBack(), canGoForward: v.canGoForward(), active: id === activeId }];
    });
  }

  projectOf(tabId: string): string | undefined { return this.tabs.get(tabId)?.projectId; }

  navigate(tabId: string, input: string): void {
    const t = this.tabs.get(tabId);
    if (!t || hasBlockedScheme(input)) return;
    const url = normalizeAddress(input, this.d.searchUrl);
    if (!isNavigableInPanel(url)) return;
    t.view.load(url);
  }

  back(tabId: string): void { const v = this.tabs.get(tabId)?.view; if (v?.canGoBack()) v.goBack(); }
  forward(tabId: string): void { const v = this.tabs.get(tabId)?.view; if (v?.canGoForward()) v.goForward(); }
  reload(tabId: string): void { this.tabs.get(tabId)?.view.reload(); }
  /** "Attach page screenshot to chat" (audit Later): PNG of the tab; null for an unknown tab or a failed capture. */
  async capture(tabId: string): Promise<Buffer | null> {
    const v = this.tabs.get(tabId)?.view;
    if (!v) return null;
    try { return await v.capture(); } catch { return null; }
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

  onWindowResized(windowId: string): void {
    for (const [pid, p] of this.placement) if (p.windowId === windowId) this.sync(pid);
  }

  onWindowClosed(windowId: string): void {
    for (const [pid, p] of [...this.placement]) if (p.windowId === windowId) this.placement.delete(pid);
    for (const [tabId, w] of [...this.attached]) if (w === windowId) this.attached.delete(tabId); // window gone, views went with it
  }

  onProjectMoved(projectId: string): void {
    this.placement.delete(projectId);
    this.sync(projectId);
  }

  destroyProject(projectId: string): void {
    for (const id of [...(this.order.get(projectId) ?? [])]) this.closeTab(id);
    this.order.delete(projectId);
    this.placement.delete(projectId);
  }

  private sync(projectId: string): void {
    const place = this.placement.get(projectId);
    const activeId = this.active.get(projectId);
    for (const tabId of this.order.get(projectId) ?? []) {
      const t = this.tabs.get(tabId);
      if (!t) continue;
      if (!place || tabId !== activeId) { this.detachTab(tabId); continue; }
      const host = this.d.hostFor(place.windowId);
      const r = host ? clampViewRect(place.rect, host.contentSize(), this.d.topInset, host.zoomFactor()) : null;
      if (!host || !r) { this.detachTab(tabId); continue; }
      if (this.attached.get(tabId) !== place.windowId) {
        this.detachTab(tabId);
        host.attach(t.view);
        this.attached.set(tabId, place.windowId);
      }
      t.view.setBounds(r);
    }
  }

  private detachTab(tabId: string): void {
    const windowId = this.attached.get(tabId);
    if (windowId === undefined) return;
    const t = this.tabs.get(tabId);
    const host = this.d.hostFor(windowId);
    if (t && host) host.detach(t.view);
    this.attached.delete(tabId);
  }

  private emit(projectId: string): void {
    this.d.emitTabs(projectId, this.list(projectId));
  }
}
