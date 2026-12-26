import { ANNOTATE, DETAILS, FILE_ERRORS, FILE_OPEN, FILES, UNITS, type FileErrorKind } from '#config';
import { VIEWER } from '@idx/protocol/config-viewer';
import { Copy, FileQuestion, FolderOpen, Globe, Image as ImageIcon, WrapText } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { attachmentEntries, copyAttachment } from '../attachments/attachmentRows';
import { CodeBlock } from '../chat/CodeBlock';
import { useFileLine, fileMenu, locate } from '../files/openFile';
import { useFileDeps } from '../files/useFileDeps';
import { MarkdownPage } from './MarkdownPage';
import { fileHref, insideProject } from '../chat/links';
import type { TimelineItem } from '../chat/timeline';
import { editLines } from '../chat/ToolStep';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { basename, fileUrl } from '../lib/fileUrl';
import { useEditor } from '../lib/editor';
import { fileErrorKindOf } from '../lib/fileError';
import { formatBytes, formatDuration, plural } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { UnifiedLines } from '../panel/DiffLines';
import { useAnnotate } from '../panel/useAnnotate';
import { usePaneStore } from '../panes/paneStore';
import type { FileContent } from '../host/rpc';
import { viewOwner } from '../attachments/viewAsk';
import { useActions, useClient, useIdx } from '../store/context';
import { noMessageBoxReason } from '../chat/chatTerminalTab';
import { selectActiveSessionId } from '../store/selectors';
import { useLab } from '../store/labs';
import { AsyncBoundary, Button, EmptyState, type MenuEntry, SkeletonList, Tooltip, useOverlayStore } from '../ui';
import { CsvPreview, HtmlPreview, JsonPreview, NoPreview, NotebookPreview, usePictureSrc } from './FilePreviews';
import { editsOf } from './itemKinds';
import { extOf, FILE_KIND_LABEL, fileKindOf, hasSourceTab, isTextKind, langFor, type FileKind } from './fileKinds';
import { LinesViewer } from './LinesViewer';
import { askFile, askSelection, askTime, atPath, linesOf } from './viewer/ask';
import { type FileSet, isMedia, useFileSet } from './viewer/fileSet';
import { FilmStrip } from './viewer/FilmStrip';
import { MediaStage } from './viewer/MediaStage';
import { PageStage, useFilePage } from './viewer/PageStage';
import { type Area, PictureStage, type Size, zoomStep } from './viewer/PictureStage';
import { keepPlace, placeOf, type Zoom } from './viewer/places';
import { useFileStamp } from './viewer/useFileStamp';
import { type FileVersion, versionsOf } from './viewer/versions';
import { ViewerBar } from './viewer/ViewerBar';

const QuoteSelection = lazy(() => import('../chat/QuoteSelection').then((m) => ({ default: m.QuoteSelection })));
const C = DETAILS.file.copy;
const V = VIEWER.copy;
/** ticket 1247 r2: long lines wrap by default in a code preview, remembered for every file (a per-viewer convenience). */
const WRAP_KEY = 'idx:files:wrap';
const readWrap = (): boolean => { try { return localStorage.getItem(WRAP_KEY) !== '0'; } catch { return true; } };
const writeWrap = (on: boolean): void => { try { localStorage.setItem(WRAP_KEY, on ? '1' : '0'); } catch { /* private window: not remembered */ } };
/** A file type in words for the no-preview card: its extension in capitals (`ZIP`), or "These" when it has none. */
const extLabel = (abs: string): string => { const e = extOf(abs); return e ? e.toUpperCase() : 'These'; };
const clockOf = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const NO_EDITS: readonly TimelineItem[] = [];
type Mode = 'preview' | 'source' | 'changes';
/** What this path is looked at as; it starts again on every other path. */
interface Look { of: string; mode: Mode; version: number | null; zoom: Zoom; pointing: boolean; limit: number | undefined }
const lookAt = (path: string): Look => ({ of: path, mode: 'preview', version: null, zoom: placeOf(path).zoom, pointing: false, limit: undefined });

const typing = (t: Element | null): boolean => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
/** The control in the chat that opened a file keeps the focus after a click: the arrows go to the file then too. */
const OPENERS = '[data-sent-file],[data-sent-image],[data-made],[data-detail-chip]';

/**
 * tickets 263-266, 1899: one file an agent wrote, edited, sent or named, as large as the panel allows, under one toolbar that is the same for every
 * kind. It shows the file as it is on disk now and draws it again by itself when that changes, keeping the scroll, the zoom and the place in a
 * video. An HTML report is a real page (viewer/PageStage), a picture has fit, zoom, drag and a filmstrip. Read only, always: nothing here edits a
 * file, and Ask only puts a reference in the message box.
 * ticket 526: THE file viewer. Opened shows it for a chat's file (with that chat's edits and its other files); the Files panel and a popped-out
 * file window show the same component. `path` is absolute; `onStep` shows another file of the set in its place.
 */
export function FileView({ path, root, timeline = NO_EDITS, title, onStep, onClose }: { path: string; root: string; timeline?: readonly TimelineItem[]; /** ticket 1338: the name its Opened tab uses ("Picture 2"); the file's own name otherwise. */ title?: string; onStep?: (path: string) => void; onClose?: () => void }) {
  const client = useClient();
  useEditor(); // loads the installed editors, so the menu names the one that is used
  const deps = useFileDeps();
  const actions = useActions();
  const projectId = deps.projectId;
  const [wrap, setWrapState] = useState(readWrap);
  const setWrap = (on: boolean): void => { setWrapState(on); writeWrap(on); };
  const kind = fileKindOf(path);
  const name = title ?? basename(path);
  const rel = insideProject(root, path);
  const edits = useMemo(() => editsOf(timeline, path), [timeline, path]);
  const [lookState, setLook] = useState<Look>(() => lookAt(path));
  const look = lookState.of === path ? lookState : lookAt(path);
  const change = useCallback((part: Partial<Look>): void => setLook((l) => ({ ...(l.of === path ? l : lookAt(path)), ...part })), [path]);
  // ticket 365: opened at a line (`a.ts:12`): the code view, scrolled to that line and marked.
  const at = useFileLine((st) => (st.at?.abs === path ? st.at : null));
  useEffect(() => { if (at) change({ mode: 'source' }); }, [at?.nonce, change]); // eslint-disable-line react-hooks/exhaustive-deps
  const disk = useFileStamp(path);
  const { stamp } = disk;
  const set = useFileSet(timeline, root, path);

  // Reading: again whenever an edit of this file lands, or the file on disk changed.
  const edited = edits.map((e) => (e.output === null ? 'r' : e.isError ? 'e' : 'o')).join('');
  const outsideOk = rel === null && VIEWER.readsOutside.includes(`.${extOf(path)}`);
  const versions = useMemo(() => versionsOf(edits), [edits]);
  const old = look.version === null ? null : versions.find((x) => x.n === look.version) ?? null;
  const isPage = kind === 'html' || kind === 'pdf';
  const pageWanted = isPage && !old && look.mode === 'preview' && stamp?.kind === 'file';
  const { tabId, tab } = useFilePage(projectId, path, pageWanted, stamp?.mtime ?? null);
  const annotateLab = useLab(ANNOTATE.labId).allows({ projectId: projectId ?? '' });
  // ticket 1917: a chat shown as a terminal has no message box: Ask stays in place with the reason, Point is left out.
  const askOff = useIdx((s) => {
    const of = viewOwner(s); // ticket 1962: a popped-out window has no chat in front
    return noMessageBoxReason(s, of?.projectId ?? s.activeProjectId, of?.sessionId ?? selectActiveSessionId(s));
  });
  // ticket 1962: a popped-out window asks the chat the file was opened from (none = no chat to ask).
  const owned = useIdx((s) => viewOwner(s) !== null);
  const canAsk = preload().windowKind !== 'view' || owned;
  const annotate = useAnnotate(projectId ?? '', tab, annotateLab && canAsk && kind === 'html' && pageWanted && !!tab && !tab.error);
  // A page reads its own file: the text is needed only for the source, and where no page can be had.
  const needText = isTextKind(kind) && !(kind === 'html' && pageWanted && tabId !== null);
  type Read = { of: string; got: FileContent | { kind: 'failed'; reason: FileErrorKind } | null };
  const text = useAsync<Read>(
    // ticket 1780: the host says why a read failed; that reason picks the sentence (anything else is a failed call, shown with Retry).
    // ticket 917: a report, note or table outside every project is read by the desktop. ticket 1781: a long file opens in part.
    async () => ({
      of: path,
      got: !needText ? null
        : rel !== null ? await client.call('files.read', { root, path: rel, ...(look.limit !== undefined ? { maxBytes: look.limit } : {}) }).catch((e: unknown) => { const reason = fileErrorKindOf(e); if (reason === null) throw e; return { kind: 'failed' as const, reason }; })
        : outsideOk ? await preload().readMarkdown(path) : null,
    }),
    [root, rel, needText, edited, disk.rev, path, look.limit],
  );
  const read = text.data?.of === path ? text.data.got : null;
  const body = old ? old.text : read?.kind === 'text' ? read.text : null;

  const mode: Mode = look.mode === 'source' && (hasSourceTab(kind) && kind !== 'svg') ? 'source' : look.mode === 'changes' && edits.length > 0 ? 'changes' : 'preview';
  const picture = kind === 'image' || kind === 'svg';
  const pic = usePictureSrc(path, root, rel, disk.rev, picture && stamp !== null && stamp?.kind !== 'dir' && disk.rev !== '');
  const [shown, setShown] = useState<{ of: string; size: Size; percent: number; seconds: number } | null>(null);
  const [broken, setBroken] = useState<string | null>(null);
  const isBroken = broken === `${path}|${disk.rev}`;
  const [counts, setCounts] = useState('');
  useEffect(() => setCounts(''), [path]);
  const player = useRef<HTMLMediaElement | null>(null);
  const size = shown?.of === path ? shown.size : null;
  const setZoom = useCallback((zoom: Zoom): void => { keepPlace(path, { zoom }); change({ zoom }); }, [path, change]);

  // The panel is wider while a file is on screen (a width the person dragged wins).
  useLayoutEffect(() => { usePaneStore.getState().viewer(1); return () => usePaneStore.getState().viewer(-1); }, []);

  const frame = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const steps = onStep !== undefined && set.files.length > 1;
  const step = useCallback((d: 1 | -1): void => { const n = set.files.length; const next = set.files[(((set.at + d) % n) + n) % n]; if (next && next !== path) onStep?.(next); }, [set, path, onStep]);

  // Back where the person was in this file, once its text is there.
  const placed = useRef('');
  useLayoutEffect(() => {
    if (body === null || placed.current === path) return;
    placed.current = path;
    const box = frame.current?.querySelector<HTMLElement>('[data-viewer-scroll]');
    if (box && !at) box.scrollTop = placeOf(path).top;
  }, [body, path, at]);
  const onScroll = (e: { target: EventTarget }): void => { if (e.target instanceof HTMLElement && 'viewerScroll' in e.target.dataset && placed.current === path) keepPlace(path, { top: e.target.scrollTop }); };

  const reference = atPath(root, path);
  const put = (words: string): void => actions.mentionInComposer(words);
  const selected = (range: Range, words: string): void => { const box = scroller.current; put(askSelection(reference, words, box ? linesOf(range, box, body) : null)); };
  const ask = (): void => {
    const sel = window.getSelection();
    const words = sel?.toString().trim() ?? '';
    if (sel && words && sel.rangeCount > 0 && scroller.current?.contains(sel.getRangeAt(0).commonAncestorContainer)) { selected(sel.getRangeAt(0), words); return; }
    // The picture goes along, so an agent that is not in this folder sees it too.
    if (picture) actions.attachToComposer([path]);
    put(kind === 'video' || kind === 'audio' ? askTime(reference, player.current?.currentTime ?? 0) : askFile(reference));
  };
  const askArea = (a: Area, of: Size): void => { change({ pointing: false }); actions.attachToComposer([path]); put(VIEWER.text.area(reference, a, of)); };

  const pageZoom = tab && kind === 'html' ? Math.round(tab.zoom * 100) : null;
  const zoomBy = (d: 1 | -1): void => {
    if (picture) setZoom(zoomStep(shown?.percent ?? 100, d));
    else if (tabId && pageZoom !== null) void preload().browser.command(tabId, { type: 'zoom', dir: d === 1 ? 'in' : 'out' });
  };
  const zoomTo = (to: 'fit' | 100): void => { if (picture) setZoom(to); else if (tabId && pageZoom !== null) void preload().browser.command(tabId, { type: 'zoom', dir: 'reset' }); };
  const canPoint = canAsk && askOff === null && ((picture && !isBroken && size !== null) || (kind === 'html' && !!annotate.pageKey));
  const pointing = kind === 'html' ? annotate.on : look.pointing;
  const togglePoint = (): void => { if (kind === 'html') annotate.toggle(); else change({ pointing: !look.pointing }); };

  // Keys: the arrows step, + - 0 1 zoom, Space plays. Only while the viewer has the focus, or nothing does (a click on a file in the chat leaves
  // the focus there), and never from a text field, a menu or another control that uses the key itself.
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const el = frame.current;
    if (!el || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || useOverlayStore.getState().count > 0) return;
    const on = document.activeElement;
    const inside = !!on && el.contains(on);
    const idle = !on || on === document.body || on.matches(OPENERS);
    if (!inside && !(idle && document.querySelector('[data-testid="file-view"][data-steps]') === el)) return;
    if (typing(on) || (typeof el.checkVisibility === 'function' && !el.checkVisibility()) || on?.closest('[role="tablist"],[role="separator"]')) return;
    const act = (fn: () => void): void => { e.preventDefault(); e.stopPropagation(); fn(); };
    if (e.key === 'Escape' && look.pointing) { act(() => change({ pointing: false })); return; }
    if (on instanceof HTMLMediaElement) return; // the player's own keys
    if (steps && e.key === 'ArrowRight') { act(() => step(1)); return; }
    if (steps && e.key === 'ArrowLeft') { act(() => step(-1)); return; }
    if (!inside) return; // with the focus nowhere, digits and Space belong to a waiting approval card and the page
    if (picture && (e.key === '=' || e.key === '+')) act(() => zoomBy(1));
    else if (picture && e.key === '-') act(() => zoomBy(-1));
    else if (picture && e.key === '0') act(() => zoomTo('fit'));
    else if (picture && e.key === '1') act(() => zoomTo(100));
    else if ((kind === 'video' || kind === 'audio') && e.key === ' ' && !(on instanceof HTMLButtonElement && inside)) act(() => { const p = player.current; if (p) { if (p.paused) void p.play().catch(() => undefined); else p.pause(); } });
  };
  useEffect(() => {
    const on = (e: KeyboardEvent): void => keys.current(e);
    window.addEventListener('keydown', on, true);
    return () => window.removeEventListener('keydown', on, true);
  }, []);

  const facts = [
    size && size.w > 1 ? `${size.w} \u00d7 ${size.h}` : null,
    shown?.of === path && Number.isFinite(shown.seconds) && shown.seconds > 0 ? formatDuration(shown.seconds * 1000) : null,
    counts || null,
    body !== null && !counts && kind !== 'html' ? plural(body === '' ? 0 : body.replace(/\n$/, '').split('\n').length, 'line') : null,
    !size && !counts ? FILE_KIND_LABEL[kind] : null,
    stamp?.kind === 'file' ? formatBytes(stamp.size) : null,
  ].filter((x): x is string => x !== null);

  const versionRows: MenuEntry[] = edits.length === 0 ? [] : [
    { kind: 'item', id: 'now', label: V.now, checked: !old && mode !== 'changes', onSelect: () => change({ version: null, mode: 'preview' }) },
    ...versions.slice(0, -1).reverse().map((x: FileVersion): MenuEntry => ({ kind: 'item', id: `v${x.n}`, label: V.version(x.n), ...(x.at !== null ? { quiet: clockOf(x.at) } : {}), checked: old?.n === x.n, onSelect: () => change({ version: x.n, mode: 'preview' }) })),
    { kind: 'separator', id: 'sep' },
    { kind: 'item', id: 'changed', label: V.whatChanged, checked: mode === 'changes', onSelect: () => change({ version: null, mode: 'changes' }) },
  ];
  // One menu for every way out: the file menu every surface has, without the rows this view already is (open here, mention).
  const more: MenuEntry[] = [
    ...(picture ? [{ kind: 'item' as const, id: 'copy-picture', label: V.copyPicture, icon: ImageIcon, onSelect: () => void copyAttachment({ path, name: basename(path), kind: 'image' }) }] : []),
    ...(codeShown(kind, mode) ? [{ kind: 'item' as const, id: 'wrap', label: V.wrap, icon: WrapText, checked: wrap, onSelect: () => setWrap(!wrap) }] : []),
    ...(isPage && projectId ? [{ kind: 'item' as const, id: 'browser', label: V.openBrowser, icon: Globe, onSelect: () => actions.openUrlInPanel(projectId, fileHref(path), deps.chat) }] : []),
    ...fileMenu(deps, { abs: path }, attachmentEntries({ path, name: basename(path), kind: picture ? 'image' : 'file' }, { withoutCopyPath: true }).filter((e) => !(picture && e.id === 'attachment-copy')))
      .filter((e) => e.id !== 'file-open-idx' && e.id !== 'file-mention'),
  ];

  const gone = (
    <EmptyState variant="page" icon={FileQuestion} title={FILE_ERRORS.copy['not-found']}
      action={(
        <div data-testid="file-gone" className="flex flex-wrap items-center justify-center gap-1.5">
          <Tooltip label={FILE_OPEN.copy.locateTitle}><Button size="sm" variant="secondary" data-testid="file-reveal-nearest" onClick={() => locate({ abs: path })}><FolderOpen />{FILE_ERRORS.revealNearest}</Button></Tooltip>
          <Button size="sm" variant="quiet" onClick={() => void copyText(path, 'Path')}><Copy />{FILE_OPEN.copy.copyPath}</Button>
        </div>)} />
  );
  const failed = (reason: FileErrorKind): ReactNode => (reason === 'not-found' ? gone : (
    <EmptyState variant="page" icon={FileQuestion} title={FILE_ERRORS.copy[reason]}
      action={<div data-testid="file-failed" data-reason={reason}><Button size="sm" variant="secondary" data-testid="file-retry" onClick={text.retry}>{FILE_ERRORS.retry}</Button></div>} />
  ));
  const scrolled = (children: ReactNode, padded = true): ReactNode => (
    <div ref={scroller} {...(padded ? { 'data-viewer-scroll': '' } : {})} data-quote-source className={padded ? 'flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-auto p-3' : 'flex min-h-0 min-w-0 flex-1 flex-col'}>{children}</div>
  );
  /** Text of this kind, now or as it was at an earlier version. */
  const words = (value: string): ReactNode => {
    if (kind === 'html' && mode === 'preview') return <HtmlPreview text={value} dirUrl={fileUrl(path.slice(0, path.lastIndexOf('/')) || '/')} />;
    if (kind === 'csv' && mode === 'preview') return scrolled(<CsvPreview text={value} name={basename(path)} onCounts={setCounts} />, false);
    return scrolled(
      <>
        <TextBody kind={kind} mode={mode} text={value} path={path} wrap={wrap} {...(at ? { line: at.line, nonce: at.nonce } : {})} />
        {!old && read?.kind === 'text' && read.partial ? (
          <div data-testid="file-partial" className="flex flex-wrap items-center gap-2 type-meta text-muted-foreground">
            <span>{FILE_ERRORS.partial(formatBytes(read.partial.shown), formatBytes(read.partial.total))}</span>
            {read.partial.shown < Math.min(read.partial.total, FILES.partialMaxBytes)
              ? <Button size="sm" variant="secondary" data-testid="file-load-more" disabled={text.status === 'loading'} onClick={() => change({ limit: read.partial!.shown + FILES.loadMoreBytes })}>{FILE_ERRORS.loadMore}</Button>
              : <span>{FILE_ERRORS.partialEnd}</span>}
            <Button size="sm" variant="quiet" data-testid="file-partial-editor" onClick={() => void preload().openInEditor(path, 'default')}>{C.openEditor}</Button>
          </div>
        ) : null}
      </>);
  };
  const readText = (): ReactNode => {
    if (rel === null && !outsideOk) return (
      <EmptyState variant="page" icon={FileQuestion} title={C.outside} description={C.outsideHint}
        {...(projectId ? { action: <Button size="sm" variant="secondary" onClick={() => actions.openUrlInPanel(projectId, fileHref(path), deps.chat)}><Globe />{V.openBrowser}</Button> } : {})} />
    );
    if (text.data?.of === path && text.status === 'error') return failed('unknown');
    if (read?.kind === 'failed') return failed(read.reason);
    return (
      <AsyncBoundary status={text.data?.of === path || text.status !== 'ready' ? text.status : 'loading'} error={text.error} isEmpty={read === null} onRetry={text.retry} errorTitle={FILE_ERRORS.copy.unknown}
        skeleton={<div className="p-3"><SkeletonList rows={6} rowClassName="h-control-xs" label="Loading file" /></div>} empty={failed('not-found')}>
        {read?.kind === 'binary' ? <NoPreview abs={path} why={C.noPreviewWhy(extLabel(path))} />
          : read?.kind === 'too_large' ? <NoPreview abs={path} why={C.tooLarge(Math.round(read.size / UNITS.kb))} />
          : body !== null ? words(body) : null}
      </AsyncBoundary>
    );
  };
  const stage = (): ReactNode => {
    if (stamp?.kind === 'dir') return <EmptyState variant="page" icon={FolderOpen} title={V.folder} action={<Button size="sm" variant="secondary" onClick={() => void preload().revealInFinder(path)}>{V.showFolder}</Button>} />;
    if (mode === 'changes') return scrolled(<Changes calls={edits} />);
    if (old) return words(old.text);
    // Nothing on disk at this path now. The panel keeps looking, so a file written again shows by itself.
    if (stamp === null) return gone;
    if (picture) {
      if (pic.why || isBroken) return <NoPreview abs={path} why={pic.why ?? C.cannotShow} />;
      return pic.src === null ? (pic.converted ? <p data-testid="image-converting" role="status" className="p-3 text-xs text-muted-foreground">{C.converting}</p> : <div className="min-h-0 flex-1 bg-well" />) : (
        <PictureStage key={path} path={path} src={pic.src} converted={pic.converted} zoom={look.zoom} onZoom={setZoom} pointing={look.pointing} onArea={askArea}
          onShown={(s, percent) => setShown({ of: path, size: s, percent, seconds: 0 })} onBroken={() => setBroken(`${path}|${disk.rev}`)} />
      );
    }
    if (kind === 'video' || kind === 'audio') {
      if (isBroken) return <NoPreview abs={path} why={C.cannotPlay} />;
      return stamp === undefined && disk.rev === '' ? <div className="min-h-0 flex-1 bg-well" /> : (
        <MediaStage key={path} kind={kind} src={`${fileUrl(path)}?v=${disk.rev}`} player={player} onShown={(s, seconds) => setShown({ of: path, size: s, percent: 100, seconds })} onBroken={() => setBroken(`${path}|${disk.rev}`)} />
      );
    }
    const noPage = kind === 'pdf' ? <NoPreview abs={path} why={C.noPreviewWhy(FILE_KIND_LABEL.pdf)} thumbnail /> : null;
    if (isPage && mode === 'preview') {
      if (stamp === undefined && disk.rev === '') return <div className="min-h-0 flex-1 bg-well" />;
      if (!pageWanted || !projectId) return noPage ?? readText();
      return <PageStage key={path} projectId={projectId} tabId={tabId} tab={tab} annotate={annotate} path={path} onClose={onClose} onMaximize={actions.toggleMaximizePanel} fallback={noPage ?? readText()} />;
    }
    return readText();
  };

  const media = isMedia(path) ? set.files.filter(isMedia) : [];
  const zoomed = picture ? (size && !isBroken ? { percent: shown!.percent, fitted: look.zoom === 'fit' } : null) : pageZoom !== null && pageWanted ? { percent: pageZoom, fitted: pageZoom === 100 } : null;
  return (
    <section ref={frame} aria-label={V.label(name)} data-testid="file-view" data-path={path} data-kind={kind} data-mode={mode} data-rev={disk.rev} data-steps={steps || undefined} tabIndex={-1} onScrollCapture={onScroll}
      className="flex min-h-0 min-w-0 flex-1 flex-col focus-ring-inset">
      <ViewerBar set={steps ? set : null} onStep={step} facts={facts.join(' \u00b7 ')} tip={path} {...(disk.changed && stamp?.kind === 'file' ? { note: `${V.updated} ${clockOf(stamp.mtime)}` } : {})}
        {...(zoomed ? { zoom: { ...zoomed, onStep: zoomBy, onToggle: () => zoomTo(picture && zoomed.fitted ? 100 : 'fit') } } : {})}
        {...(hasSourceTab(kind) && kind !== 'svg' && stamp !== null ? { source: { on: mode === 'source', label: mode === 'source' ? V.preview : V.source, onToggle: () => change({ mode: mode === 'source' ? 'preview' : 'source' }) } } : {})}
        versions={versionRows} {...(canPoint ? { point: { on: pointing, onToggle: togglePoint, count: annotate.comments.filter((c) => c.status === 'open').length } } : {})}
        {...(canAsk && stamp !== null ? { onAsk: ask, askOff } : {})} more={more} />
      {old ? (
        <div data-testid="old-version" className="flex shrink-0 items-center gap-2 border-b border-separator px-3 py-1 type-meta text-muted-foreground">
          <span className="min-w-0 flex-1">{V.oldVersion(old.n)}</span>
          <Button size="sm" variant="quiet" onClick={() => change({ version: null })}>{V.backToNow}</Button>
        </div>
      ) : null}
      {look.pointing && picture ? <p data-testid="point-hint" className="shrink-0 border-b border-separator px-3 py-1.5 type-meta text-muted-foreground">{V.pointPicture}</p> : null}
      {stage()}
      {media.length > 1 && onStep ? <FilmStrip files={media} current={path} rev={disk.rev} onPick={onStep} /> : null}
      {canAsk && askOff === null && deps.chat && isTextKind(kind) ? <Suspense fallback={null}><QuoteSelection key={`${path}:${mode}:${String(look.version)}`} scroller={scroller} sessionId={deps.chat} focused={false} label={V.askSelection} onQuote={(t, range) => selected(range, t)} /></Suspense> : null}
    </section>
  );
}

/** The code view is the one whose lines can run past the edge: the menu has its Wrap switch then. */
const codeShown = (kind: FileKind, mode: Mode): boolean => mode === 'source' || (kind === 'code' && mode === 'preview');

function TextBody({ kind, mode, text, path, line, nonce, wrap }: { kind: FileKind; mode: Mode; text: string; path: string; line?: number; nonce?: number; wrap: boolean }) {
  if (mode === 'source' || kind === 'code') return <div className="min-w-0"><CodeBlock code={text} lang={langFor(path)} lineNumbers targetLine={line} targetNonce={nonce} wrap={wrap} /></div>;
  switch (kind) {
    case 'markdown': return <MarkdownPage text={text} path={path} />;
    case 'json': return <JsonPreview text={text} />;
    case 'notebook': return <NotebookPreview text={text} />;
    default: return <LinesViewer text={text} />;
  }
}

function Changes({ calls }: { calls: ReturnType<typeof editsOf> }) {
  if (calls.length === 0) return <p className="text-xs text-muted-foreground">{C.noChanges}</p>;
  return (
    <div data-testid="file-changes" className="flex min-w-0 flex-col gap-3">
      {calls.map((c, i) => {
        const lines = editLines(c.name, c.input);
        return (
          <section key={c.id} className="flex min-w-0 flex-col gap-1">
            <h3 className="group-label text-muted-foreground">{calls.length > 1 ? C.editOf(i + 1, calls.length) : c.name === 'Write' ? C.newFile : DETAILS.copy.diff.title}{c.isError ? ' · failed' : ''}</h3>
            {lines ? <div className="overflow-x-auto rounded-md border border-well-border bg-well py-1 type-code text-well-foreground"><UnifiedLines lines={lines} numbers={false} /></div> : <p className="text-xs text-muted-foreground">{DETAILS.copy.diff.tooLarge}</p>}
          </section>
        );
      })}
    </div>
  );
}
