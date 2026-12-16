import { DETAILS, editorLabel, FILE_ERRORS, FILE_OPEN, FILES, UNITS, type FileErrorKind } from '#config';
import { AppWindow, ChevronDown, Code, Copy, FileQuestion, FolderOpen, Globe, WrapText } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CodeBlock } from '../chat/CodeBlock';
import { useChatLinks } from '../chat/ChatLinks';
import { locate, useFileLine } from '../files/openFile';
import { MarkdownPage } from './MarkdownPage';
import { fileHref, insideProject } from '../chat/links';
import { projectRelative } from '../chat/paths';
import type { TimelineItem } from '../chat/timeline';
import { editLines } from '../chat/ToolStep';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { basename, fileUrl } from '../lib/fileUrl';
import { useEditor, useInstalledEditors } from '../lib/editor';
import { fileErrorKindOf } from '../lib/fileError';
import { formatBytes, plural } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { UnifiedLines } from '../panel/DiffLines';
import type { FileContent } from '../host/rpc';
import { useClient } from '../store/context';
import { AsyncBoundary, Button, DropdownMenu, EmptyState, IconButton, type MenuEntry, MiddleText, SkeletonList, Tabs, Tooltip } from '../ui';
import { CsvPreview, HtmlPreview, ImagePreview, JsonPreview, MediaPreview, NoPreview, NotebookPreview } from './FilePreviews';
import { editsOf } from './itemKinds';
import { extOf, FILE_KIND_LABEL, fileKindOf, hasSourceTab, isTextKind, langFor, type FileKind } from './fileKinds';
import { LinesViewer } from './LinesViewer';
import { middleCut } from './openedTabs';

const C = DETAILS.file.copy;
/** ticket 1247 r2: long lines wrap by default in a code preview, remembered for every file (a per-viewer convenience). */
const WRAP_KEY = 'idx:files:wrap';
const readWrap = (): boolean => { try { return localStorage.getItem(WRAP_KEY) !== '0'; } catch { return true; } };
const writeWrap = (on: boolean): void => { try { localStorage.setItem(WRAP_KEY, on ? '1' : '0'); } catch { /* private window: not remembered */ } };
/** A file type in words for the no-preview card: its extension in capitals (`ZIP`), or "These" when it has none. */
const extLabel = (abs: string): string => { const e = extOf(abs); return e ? e.toUpperCase() : 'These'; };
const NO_EDITS: readonly TimelineItem[] = [];
type Mode = 'preview' | 'source' | 'changes';

/**
 * tickets 263-266: one file Claude wrote, edited or sent, at full size. Preview renders it by kind (Markdown, image, SVG, PDF, a sandboxed
 * HTML frame, a CSV table, a JSON tree, a read-only notebook, text or code); Source is the code view of the same text; Changes lists the
 * edits Claude made to it in this chat. Read only, always: nothing here edits a file. Preview shows the file as it is now.
 * ticket 526: THE file viewer. Details shows it for a chat's file (with that chat's edits); the Files panel and a popped-out file window show
 * the same component with no timeline (so no Changes tab). `path` is absolute.
 */
export function FileView({ path, root, timeline = NO_EDITS, showPath = true, title }: { path: string; root: string; timeline?: readonly TimelineItem[]; /** ticket 1247 r2: the Files tab shows the path as its breadcrumb, so the view does not repeat it. */ showPath?: boolean; /** ticket 1338: the name its Opened tab uses ("Picture 2"); the file's own name otherwise. */ title?: string }) {
  const client = useClient();
  useEditor(); // loads the installed editors, so Open in… names them
  const installed = useInstalledEditors((s) => s.list);
  const [wrap, setWrapState] = useState(readWrap);
  const setWrap = (on: boolean): void => { setWrapState(on); writeWrap(on); };
  const links = useChatLinks();
  const kind = fileKindOf(path);
  const name = basename(path);
  const rel = insideProject(root, path);
  const edits = useMemo(() => editsOf(timeline, path), [timeline, path]);
  const [mode, setMode] = useState<Mode>('preview');
  // ticket 365: opened at a line (`a.ts:12`): the code view, scrolled to that line and marked.
  const at = useFileLine((st) => (st.at?.abs === path ? st.at : null));
  useEffect(() => { if (at) setMode('source'); }, [at?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Now": read again whenever an edit of this file lands (its count or result changes).
  const version = edits.map((e) => (e.output === null ? 'r' : e.isError ? 'e' : 'o')).join('');
  // ticket 917: a markdown note outside every project is read by the desktop (markdown only) so it opens as a page, not as raw text in the Browser tab.
  // ticket 1781: a long file opens in part; Load more asks the host for more of it (the answer replaces the text, the view stays put).
  const [limit, setLimit] = useState<number | undefined>(undefined);
  useEffect(() => setLimit(undefined), [path, root]);
  type Read = FileContent | { kind: 'failed'; reason: FileErrorKind } | null;
  const text = useAsync<Read>(
    () => (rel !== null && isTextKind(kind)
      ? client.call('files.read', { root, path: rel, ...(limit !== undefined ? { maxBytes: limit } : {}) })
        // ticket 1780: the host says why a read failed; that reason picks the sentence (anything else is a failed call, shown with Retry).
        .catch((e: unknown): Read => { const reason = fileErrorKindOf(e); if (reason === null) throw e; return { kind: 'failed', reason }; })
      : rel === null && kind === 'markdown' ? preload().readMarkdown(path) : Promise.resolve(null)),
    [root, rel, kind, version, path, limit],
  );
  const tabs: { value: Mode; label: string }[] = [
    { value: 'preview', label: C.preview },
    ...(hasSourceTab(kind) ? [{ value: 'source' as const, label: kind === 'markdown' ? C.raw : C.source }] : []),
    ...(edits.length > 0 ? [{ value: 'changes' as const, label: C.changes }] : []),
  ];
  const shownMode: Mode = tabs.some((t) => t.value === mode) ? mode : 'preview';
  const body = text.data?.kind === 'text' ? text.data.text : null;
  const facts = [text.data?.kind === 'binary' ? C.fileKind : FILE_KIND_LABEL[kind], body !== null ? plural(body === '' ? 0 : body.replace(/\n$/, '').split('\n').length, 'line') : null, edits.length > 0 && edits.some((e) => e.name === 'Write') ? C.newFile : null].filter((x): x is string => x !== null);
  const abs = path;
  // ticket 510: an HTML page or a file outside the project belongs in the Browser panel; here it is a fallback view, so that button leads.
  const opensInBrowser = kind === 'html' || rel === null;
  const outsideRead = rel === null && kind === 'markdown' && text.data != null;
  // ticket 1247 r2: ONE "Open in…" menu (the default app, each editor found on this Mac, Finder, Copy path), never a row of text buttons.
  const openIn: MenuEntry[] = [
    { kind: 'item', id: 'default', label: C.defaultApp, icon: AppWindow, onSelect: () => void preload().openInEditor(abs, 'default') },
    ...(installed ?? []).map((id): MenuEntry => ({ kind: 'item', id: `editor-${id}`, label: editorLabel(id), icon: Code, onSelect: () => void preload().openInEditor(abs, id) })),
    ...(opensInBrowser && links ? [{ kind: 'item' as const, id: 'browser', label: C.openBrowser, icon: Globe, onSelect: () => links.openInPanel(fileHref(abs)) }] : []),
    { kind: 'separator', id: 'sep' },
    { kind: 'item', id: 'reveal', label: FILE_OPEN.copy.reveal, icon: FolderOpen, onSelect: () => void preload().revealInFinder(abs) },
    { kind: 'item', id: 'copy', label: FILE_OPEN.copy.copyPath, icon: Copy, onSelect: () => void copyText(abs, 'the path') },
  ];
  // The code view is the one whose lines can run past the edge: it gets the same Wrap switch as Changes.
  const codeShown = body !== null && shownMode !== 'changes' && (shownMode === 'source' || kind === 'code');
  // ticket 1338: the name once (a code-named picture says "Picture N" here as on its tab), then ONE line: the path in secondary ink, cut in the
  // middle (its folder shortens, its file name stays), a copy control and the facts. "Open in…" sits at the right of the name.
  const shownPath = projectRelative(root, abs);
  const slash = shownPath.lastIndexOf('/');
  const head = (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 items-center gap-2">
        {/* ticket 1345: a file name is cut in the middle so its end (the extension) stays. */}
        <h2 data-testid="item-title" className="min-w-0 flex-1 card-title"><MiddleText text={title ?? name} /></h2>
        <div data-testid="file-toolbar" className="flex shrink-0 items-center gap-1.5">
          {codeShown ? (
            <Tooltip label={C.wrap}>
              <IconButton label={C.wrap} size="sm" variant="quiet" aria-pressed={wrap} data-testid="file-wrap" onClick={() => setWrap(!wrap)}><WrapText /></IconButton>
            </Tooltip>
          ) : null}
          <DropdownMenu label={C.openIn} align="end" entries={openIn}
            trigger={(p) => <Button {...p} size="sm" variant="secondary" data-testid="file-open-in">{C.openIn}<ChevronDown aria-hidden /></Button>} />
        </div>
      </div>
      <div data-testid="file-path-line" className="flex min-w-0 items-center gap-1 type-meta text-muted-foreground">
        {showPath ? (
          <>
            <Tooltip label={abs} className="min-w-0">
              <span data-testid="file-path" className="flex min-w-0 tabular-nums">
                {slash > 0 ? <span className="min-w-0 truncate">{shownPath.slice(0, slash + 1)}</span> : null}
                <span className="shrink-0">{middleCut(shownPath.slice(slash + 1), DETAILS.pathNameMaxChars)}</span>
              </span>
            </Tooltip>
            <Tooltip label={DETAILS.copy.copyPath}>
              <IconButton label={DETAILS.copy.copyPath} size="xs" variant="quiet" data-testid="file-copy-path" onClick={() => void copyText(abs, 'the path')}><Copy /></IconButton>
            </Tooltip>
          </>
        ) : null}
        <span className="shrink-0 text-subtle-foreground tabular-nums">{showPath ? `\u00b7 ${facts.join(' \u00b7 ')}` : facts.join(' \u00b7 ')}</span>
      </div>
      {tabs.length > 1 ? <Tabs label="File view" value={shownMode} onValueChange={setMode} items={tabs} className="self-start" /> : null}
    </div>
  );
  const failed = (reason: FileErrorKind) => (
    <EmptyState compact icon={FileQuestion} title={FILE_ERRORS.copy[reason]}
      action={(
        <div data-testid="file-failed" data-reason={reason} className="flex flex-wrap items-center justify-center gap-1.5">
          <Button size="sm" variant="secondary" data-testid="file-retry" onClick={text.retry}>{FILE_ERRORS.retry}</Button>
          {reason === 'not-found'
            ? <Tooltip label={FILE_OPEN.copy.locateTitle}><Button size="sm" variant="quiet" data-testid="file-reveal-nearest" onClick={() => locate({ abs })}><FolderOpen />{FILE_ERRORS.revealNearest}</Button></Tooltip>
            : <Button size="sm" variant="quiet" onClick={() => void copyText(abs, 'the path')}><Copy />{FILE_OPEN.copy.copyPath}</Button>}
        </div>) } />
  );
  const calm = (title: string, description?: string, withLocate = false) => (
    <EmptyState compact icon={FileQuestion} title={title} {...(description ? { description } : {})}
      {...(withLocate ? { action: (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          <Tooltip label={FILE_OPEN.copy.locateTitle}><Button size="sm" variant="secondary" onClick={() => locate({ abs })}><FolderOpen />{FILE_OPEN.copy.locate}</Button></Tooltip>
          <Button size="sm" variant="quiet" onClick={() => void copyText(abs, 'the path')}><Copy />{FILE_OPEN.copy.copyPath}</Button>
        </div>) } : {})} />
  );
  let content: React.ReactNode;
  if (shownMode === 'changes') content = <Changes calls={edits} />;
  else if (!isTextKind(kind)) {
    // ticket 1247: the app's window has no PDF viewer (plugins are off), so a PDF gets the open-elsewhere card instead of a blank frame.
    content = kind === 'image' || kind === 'svg' ? <ImagePreview abs={abs} root={root} rel={rel} />
      : kind === 'pdf' ? <NoPreview abs={abs} why={C.noPreviewWhy(FILE_KIND_LABEL.pdf)} thumbnail />
      : <MediaPreview abs={abs} kind={kind === 'audio' ? 'audio' : 'video'} />;
  } else if (rel === null && !(kind === 'markdown' && (text.status === 'loading' || text.data != null))) {
    // ticket 510, 1247 r2: a file outside the project leads with its one way to be read: the Browser tab.
    content = links
      ? <EmptyState compact icon={FileQuestion} title={C.outside} description={C.outsideHint} action={<Button size="sm" variant="secondary" onClick={() => links.openInPanel(fileHref(abs))}><Globe />{C.openBrowser}</Button>} />
      : calm(C.outside, C.outsideHint);
  }
  else if (text.status === 'error') content = failed('unknown');
  else if (text.data?.kind === 'failed') content = failed(text.data.reason);
  else {
    content = (
      <AsyncBoundary status={text.status} error={text.error} isEmpty={false} onRetry={text.retry} errorTitle={FILE_ERRORS.copy.unknown}
        skeleton={<SkeletonList rows={6} rowClassName="h-control-xs" label="Loading file" />} empty={failed('not-found')}>
        {text.data?.kind === 'binary' ? <NoPreview abs={abs} why={C.noPreviewWhy(extLabel(abs))} />
          : text.data?.kind === 'too_large' ? <NoPreview abs={abs} why={C.tooLarge(Math.round(text.data.size / UNITS.kb))} />
          : body !== null ? (
            <>
              <TextBody kind={kind} mode={shownMode} text={body} path={abs} name={name} wrap={wrap} {...(at ? { line: at.line, nonce: at.nonce } : {})} />
              {text.data?.kind === 'text' && text.data.partial ? (
                <div data-testid="file-partial" className="flex flex-wrap items-center gap-2 type-meta text-muted-foreground">
                  <span>{FILE_ERRORS.partial(formatBytes(text.data.partial.shown), formatBytes(text.data.partial.total))}</span>
                  {text.data.partial.shown < Math.min(text.data.partial.total, FILES.partialMaxBytes)
                    ? <Button size="sm" variant="secondary" data-testid="file-load-more" disabled={text.status === 'loading'} onClick={() => setLimit(text.data?.kind === 'text' && text.data.partial ? text.data.partial.shown + FILES.loadMoreBytes : undefined)}>{FILE_ERRORS.loadMore}</Button>
                    : <span>{FILE_ERRORS.partialEnd}</span>}
                  <Button size="sm" variant="quiet" data-testid="file-partial-editor" onClick={() => void preload().openInEditor(abs, 'default')}>{C.openEditor}</Button>
                </div>
              ) : null}
            </>)
          : null}
      </AsyncBoundary>
    );
  }
  return (
    <div data-testid="file-view" data-kind={kind} data-mode={shownMode} className="flex min-h-full min-w-0 flex-col gap-3 p-3">
      {head}
      {content}
    </div>
  );
}

function TextBody({ kind, mode, text, path, name, line, nonce, wrap }: { kind: FileKind; mode: Mode; text: string; path: string; name: string; line?: number; nonce?: number; wrap: boolean }) {
  if (mode === 'source' || kind === 'code') return <div className="min-w-0"><CodeBlock code={text} lang={langFor(path)} lineNumbers targetLine={line} targetNonce={nonce} wrap={wrap} /></div>;
  switch (kind) {
    case 'markdown': return <MarkdownPage text={text} path={path} />;
    case 'html': return <HtmlPreview text={text} dirUrl={fileUrl(path.slice(0, path.lastIndexOf('/')) || '/')} />;
    case 'csv': return <CsvPreview text={text} name={name} />;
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
