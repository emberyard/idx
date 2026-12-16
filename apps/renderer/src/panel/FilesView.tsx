import { ACTION_COPY, FILES_PANEL, FOLDS, LAYOUT, PANES } from '#config';
import { useChatScope } from '../store/chatScope';
import { withTimeout } from '../lib/withTimeout';
import { ChevronRight, FolderTree, MoreHorizontal, Search } from 'lucide-react';
import { useRegisterPopOut } from './panelPopOut';
import { poppedElsewhere } from '../store/selectors';
import { PoppedOutStub } from '../views/PoppedOutStub';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useEditor } from '../lib/editor';
import { fileMenu, openInEditor, useFileLine, wayFor, type FileOpenDeps } from '../files/openFile';
import { usePrefs } from '../theme/prefs';
import { joinPath } from '../lib/fileUrl';
import { useNarrowerThan } from '../lib/useElementWidth';
import { useAsync } from '../lib/useAsync';
import { isContextMenuKey } from '../lib/dom';
import { fuzzyScore } from '../lib/fuzzy';
import { useActions, useClient, useIdx } from '../store/context';
import { foldMemory } from '../store/foldMemory';
import { useFoldRegion } from '../store/foldRegions';
import { AsyncBoundary, Button, DropdownMenu, EmptyState, FileIcon, ResizeHandle, FoldAllIconButton, IconButton, Input, MiddleText, SkeletonList, TruncatePath, Tooltip, useScopeFolds } from '../ui';
import { FileView } from '../details/FileView';
import { GroupTabs } from './GroupSlot';
import { useChatTimeline } from '../details/useChatItems';
import { ChangedInChat, changedSets, FileTree, filesFoldScope, GitStatusView, gitView, NO_GIT, ShowIgnored, SlowLoadNote, type RowMenu } from './FileTree';
import { projectRelative } from '../chat/paths';
import { EMPTY_MESSAGES } from '../store/store';
import { applyRootChanges, splitChanges } from './filesRefresh';
import type { FileList, FsChange } from '../host/rpc';
import type { GitFileState } from '#config';
import { usePaneStore } from '../panes/paneStore';
import { treeWant } from './filesFit';

export function FilesView({ projectId }: { projectId: string }) {
  useEditor(); // loads the installed editors, so the file menu names the right one the first time it opens
  const client = useClient();
  const root = useIdx((s) => s.projects[projectId]?.path ?? '');
  // The Files tab is where a click opens a file now. The chat's writes still belong on that file (the Changes tab).
  // ticket 1273: inside a chat group, that group's chat (its changed files are marked); else the chat in front.
  const scope = useChatScope();
  const frontChat = useIdx((s) => s.activeSessionByProject[projectId] ?? null);
  const sessionId = scope && scope.columns > 1 ? scope.sessionId : frontChat;
  const timeline = useChatTimeline(sessionId);
  // ticket 1247 r2: the files this chat changed, marked in the tree (from the chat's own "files changed" cards; nothing is asked of the host).
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const changed = useMemo(() => {
    const out: string[] = [];
    for (const m of messages) for (const p of m.parts) if (p.type === 'files_changed') for (const f of p.files) out.push(projectRelative(root, f.path));
    return changedSets(out.filter((x) => !x.startsWith('/')));
  }, [messages, root]);
  const [version, setVersion] = useState(0);
  const [dirTicks, setDirTicks] = useState<Record<string, number>>({});
  const [overlay, setOverlay] = useState<FileList | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [filterStop, setFilterStop] = useState<string | null>(null);
  const [previewGen, setPreviewGen] = useState(0);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selected;
  const [scanGen, setScanGen] = useState(0);
  const tree = useAsync(() => (root ? withTimeout(client.call('files.tree', { root }), PANES.loadTimeoutMs, PANES.copy.tooSlow) : Promise.resolve([])), [root, version]);
  const listed = useRef<FileList | null>(null);
  listed.current = overlay ?? tree.data;
  const listing = useRef(false);
  listing.current = tree.status === 'loading';
  const reloadQueued = useRef(false);
  useEffect(() => {
    if (tree.status === 'loading' || !reloadQueued.current) return;
    reloadQueued.current = false;
    setVersion((v) => v + 1);
  }, [tree.status]);
  // A full re-list replaces any rows we patched by hand.
  const seenList = useRef(tree.data);
  useEffect(() => {
    if (tree.data === seenList.current) return;
    seenList.current = tree.data;
    setOverlay(null);
  }, [tree.data]);

  // ticket 512: a listing that failed because the host was restarted (Connection closed) loads again by itself once the host is back.
  const failed = tree.status === 'error';
  const retryTree = tree.retry;
  useEffect(() => (failed ? client.onStatus((st) => { if (st === 'open') retryTree(); }) : undefined), [client, failed, retryTree]);

  // The host's watcher is refcounted per root: hold it while this view is mounted. ticket 512: it watches the root level plus the folders
  // open here (`openDirs`, below), under a budget; `fallback` = the project is too big to watch fully, so folders refresh when opened
  // and when the window gets focus, and one calm line says so.
  const owner = useId();
  const [fallback, setFallback] = useState<'budget' | 'emfile' | null>(null);
  const [openDirs, setOpenDirs] = useState<string[]>([]);
  const openDirsRef = useRef<string[]>([]);
  openDirsRef.current = openDirs;
  useEffect(() => {
    if (!root) return;
    let live = true;
    // `on: false` before the host has registered the root is a no-op, and the late `on: true` then leaks the watcher.
    // Turn it off once, only after that start has settled. A second off would drop a root another view still holds.
    let settled = false;
    const note = (r: unknown) => { const f = (r as { fallback?: 'budget' | 'emfile' | null } | null | undefined)?.fallback; if (live && f !== undefined) setFallback(f); };
    const started = client.call('files.watch', { root, on: true, owner });
    void started.then((r) => {
      settled = true;
      if (!live) return;
      note(r);
      if (openDirsRef.current.length === 0) return;
      void client.call('files.watchDirs', { root, owner, dirs: openDirsRef.current }).then((d) => { if (live) note(d); }).catch(() => {});
    }).catch(() => { settled = true; });
    const release = () => { void client.call('files.watch', { root, on: false, owner }).catch(() => {}); };
    const off = client.on('files.changed', (e) => {
      if (e.root !== root) return;
      if (e.fallback) setFallback(e.fallback);
      if (e.changes.length === 0) return;
      const { root: rootChanges, dirs } = splitChanges(e.changes);
      // Root rows patch in place so a new file shows without a second listing. Nested paths refresh that folder.
      if (rootChanges.length > 0 && listed.current) {
        const patched = applyRootChanges(listed.current, rootChanges);
        if (patched) setOverlay(patched);
      }
      if (dirs.length > 0) {
        setDirTicks((t) => {
          const n = { ...t };
          for (const d of dirs) n[d] = (n[d] ?? 0) + 1;
          return n;
        });
      }
    });
    return () => {
      live = false;
      off();
      if (settled) release();
      else void started.finally(release);
    };
  }, [client, root, owner]);
  const openKey = openDirs.join('\n');
  useEffect(() => {
    if (!root) return;
    const t = setTimeout(() => {
      void client.call('files.watchDirs', { root, owner, dirs: openDirsRef.current }).then((r) => { const f = (r as { fallback?: 'budget' | 'emfile' | null } | undefined)?.fallback; if (f !== undefined) setFallback(f); }).catch(() => {});
    }, FILES_PANEL.watchDirsDebounceMs);
    return () => clearTimeout(t);
  }, [client, root, owner, openKey]);
  // Fallback: nothing tells us a folder changed, so look again when the user comes back to the window.
  useEffect(() => {
    if (!fallback) return;
    let last = 0;
    const onFocus = () => { const now = Date.now(); if (now - last >= FILES_PANEL.focusRefreshMinMs) { last = now; setVersion((v) => v + 1); } };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [fallback]);

  // Ticket 1783: git state per file (read only, by the host). Asked for again after a quiet batch of file changes, when the window gets focus
  // and after a full re-list; `known: false` (no repository, git missing or too slow) shows no mark at all.
  const [gitFiles, setGitFiles] = useState<Record<string, GitFileState> | null>(null);
  const [gitGen, setGitGen] = useState(0);
  useEffect(() => {
    if (!root) return undefined;
    let live = true;
    void client.call('files.gitStatus', { root }).then((r) => { if (live) setGitFiles(r.known ? r.files : null); }).catch(() => { if (live) setGitFiles(null); });
    return () => { live = false; };
  }, [client, root, gitGen, version]);
  useEffect(() => {
    if (!root) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = client.on('files.changed', (e) => {
      if (e.root !== root || e.changes.length === 0) return;
      clearTimeout(timer);
      timer = setTimeout(() => setGitGen((g) => g + 1), FILES_PANEL.gitRefreshMs);
    });
    let last = 0;
    const onFocus = () => { const now = Date.now(); if (now - last >= FILES_PANEL.focusRefreshMinMs) { last = now; setGitGen((g) => g + 1); } };
    window.addEventListener('focus', onFocus);
    return () => { off(); clearTimeout(timer); window.removeEventListener('focus', onFocus); };
  }, [client, root]);
  const git = useMemo(() => (gitFiles ? gitView(gitFiles) : NO_GIT), [gitFiles]);
  // Ticket 1782: ignored files are listed dimmed unless the Files menu switches them off.
  const showIgnored = usePrefs((st) => st.filesShowIgnored);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const optionsAnchor = useRef<HTMLDivElement>(null);

  // Filter: one deep listing per root/version while a query is typed; fuzzy-ranked, files only.
  const [query, setQuery] = useState('');
  const filtering = query.trim().length > 0;
  const all = useAsync(
    () => (root && filtering ? client.call('files.scan', { root, depth: FILES_PANEL.filterDepth }) : Promise.resolve(null)),
    [root, scanGen, filtering],
  );
  const matches = useMemo(() => {
    if (!filtering || !all.data) return [];
    return all.data.entries
      .filter((n) => n.kind === 'file' && (showIgnored || !n.ignored))
      .flatMap((n) => { const s = fuzzyScore(query.trim(), n.path); return s === null ? [] : [{ path: n.path, s }]; })
      .sort((a, b) => b.s - a.s || a.path.length - b.path.length)
      .slice(0, FILES_PANEL.filterMaxResults)
      .map((m) => m.path);
  }, [all.data, filtering, query, showIgnored]);

  // The listing stopped short: the host's entry cap, or folders at the depth limit (their contents were not listed).
  const capped = all.data !== null && all.data !== undefined && (all.data.truncated
    || all.data.entries.some((n) => n.kind === 'dir' && n.path.split('/').length >= FILES_PANEL.filterDepth));

  // Row menu (tree rows and filter results): Reveal, Copy path, Mention in chat, Open in <editor>.
  const actions = useActions();
  const prefs = usePrefs();
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const menuAnchor = useRef<HTMLElement | null>(null);
  const openMenu: RowMenu = (path, el) => { menuAnchor.current = el; setMenuPath(path); };
  const menuAbs = menuPath ? joinPath(root, menuPath) : '';

  // ticket 1178 RP3: the empty preview offers the first Markdown file at the root (README first) as its one next action.
  const readme = useMemo(() => {
    const files = (overlay ?? tree.data ?? []).filter((n) => n.kind === 'file' && /\.(md|markdown)$/i.test(n.name));
    return (files.find((n) => /^readme/i.test(n.name)) ?? files[0])?.path ?? null;
  }, [overlay, tree.data]);
  const abs = selected ? joinPath(root, selected) : null;
  // ticket 7: a file popped out into its own window previews there only; a docked-back file is selected here once.
  const filePopped = useIdx((s) => (selected ? poppedElsewhere(s, { kind: 'file', projectId, ref: { path: selected } }) : null));
  // ticket 639: the panel header's Pop out acts on the file shown (the one-row ⋯ "File actions" is gone).
  useRegisterPopOut('files', selected && filePopped === null ? () => void actions.popOut({ kind: 'file', projectId, ref: { path: selected } }) : null);
  const fileTarget = useIdx((s) => (s.fileTarget?.projectId === projectId ? s.fileTarget : null));
  useEffect(() => {
    if (!fileTarget) return undefined;
    if (!fileTarget.dir) { setSelected(fileTarget.path); setShowPreview(true); return undefined; }
    // ticket 1331: a folder a chat names: the tree, opened down to it, with its row brought into view (a narrow pane leaves the preview for the tree).
    if (fileTarget.path !== '') foldMemory.setMany(filesFoldScope(projectId), ancestorsOf(fileTarget.path), true);
    setShowPreview(false);
    const t = window.setTimeout(() => { treeBox.current?.querySelector<HTMLElement>(`[role=treeitem][data-path="${CSS.escape(fileTarget.path)}"]`)?.scrollIntoView({ block: 'nearest' }); }, FILES_PANEL.revealFolderMs);
    return () => window.clearTimeout(t);
  }, [fileTarget, projectId]);
  const frame = useRef<HTMLDivElement>(null);
  // Wide: tree left, preview right. Narrow: the tree fills the panel; a picked file replaces it, with a way back.
  const narrow = useNarrowerThan(frame, LAYOUT.filesSplitMinWidth);
  const [showPreview, setShowPreview] = useState(false);
  // ticket 365: the tree's click is the setting's way (here: shown in this panel; ⌘-click: the editor), like every other file.
  const deps = useMemo<FileOpenDeps>(() => ({ actions, chat: null, projectId, root }), [actions, projectId, root]);
  const pick = (path: string, other = false) => {
    if (wayFor(prefs.fileOpen, other) === 'editor') { openInEditor(deps, { abs: joinPath(root, path) }); return; }
    useFileLine.getState().set(joinPath(root, path), undefined); // a tree click has no line: clear a stale one
    setSelected(path); setShowPreview(true);
  };
  const previewOnly = narrow && showPreview && selected !== null;
  const treeOnly = narrow && !previewOnly;
  // ticket 1778: wide with no file open, the tree takes the whole panel (a slim hint under it); a file brings the preview back beside it.
  const treeFull = !narrow && selected === null;
  // ticket 1778: the tree's width, per project; a drag shows at once and is saved when it ends (keys and a reset save at once).
  const savedTreeW = usePrefs((st) => st.filesTreeWidth[projectId]);
  const [dragW, setDragW] = useState<number | null>(null);
  const treeW = dragW ?? savedTreeW ?? FILES_PANEL.tree.default;
  const dragging = useRef(false);
  const lastW = useRef<number | null>(null);
  const saveTreeW = (w: number | null) => {
    const { [projectId]: _was, ...rest } = usePrefs.getState().filesTreeWidth;
    usePrefs.getState().update({ filesTreeWidth: w === null || w === FILES_PANEL.tree.default ? rest : { ...rest, [projectId]: w } });
    setDragW(null);
  };
  // ticket 250: one Expand all / Collapse all toggle for the folders shown now (never walks the disk: a folder's contents load when it opens,
  // so a second press goes one level deeper). State-aware: it says Expand while any shown folder is closed.
  const foldScope = filesFoldScope(projectId);
  const remembered = useScopeFolds(foldScope);
  const treeBox = useRef<HTMLDivElement>(null);
  const [folders, setFolders] = useState({ any: false, closed: false });
  useEffect(() => {
    const el = treeBox.current;
    if (!el) return;
    const calc = () => {
      const dirs = [...el.querySelectorAll('[role=treeitem][aria-expanded]')];
      const closed = dirs.some((d) => d.getAttribute('aria-expanded') === 'false');
      const open = dirs.filter((d) => d.getAttribute('aria-expanded') === 'true').map((d) => (d as HTMLElement).dataset.path ?? '').filter(Boolean).sort();
      setOpenDirs((cur) => (cur.length === open.length && cur.every((x, i) => x === open[i]) ? cur : open));
      setFolders((f) => (f.any === dirs.length > 0 && f.closed === closed ? f : { any: dirs.length > 0, closed }));
    };
    calc();
    const mo = new MutationObserver(calc);
    mo.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-expanded'] });
    return () => mo.disconnect();
  }, [filtering, tree.data, previewOnly]);
  // While the tree is all Files shows, the panel needs only the tree's width: report it (it only grows while shown, so opening a folder
  // never makes the chat jump back and forth). A file open, the split layout or leaving the panel hands the width back to the default.
  useEffect(() => {
    const store = usePaneStore.getState();
    const el = treeBox.current;
    const panel = el?.closest('aside');
    if (!treeOnly || !el || !panel) { store.setFilesWant(null); return undefined; }
    if (filtering) return undefined;
    let most = 0;
    const measure = () => {
      const want = treeWant(el, panel);
      if (want === null || want <= most) return;
      most = want;
      store.setFilesWant(want);
    };
    measure();
    const mo = new MutationObserver(measure);
    mo.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-expanded'] });
    return () => mo.disconnect();
  }, [treeOnly, filtering, tree.data]);
  useEffect(() => () => usePaneStore.getState().setFilesWant(null), []);
  const expandFolders = () => {
    const el = treeBox.current;
    if (el) foldMemory.setMany(foldScope, [...el.querySelectorAll<HTMLElement>('[role=treeitem][aria-expanded=false]')].map((d) => d.dataset.path ?? '').filter(Boolean), true);
  };
  const collapseFolders = () => {
    const el = treeBox.current;
    const shown = el ? [...el.querySelectorAll<HTMLElement>('[role=treeitem][aria-expanded=true]')].map((d) => d.dataset.path ?? '').filter(Boolean) : [];
    foldMemory.setMany(foldScope, [...new Set([...shown, ...Object.keys(remembered).filter((k) => remembered[k])])], false);
  };
  const toggleFolders = () => (folders.closed ? expandFolders() : collapseFolders());
  // ticket 252: ⌥⌘E / ⇧⌥⌘E act here while focus is in the Files list.
  useFoldRegion('files', { expand: expandFolders, collapse: collapseFolders });
  return (
    <div ref={frame} data-fold-region="files" className="flex min-h-0 flex-1">
      {/* The Files group's tab is the folder it shows. */}
      {root ? <GroupTabs><span data-group-tab="files" className="inline-flex h-7 min-w-0 items-center rounded-md bg-overlay-selected px-2.5 text-sm text-foreground"><span className="truncate">{root.split('/').filter(Boolean).at(-1) ?? root}</span></span></GroupTabs> : null}
      <div hidden={previewOnly} data-testid="files-tree-column" data-tree-full={treeFull || undefined}
        style={treeOnly || treeFull ? undefined : { width: treeW, maxWidth: `calc(100% - ${FILES_PANEL.tree.previewMin}px)` }}
        className={cn('relative flex flex-col', treeOnly || treeFull ? 'min-w-0 flex-1' : 'shrink-0 border-r border-border')}>
        {treeOnly || treeFull || previewOnly ? null : (
          <ResizeHandle orientation="vertical" label={FILES_PANEL.resizeTree} direction={1}
            value={treeW} min={FILES_PANEL.tree.min} max={FILES_PANEL.tree.max} defaultValue={FILES_PANEL.tree.default}
            onChange={(v) => { lastW.current = v; setDragW(v); if (!dragging.current) saveTreeW(v); }}
            onReset={() => saveTreeW(null)}
            onDragChange={(d) => { dragging.current = d; actions.setResizing(d); if (!d && lastW.current !== null) saveTreeW(lastW.current); }}
            stretch={false} className="absolute inset-y-0 right-0 z-raised translate-x-1/2" />
        )}
        <div className="flex shrink-0 items-center gap-1 px-3 py-2">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-icon -translate-y-1/2 text-muted-foreground" />
            <Input type="search" size="sm" aria-label="Filter files" placeholder="Filter files" value={query} className="pl-8 text-sm"
              onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); setQuery(''); } }} />
          </div>
          {!filtering && folders.any ? (
            <FoldAllIconButton allOpen={!folders.closed} onToggle={toggleFolders} expandLabel={FOLDS.copy.expandAllFolders} collapseLabel={FOLDS.copy.collapseAllFolders} />
          ) : null}
          <div ref={optionsAnchor} className="shrink-0">
            <Tooltip label={FILES_PANEL.copy.menuLabel}>
              <IconButton label={FILES_PANEL.copy.menuLabel} size="sm" variant="quiet" data-testid="files-options" aria-haspopup="menu" aria-expanded={optionsOpen} onClick={() => setOptionsOpen((o) => !o)}><MoreHorizontal /></IconButton>
            </Tooltip>
          </div>
          <DropdownMenu label={FILES_PANEL.copy.menuLabel} anchorRef={optionsAnchor} open={optionsOpen} onOpenChange={setOptionsOpen}
            entries={[{ kind: 'item', id: 'show-ignored', label: FILES_PANEL.copy.showIgnored, checked: showIgnored, onSelect: () => usePrefs.getState().update({ filesShowIgnored: !showIgnored }) }]} />
        </div>
        <div ref={treeBox} className="min-h-0 flex-1 overflow-y-auto px-3">
        {fallback ? <p role="status" className="px-1.5 py-1 text-xs text-muted-foreground">{FILES_PANEL.copy.largeProject}</p> : null}
        {filtering && capped ? <p role="note" className="px-1.5 py-1 text-xs text-muted-foreground">{FILES_PANEL.filterCappedNotice}</p> : null}
        {filtering ? (
          <AsyncBoundary status={all.status} error={all.error} isEmpty={matches.length === 0} onRetry={all.retry} errorTitle="Files didn't load"
            skeleton={<div className="p-2"><SkeletonList rows={4} rowClassName="h-control-xs" label="Searching files" /></div>}
            empty={<p role="status" className="p-3 text-xs text-muted-foreground">{ACTION_COPY.noMatch('files', query)}</p>}>
            <ul aria-label="Matching files" className="flex flex-col py-1" onKeyDown={(e) => {
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
              const buttons = [...e.currentTarget.querySelectorAll('button')];
              const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
              if (i < 0) return;
              e.preventDefault();
              const n = e.key === 'ArrowDown' ? (i + 1) % buttons.length : (i - 1 + buttons.length) % buttons.length;
              const next = buttons[n];
              next?.focus();
              const label = next?.getAttribute('aria-label');
              if (label) { setSelected(label); if (!narrow) setShowPreview(true); }
            }}>
              {matches.map((path) => (
                <li key={path}>
                  <button type="button" aria-label={path} aria-current={path === selected || undefined} tabIndex={path === (matches.includes(filterStop ?? '') ? filterStop : matches[0]) ? 0 : -1} onFocus={() => setFilterStop(path)} onClick={(e) => pick(path, e.metaKey)}
                    onContextMenu={(e) => { e.preventDefault(); openMenu(path, e.currentTarget); }}
                    onKeyDown={(e) => { if (isContextMenuKey(e)) { e.preventDefault(); openMenu(path, e.currentTarget); } }}
                    className={cn('flex min-h-control-xs w-full items-center gap-1.5 rounded-sm px-1.5 text-left text-xs transition-quick hover:bg-overlay-hover focus-ring-inset', path === selected && 'bg-overlay-selected text-foreground-strong')}>
                    <FileIcon name={path} />
                    <TruncatePath path={path} className="flex-1" />
                  </button>
                </li>
              ))}
            </ul>
          </AsyncBoundary>
        ) : (
        <AsyncBoundary status={tree.status} error={tree.error} isEmpty={!(overlay ?? tree.data) || (overlay ?? tree.data)!.length === 0} onRetry={tree.retry} errorTitle="Files didn't load"
          skeleton={<div className="p-2"><SkeletonList rows={8} rowClassName="h-control-xs" label="Loading files" /><SlowLoadNote className="px-1.5 pt-2" /></div>}
          empty={<EmptyState compact icon={FolderTree} title={FILES_PANEL.copy.emptyFolder} />}>
          {/* ticket 1181 (1b-29): the list fades in where the skeleton rows were (same row height), so nothing pops in or shifts. */}
          <div className="animate-reveal"><ChangedInChat.Provider value={changed}><ShowIgnored.Provider value={showIgnored}><GitStatusView.Provider value={git}><FileTree root={root} projectId={projectId} version={version} dirTicks={dirTicks} nodes={overlay ?? tree.data ?? []} selected={selected} onSelect={pick} onMenu={openMenu} /></GitStatusView.Provider></ShowIgnored.Provider></ChangedInChat.Provider></div>
        </AsyncBoundary>
        )}
        </div>
        {treeFull ? (
          <div data-testid="files-slim-hint" className="flex shrink-0 items-center gap-2 border-t border-border px-3 py-1.5 type-meta text-muted-foreground">
            <span className="min-w-0 flex-1 truncate">{FILES_PANEL.copy.noFileHint}</span>
            {readme ? <Button size="sm" variant="quiet" data-testid="files-open-readme" onClick={() => pick(readme)}>{FILES_PANEL.copy.openNamed(readme)}</Button> : null}
          </div>
        ) : null}
        <DropdownMenu label="File" anchorRef={menuAnchor} open={menuPath !== null} onOpenChange={(o) => { if (!o) setMenuPath(null); }}
          entries={menuPath ? fileMenu(deps, { abs: menuAbs }) : []} />
      </div>
      {treeOnly || treeFull ? null : (
        <section aria-label="Preview" className="flex min-w-0 flex-1 flex-col">
          {selected && abs ? (
            <>
              <Breadcrumb path={selected} onRoot={() => (previewOnly ? setShowPreview(false) : setSelected(null))}
                onFolder={(dir) => { foldMemory.setMany(foldScope, ancestorsOf(dir), true); if (previewOnly) setShowPreview(false); }} />
              {filePopped ? <PoppedOutStub view={filePopped} /> : <div className="flex min-h-0 flex-1 flex-col overflow-auto"><FileView key={`${abs}:${previewGen}`} root={root} path={abs} timeline={timeline} showPath={false} /></div>}
            </>
          ) : null}
        </section>
      )}
    </div>
  );
}

/** `a/b/c` → `a`, `a/b`, `a/b/c`: the folders to open so `c` shows in the tree. */
const ancestorsOf = (dir: string): string[] => dir.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'));

/**
 * ticket 1247 r2: where the open file sits, as steps back: Files (the whole tree), each folder (opens it in the tree), then the file. A deep
 * path keeps its first and last two folders; the middle is one "…". ticket 1345: a folder step keeps a readable width (never a 2 px sliver); in a
 * narrow pane the folders fold into the "…" by the bar's own width (container query), the last folder last, and the file name is cut in the
 * middle so its end (the extension) stays.
 */
function Breadcrumb({ path, onRoot, onFolder }: { path: string; onRoot: () => void; onFolder: (dir: string) => void }) {
  const parts = path.split('/');
  const name = parts.pop() ?? path;
  const dirs = parts.map((p, i) => ({ label: p, dir: parts.slice(0, i + 1).join('/') }));
  // Folders before the last one ("lead"; a deep path keeps its first and next-to-last), then one "…" gap, then the last folder.
  // Below 28rem the lead folders fold away (the gap stands for them); below 18rem the last folder does too.
  const lead = dirs.length > 3 ? [dirs[0]!, dirs.at(-2)!] : dirs.slice(0, -1);
  const last = dirs.at(-1);
  const gapAt = dirs.length > 3 ? 'flex' : lead.length > 0 ? 'hidden @max-md/crumb:flex' : last ? 'hidden @max-2xs/crumb:flex' : null;
  const sep = <ChevronRight aria-hidden className="size-icon-sm shrink-0 text-subtle-foreground" />;
  const step = (d: (typeof dirs)[number], fold: string) => (
    <span key={d.dir} className={cn('flex shrink-0 items-center gap-0.5', fold)}>
      {sep}
      <Button size="sm" variant="quiet" data-crumb={d.dir} aria-label={d.dir} onClick={() => onFolder(d.dir)} className="max-w-[16ch]"><span className="truncate">{d.label}</span></Button>
    </span>
  );
  const gap = gapAt ? <span key="gap" aria-hidden className={cn('shrink-0 items-center gap-0.5', gapAt)}>{sep}<span className="px-1 text-subtle-foreground">…</span></span> : null;
  return (
    <nav aria-label={FILES_PANEL.copy.crumbLabel} data-testid="files-breadcrumb" className="@container/crumb flex h-control shrink-0 items-center gap-0.5 overflow-hidden border-b border-border px-2 type-meta">
      <Button size="sm" variant="quiet" data-crumb="root" onClick={onRoot} className="shrink-0">{FILES_PANEL.copy.crumbRoot}</Button>
      {dirs.length > 3 ? [step(lead[0]!, '@max-md/crumb:hidden'), gap, step(lead[1]!, '@max-md/crumb:hidden')] : [...lead.map((d) => step(d, '@max-md/crumb:hidden')), gap]}
      {last ? step(last, '@max-2xs/crumb:hidden') : null}
      {sep}
      <Tooltip bare label={path}><span aria-current="page" aria-description={path} className="flex min-w-16 flex-1 px-1 font-medium text-foreground"><MiddleText text={name} tip={false} className="flex-1" /></span></Tooltip>
    </nav>
  );
}
