import { OUTPUTS } from '#config';
import { FileText } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Markdown } from '../chat/Markdown';
import type { OutputFile, OutputPreview } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { Button, EmptyState, Tabs, toast } from '../ui';

type GroupBy = 'chat' | 'type';

/** Files a chat wrote, for one project or every project. The copy stays when the working file is removed. */
export function OutputsPage() {
  const client = useClient();
  const actions = useActions();
  const forProject = useIdx((s) => s.outputsFor);
  const focus = useIdx((s) => s.outputsFocus);
  const opened = useIdx((s) => s.outputsOpened);
  const project = useIdx((s) => (forProject ? s.projects[forProject] : undefined));
  const [by, setBy] = useState<GroupBy>('chat');
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<{ status: 'loading' | 'ready' | 'failed'; files: OutputFile[] }>({ status: 'loading', files: [] });
  const [selected, setSelected] = useState<string | null>(focus);
  const [preview, setPreview] = useState<{ status: 'loading' | 'ready' | 'failed'; preview?: OutputPreview } | null>(null);

  useEffect(() => {
    let live = true;
    setLoad({ status: 'loading', files: [] });
    client.call('output.list', forProject ? { projectId: forProject } : {})
      .then((files) => { if (live) setLoad({ status: 'ready', files }); })
      .catch(() => { if (live) setLoad({ status: 'failed', files: [] }); });
    return () => { live = false; };
  }, [client, forProject, opened, attempt]);

  useEffect(() => {
    if (load.files.length === 0) { setSelected(null); return; }
    setSelected((cur) => {
      if (focus && load.files.some((f) => f.id === focus)) return focus;
      if (cur && load.files.some((f) => f.id === cur)) return cur;
      return load.files[0]!.id;
    });
  }, [load.files, focus]);

  useEffect(() => {
    if (!selected) { setPreview(null); return; }
    let live = true;
    setPreview({ status: 'loading' });
    client.call('output.preview', { id: selected })
      .then((p) => { if (live) setPreview({ status: 'ready', preview: p }); })
      .catch(() => { if (live) setPreview({ status: 'failed' }); });
    return () => { live = false; };
  }, [client, selected]);

  const groups = useMemo(() => groupFiles(load.files, by), [load.files, by]);
  const current = load.files.find((f) => f.id === selected) ?? null;
  const place = project ? projectLabel(project) : OUTPUTS.copy.allProjects;

  const fail = (err: unknown) => toast({ title: OUTPUTS.copy.missing, description: err instanceof Error ? err.message : String(err), tone: 'error' });

  return (
    <section aria-label={OUTPUTS.copy.title} data-testid="outputs-page" className="@container flex h-full min-h-0 w-full flex-col gap-4 px-page-gutter pt-8 pb-5">
      <header className="flex flex-wrap items-end gap-x-4 gap-y-1">
        <h1 className="page-title text-foreground">{OUTPUTS.copy.title}</h1>
        <p className="pb-1 type-meta text-muted-foreground">{place}</p>
      </header>
      <Tabs variant="segmented" idBase="outputs-group" label={OUTPUTS.copy.title} value={by} onValueChange={setBy}
        items={[{ value: 'chat', label: OUTPUTS.copy.byChat, testId: 'outputs-by-chat' }, { value: 'type', label: OUTPUTS.copy.byType, testId: 'outputs-by-type' }]} />
      {load.status === 'loading' ? <p role="status" className="type-meta text-muted-foreground">{OUTPUTS.copy.loading}</p> : null}
      {load.status === 'failed' ? (
        <EmptyState variant="page" icon={FileText} title={OUTPUTS.copy.failed}
          action={<Button size="sm" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>{OUTPUTS.copy.tryAgain}</Button>} />
      ) : null}
      {load.status === 'ready' && load.files.length === 0 ? (
        <EmptyState variant="page" icon={FileText} title={OUTPUTS.copy.empty} description={OUTPUTS.copy.hint} />
      ) : null}
      {load.status === 'ready' && load.files.length > 0 ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border bg-card @4xl:flex-row">
          <div className="min-h-0 flex-1 overflow-y-auto" data-testid="outputs-list">
            {groups.map((g) => (
              <section key={g.id}>
                <h2 className="sticky top-0 border-b border-border bg-card px-3 py-2 type-caption text-muted-foreground">{g.label}</h2>
                <ul>
                  {g.files.map((f) => (
                    <li key={f.id}>
                      <button type="button" data-testid="outputs-row" data-output-id={f.id} aria-current={f.id === selected ? 'true' : undefined}
                        onClick={() => setSelected(f.id)}
                        className={cn('flex w-full items-baseline gap-3 border-b border-border px-3 py-2 text-left', f.id === selected && 'bg-accent-surface')}>
                        <span className="min-w-0 flex-1 truncate type-ui text-foreground">{f.name}</span>
                        <span className="shrink-0 type-caption text-muted-foreground">{OUTPUTS.kindLabel[f.kind]}</span>
                      </button>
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
                <Button size="sm" data-testid="outputs-continue" onClick={() => void actions.continueFromOutput(current.id)}>{OUTPUTS.copy.continue}</Button>
                <Button size="sm" variant="secondary" data-testid="outputs-open" onClick={() => void client.call('output.open', { id: current.id }).catch(fail)}>{OUTPUTS.copy.open}</Button>
                <Button size="sm" variant="quiet" data-testid="outputs-reveal" onClick={() => void client.call('output.reveal', { id: current.id }).catch(fail)}>{OUTPUTS.copy.reveal}</Button>
              </div>
            ) : null}
          </aside>
        </div>
      ) : null}
    </section>
  );
}

function PreviewBody({ preview }: { preview: OutputPreview }) {
  if (preview.missing) return <p className="type-meta text-muted-foreground">{preview.note ?? OUTPUTS.copy.missing}</p>;
  return (
    <div className="flex flex-col gap-2">
      {preview.sourceGone ? <p className="type-caption text-muted-foreground">{OUTPUTS.copy.sourceGone}</p> : null}
      {preview.note && !preview.text && !preview.dataUrl ? <p className="type-meta text-muted-foreground">{preview.note}</p> : null}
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
