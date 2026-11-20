import { DETAILS, FILE_OPEN, UNITS } from '#config';
import { Code, Copy, FileQuestion, FolderOpen, Globe } from 'lucide-react';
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
import { useEditor } from '../lib/editor';
import { plural } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { UnifiedLines } from '../panel/DiffLines';
import { useClient } from '../store/context';
import { AsyncBoundary, Button, EmptyState, SkeletonList, Tabs, Tooltip } from '../ui';
import { CsvPreview, HtmlPreview, ImagePreview, JsonPreview, MediaPreview, NoPreview, NotebookPreview } from './FilePreviews';
import { editsOf } from './itemKinds';
import { extOf, FILE_KIND_LABEL, fileKindOf, hasSourceTab, isTextKind, langFor, type FileKind } from './fileKinds';
import { LinesViewer } from './LinesViewer';

const C = DETAILS.file.copy;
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
export function FileView({ path, root, timeline = NO_EDITS }: { path: string; root: string; timeline?: readonly TimelineItem[] }) {
  const client = useClient();
  const editor = useEditor();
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
  const text = useAsync(
    () => (rel !== null && isTextKind(kind) ? client.call('files.read', { root, path: rel })
      : rel === null && kind === 'markdown' ? preload().readMarkdown(path) : Promise.resolve(null)),
    [root, rel, kind, version, path],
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
  const actions = (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button size="sm" variant="quiet" onClick={() => editor.open(abs)}><Code />{FILE_OPEN.copy.openInEditor(editor.label)}</Button>
      <Button size="sm" variant="quiet" onClick={() => void preload().revealInFinder(abs)}><FolderOpen />{FILE_OPEN.copy.reveal}</Button>
      <Button size="sm" variant="quiet" onClick={() => void copyText(abs, 'the path')}><Copy />{FILE_OPEN.copy.copyPath}</Button>
      {opensInBrowser && links ? <Button size="sm" variant={kind === 'html' || (isTextKind(kind) && !outsideRead) ? 'primary' : 'quiet'} onClick={() => links.openInPanel(fileHref(abs))}><Globe />{C.openBrowser}</Button> : null}
    </div>
  );
  const head = (
    <div className="flex min-w-0 flex-col gap-1">
      <h2 data-testid="item-title" className="min-w-0 truncate card-title" title={abs}>{name}</h2>
      {projectRelative(root, abs) !== name ? <p className="truncate text-xs text-muted-foreground" title={abs}>{projectRelative(root, abs)}</p> : null}
      <p className="text-xs text-muted-foreground tabular-nums">{facts.join(' · ')}</p>
      {actions}
      {tabs.length > 1 ? <div className="pt-1"><Tabs label="File view" value={shownMode} onValueChange={setMode} items={tabs} /></div> : null}
    </div>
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
    content = kind === 'image' || kind === 'svg' ? <ImagePreview abs={abs} />
      : kind === 'pdf' ? <NoPreview abs={abs} why={C.noPreviewWhy(FILE_KIND_LABEL.pdf)} />
      : <MediaPreview abs={abs} kind={kind === 'audio' ? 'audio' : 'video'} />;
  } else if (rel === null && !(kind === 'markdown' && (text.status === 'loading' || text.data != null))) content = calm(C.outside, C.outsideHint);
  else if (text.status === 'error') content = calm(C.gone, C.goneHint, true);
  else {
    content = (
      <AsyncBoundary status={text.status} error={text.error} isEmpty={false} onRetry={text.retry} errorTitle={C.gone}
        skeleton={<SkeletonList rows={6} rowClassName="h-control-xs" label="Loading file" />} empty={calm(C.gone, C.goneHint, true)}>
        {text.data?.kind === 'binary' ? <NoPreview abs={abs} why={C.noPreviewWhy(extLabel(abs))} />
          : text.data?.kind === 'too_large' ? calm(C.tooLarge(Math.round(text.data.size / UNITS.kb)))
          : body !== null ? <TextBody kind={kind} mode={shownMode} text={body} path={abs} name={name} {...(at ? { line: at.line, nonce: at.nonce } : {})} />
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

function TextBody({ kind, mode, text, path, name, line, nonce }: { kind: FileKind; mode: Mode; text: string; path: string; name: string; line?: number; nonce?: number }) {
  if (mode === 'source' || kind === 'code') return <div className="min-w-0 overflow-auto"><CodeBlock code={text} lang={langFor(path)} lineNumbers targetLine={line} targetNonce={nonce} /></div>;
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
