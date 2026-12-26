import { OUTPUTS } from '#config';
import { FileText } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Markdown } from '../chat/Markdown';
import type { OutputFile, OutputPreview } from '../host/rpc';
import { useActions, useClient, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { usePageColumn } from '../shell/pageFrame';
import { Button, Card, EmptyState, PageHeader, Row, SearchField, SkeletonList, Tabs, toast } from '../ui';
import { shortDate } from '../recall/pastChat';
import { useResync, useCatchUp } from '../store/resync';

type GroupBy = 'chat' | 'type';

/** Files a chat wrote, for one project or every project. The copy stays when the working file is removed. */
export function OutputsPage() {
  const { ref: columnRef, max } = usePageColumn<HTMLElement>();
  const client = useClient();
  const actions = useActions();
  const forProject = useIdx((s) => s.outputsFor);
  const focus = useIdx((s) => s.outputsFocus);
  const opened = useIdx((s) => s.outputsOpened);
  const project = useIdx((s) => (forProject ? s.projects[forProject] : undefined));
  const projects = useIdx((s) => s.projects);
  const [query, setQuery] = useState('');
  const [by, setBy] = useState<GroupBy>('chat');
  const [attempt, setAttempt] = useState(0);
  // ticket 1962: a file written while the page is open shows, at the top, without leaving and coming back.
  const [changes, setChanges] = useState(0);
  useEffect(() => client.on('outputs.changed', () => setChanges((n) => n + 1)), [client]);
  const [load, setLoad] = useState<{ status: 'loading' | 'ready' | 'failed'; files: OutputFile[] }>({ status: 'loading', files: [] });
  const [selected, setSelected] = useState<string | null>(focus);
  const [preview, setPreview] = useState<{ status: 'loading' | 'ready' | 'failed'; preview?: OutputPreview } | null>(null);

  const words = query.trim();
  const ask = useMemo(() => ({ ...(forProject ? { projectId: forProject } : {}), ...(words ? { query: words } : {}) }), [forProject, words]);
  // ticket 1933: a new page shows a skeleton; typing keeps the list on screen until the answer is in.
  useEffect(() => { setLoad({ status: 'loading', files: [] }); }, [client, forProject, opened, attempt]);
  useEffect(() => {
    let live = true;
    client.call('output.list', ask)
      .then((files) => { if (live) setLoad({ status: 'ready', files }); })
      .catch(() => { if (live) setLoad({ status: 'failed', files: [] }); });
    return () => { live = false; };
  }, [client, ask, opened, attempt, changes]);
  useCatchUp('outputs', async () => { setLoad({ status: 'ready', files: await client.call('output.list', ask) }); });

  useEffect(() => {
    if (load.files.length === 0) { setSelected(null); return; }
    setSelected((cur) => {
      if (focus && load.files.some((f) => f.id === focus)) return focus;
      if (cur && load.files.some((f) => f.id === cur)) return cur;
      return load.files[0]!.id;
    });
  }, [load.files, focus]);

  const previewSync = useResync('output-preview');
  useEffect(() => {
    if (!selected) { setPreview(null); return; }
    let live = true;
    setPreview((p) => (p?.preview?.id === selected ? p : { status: 'loading' }));
    client.call('output.preview', { id: selected })
      .then((p) => { if (live) setPreview({ status: 'ready', preview: p }); })
      .catch(() => { if (live) setPreview({ status: 'failed' }); });
    return () => { live = false; };
  }, [client, selected, previewSync, changes]);

  const groups = useMemo(() => groupFiles(load.files, by), [load.files, by]);
  const current = load.files.find((f) => f.id === selected) ?? null;
  const chat = useIdx((s) => (current ? s.sessions[current.sessionId] : undefined));
  const madeBy = preview?.preview?.id === current?.id ? preview?.preview?.madeBy : undefined;
  const place = project ? projectLabel(project) : OUTPUTS.copy.allProjects;

  const fail = (err: unknown) => toast({ title: OUTPUTS.copy.missing, description: err instanceof Error ? err.message : String(err), tone: 'error' });

  return (
    <section ref={columnRef} aria-label={OUTPUTS.copy.title} data-testid="outputs-page" data-page-column style={{ maxWidth: max }} className="@container mx-auto flex h-full min-h-0 w-full flex-col gap-4 px-page-gutter pt-8 pb-5">
      <PageHeader testId="outputs-header" title={OUTPUTS.copy.title} description={place} />
      <SearchField value={query} onValueChange={setQuery} label={OUTPUTS.copy.search} placeholder={OUTPUTS.copy.search} />
      {/* ticket 1350: the grouping only shows when there is something to group; a list that loads is a skeleton shaped like it. */}
      {load.status === 'ready' && load.files.length > 0 ? <Tabs label={OUTPUTS.copy.title} value={by} onValueChange={setBy}
        items={[{ value: 'chat', label: OUTPUTS.copy.byChat, testId: 'outputs-by-chat' }, { value: 'type', label: OUTPUTS.copy.byType, testId: 'outputs-by-type' }]} /> : null}
      {load.status === 'loading' ? <SkeletonList rows={6} rowClassName="h-10" label={OUTPUTS.copy.loading} /> : null}
      {load.status === 'failed' ? (
        <EmptyState variant="page" icon={FileText} title={OUTPUTS.copy.failed}
          action={<Button size="sm" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>{OUTPUTS.copy.tryAgain}</Button>} />
      ) : null}
      {load.status === 'ready' && load.files.length === 0 ? (
        words ? <EmptyState variant="page" icon={FileText} title={OUTPUTS.copy.noMatch} />
          : <EmptyState variant="page" icon={FileText} title={OUTPUTS.copy.empty} description={OUTPUTS.copy.hint} />
      ) : null}
      {load.status === 'ready' && load.files.length > 0 ? (
        <Card padded={false} className="flex min-h-0 flex-1 flex-col overflow-hidden @4xl:flex-row">
          <div className="min-h-0 flex-1 overflow-y-auto" data-testid="outputs-list">
            {groups.map((g) => (
              <section key={g.id}>
                <h2 className="sticky top-0 border-b border-border bg-card px-3 py-2 group-label text-muted-foreground">{g.label}</h2>
                <ul>
                  {g.files.map((f) => (
                    <li key={f.id}>
                      <Row size="md" title={f.name} meta={[OUTPUTS.kindLabel[f.kind], !forProject && projects[f.projectId] ? projectLabel(projects[f.projectId]!) : '', shortDate(f.createdAt)].filter(Boolean).join(' · ')} selected={f.id === selected} accent onClick={() => setSelected(f.id)}
                        className="border-b border-border" controlProps={{ 'data-testid': 'outputs-row', 'data-output-id': f.id, className: 'rounded-none px-3 py-2' }} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <aside className="flex min-h-0 min-w-0 flex-col border-t border-border @4xl:w-80 @4xl:shrink-0 @4xl:border-t-0 @4xl:border-l" data-testid="outputs-preview">
            <div className="min-h-0 flex-1 overflow-auto p-3">
              {current ? <p className="mb-2 type-ui text-foreground">{current.name}</p> : null}
              {preview?.status === 'loading' ? <p className="type-meta text-muted-foreground">{OUTPUTS.copy.loading}</p> : null}
              {preview?.status === 'failed' ? <p className="type-meta text-muted-foreground">{OUTPUTS.copy.previewFailed}</p> : null}
              {preview?.status === 'ready' && preview.preview ? <PreviewBody preview={preview.preview} /> : null}
            </div>
            {current ? (
              <div className="flex flex-wrap items-center gap-2 border-t border-border p-3">
                {chat ? (
                  <Button variant="primary" size="sm" data-testid="outputs-go-to-chat" onClick={() => void (madeBy ? actions.revealMessage({ projectId: chat.projectId, sessionId: chat.id, ...madeBy }) : actions.openChat(chat.projectId, chat.id))}>{OUTPUTS.copy.goToChat}</Button>
                ) : null}
                <Button size="sm" variant={chat ? 'secondary' : 'primary'} data-testid="outputs-continue" onClick={() => void actions.continueFromOutput(current.id)}>{OUTPUTS.copy.continue}</Button>
                <Button size="sm" variant="secondary" data-testid="outputs-open" onClick={() => void client.call('output.open', { id: current.id }).catch(fail)}>{OUTPUTS.copy.open}</Button>
                <Button size="sm" variant="quiet" data-testid="outputs-reveal" onClick={() => void client.call('output.reveal', { id: current.id }).catch(fail)}>{OUTPUTS.copy.reveal}</Button>
              </div>
            ) : null}
          </aside>
        </Card>
      ) : null}
    </section>
  );
}

function PreviewBody({ preview }: { preview: OutputPreview }) {
  if (preview.missing) return <p className="type-meta text-muted-foreground">{preview.note ?? OUTPUTS.copy.missing}</p>;
  return (
    <div className="flex flex-col gap-2">
      {preview.sourceGone ? <p className="type-caption text-muted-foreground">{OUTPUTS.copy.sourceGone}</p> : null}
      {preview.note && (preview.cut || (!preview.text && !preview.dataUrl)) ? <p className="type-meta text-muted-foreground" data-testid="outputs-note">{preview.note}</p> : null}
      {preview.kind === 'markdown' && preview.text ? <Markdown text={preview.text} /> : null}
      {preview.kind === 'document' && preview.text ? <pre className="whitespace-pre-wrap type-ui text-foreground">{preview.text}</pre> : null}
      {preview.kind === 'html' && preview.text ? <iframe title={preview.name} sandbox="" srcDoc={preview.text} className="min-h-48 w-full bg-card" /> : null}
      {(preview.kind === 'image' || preview.kind === 'pdf') && preview.dataUrl ? (
        preview.kind === 'image'
          ? <img alt={preview.name} src={preview.dataUrl} className="max-h-full max-w-full" />
          : <iframe title={preview.name} src={preview.dataUrl} className="min-h-48 w-full" />
      ) : null}
    </div>
  );
}

function groupFiles(files: readonly OutputFile[], by: GroupBy): { id: string; label: string; files: OutputFile[] }[] {
  const map = new Map<string, { id: string; label: string; files: OutputFile[] }>();
  for (const f of files) {
    const id = by === 'chat' ? f.sessionId : f.kind;
    const label = by === 'chat' ? (f.chatTitle || OUTPUTS.copy.chatGone) : OUTPUTS.kindLabel[f.kind];
    const g = map.get(id) ?? { id, label, files: [] };
    g.files.push(f);
    map.set(id, g);
  }
  return [...map.values()];
}
