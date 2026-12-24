import { VIEWER } from '@idx/protocol/config-viewer';
import { ArrowLeft } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type BrowserTab, preload } from '../../host/preload';
import { fileHref } from '../../chat/links';
import { BrowserFindBar } from '../../panel/BrowserViewFind';
import { BrowserViewError } from '../../panel/BrowserViewError';
import { NativeViewHost } from '../../panel/NativeViewHost';
import { BrowserAnnotateBar, BrowserAnnotateList } from '../../panel/BrowserAnnotate';
import { useAnnotate } from '../../panel/useAnnotate';
import { fileKindOf } from '../fileKinds';
import { copyText } from '../../lib/clipboard';
import { Button } from '../../ui';

/** The page of one local file: `undefined` while it is asked for, `null` when this window cannot have one (the caller shows its own preview). */
export function useFilePage(projectId: string | null, path: string, wanted: boolean, mtime: number | null): { tabId: string | null | undefined; tab: BrowserTab | null } {
  const api = preload().browser;
  // A PDF opens at its page, as wide as the panel, without the thumbnails column (its own toolbar brings that back).
  const url = fileKindOf(path) === 'pdf' ? `${fileHref(path)}${VIEWER.pdfView}` : fileHref(path);
  const [page, setPage] = useState<{ of: string; tabId: string | null } | null>(null);
  const [tab, setTab] = useState<BrowserTab | null>(null);
  useEffect(() => {
    if (!wanted || !projectId) return undefined;
    let live = true;
    let id: string | null = null;
    const off = api.onState(projectId, (s) => { if (live) setTab((id !== null && s.viewers?.find((t) => t.id === id)) || null); });
    void api.openViewer(projectId, url).then((got) => { if (!live) return; id = got; setPage({ of: url, tabId: got }); });
    return () => { live = false; off(); setTab(null); };
  }, [api, projectId, url, wanted]);
  const tabId = page?.of === url ? page.tabId : undefined;
  // Read again when the file is newer than what the page loaded (Chromium keeps the scroll through a reload). A page kept from before is checked too.
  const loadedAt = tab?.loadedAt ?? null;
  const asked = useRef('');
  useEffect(() => {
    if (!tabId || mtime === null || loadedAt === null || mtime <= loadedAt || asked.current === `${tabId}:${mtime}`) return;
    asked.current = `${tabId}:${mtime}`;
    api.reloadTab(tabId);
  }, [api, tabId, mtime, loadedAt]);
  if (!wanted || !projectId) return { tabId: null, tab: null };
  return { tabId, tab: tab && tab.id === tabId ? tab : null };
}

/** What the viewer's toolbar drives on a page. */
export interface PageControls { annotate: ReturnType<typeof useAnnotate> }

/**
 * ticket 1899: an HTML report (or a PDF) as a real page inside the viewer: the same page view, session and rules as the Browser panel, without its
 * address bar. Its keys (find, close, annotate, enlarge) act on the viewer.
 */
export function PageStage({ projectId, tabId, tab, annotate, path, onClose, onMaximize, fallback }: {
  projectId: string; tabId: string | null | undefined; tab: BrowserTab | null; annotate: ReturnType<typeof useAnnotate>; path: string; onClose?: (() => void) | undefined; onMaximize(): void; fallback: ReactNode;
}) {
  const api = preload().browser;
  const [find, setFind] = useState<number | null>(null);
  const keys = useRef({ annotate, onClose, onMaximize });
  keys.current = { annotate, onClose, onMaximize };
  useEffect(() => api.onUi((e) => {
    if (e.projectId !== projectId || e.tabId !== tabId) return;
    if (e.action === 'find') setFind((n) => (n ?? 0) + 1);
    else if (e.action === 'close') keys.current.onClose?.();
    else if (e.action === 'annotate') { if (keys.current.annotate.pageKey) keys.current.annotate.toggle(); }
    else if (e.action === 'maximize') keys.current.onMaximize();
  }), [api, projectId, tabId]);
  const place = useCallback((b: Parameters<typeof api.placeTab>[1]) => { if (tabId) api.placeTab(tabId, b); }, [api, tabId]);
  const error = tab?.error ?? null;
  const host = useMemo(() => (tabId ? <NativeViewHost key={tabId} place={place} snapshot={() => api.snapshot(tabId)} /> : null), [tabId, place, api]);
  if (tabId === null) return <>{fallback}</>;
  return (
    <div data-testid="page-stage" data-native-tab={tabId} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {annotate.on && tab ? <BrowserAnnotateBar a={annotate} /> : null}
      {find !== null && tab && tabId ? <BrowserFindBar tab={tab} focusNonce={find} onFind={(text, forward, next) => void api.command(tabId, { type: 'find', text, forward, next })} onClose={() => { setFind(null); void api.command(tabId, { type: 'stopFind' }); }} /> : null}
      {tab?.canGoBack ? <div className="flex shrink-0 items-center px-2 pb-1"><Button size="sm" variant="quiet" data-testid="page-back" onClick={() => api.backTab(tab.id)}><ArrowLeft aria-hidden />{VIEWER.copy.backInPage}</Button></div> : null}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {error ? null : host}
        {error && tab ? (
          <BrowserViewError error={error} onRetry={() => api.navigateTab(tab.id, fileHref(path))} onCopy={() => void copyText(error.url, 'Address')}
            onOpenExternal={() => void preload().openInEditor(path, 'default')} onReveal={(p) => void preload().revealInFinder(p)} />
        ) : null}
      </div>
      {annotate.listOpen && tab ? <BrowserAnnotateList a={annotate} onClose={annotate.closeList} /> : null}
    </div>
  );
}
