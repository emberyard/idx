import { APP_MEMORY } from '#config';
import { BookOpen, CircleAlert, FileText, SearchX } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import type { AppMemoryFileRow, AppMemoryImportRow, AppMemoryItem, Message } from '../host/rpc';
import { errorMessage, useAsync } from '../lib/useAsync';
import { usePageColumn } from '../shell/pageFrame';
import { useActions, useClient, useIdx } from '../store/context';
import { Button, Check, Dialog, DialogFooter, EmptyState, Input, Notice, Row, Segmented, Switch } from '../ui';
import { Textarea } from '../ui/Textarea';

/** Notes the app keeps, at two levels, plus the files and chats of the project in front. */
export function MemoryPage() {
  const actions = useActions();
  const client = useClient();
  const scope = useIdx((s) => s.memoryScope);
  const projectId = useIdx((s) => s.activeProjectId);
  const tick = useIdx((s) => s.memoryTick);
  const sessions = useIdx((s) => s.sessions);
  const messages = useIdx((s) => s.messages);
  const [query, setQuery] = useState('');
  const { ref, max } = usePageColumn<HTMLDivElement>();
  const page = useAsync(async () => {
    if (scope === 'project' && !projectId) return { items: [], instructions: [], imports: [], error: APP_MEMORY.copy.noProject };
    return client.call('memory.page', {
      scope,
      ...(projectId ? { projectId } : {}),
      ...(query.trim() ? { query: query.trim() } : {}),
    });
  }, [scope, projectId, query, tick]);

  const data = page.data;
  const notes = (data?.items ?? []).filter((i) => i.kind === 'note');
  const decisions = (data?.items ?? []).filter((i) => i.kind === 'decision');
  const chats = Object.values(sessions).filter((s) => scope === 'project' && projectId && s.projectId === projectId && !s.archived)
    .sort((a, b) => b.lastEventAt - a.lastEventAt);
  const said = chats.map((c) => ({ id: c.id, title: c.title, line: lastSaid(messages[c.id], c.preview) })).filter((c) => c.line);
  const blocked = data?.error ?? (page.status === 'error' ? page.error : null);

  return (
    <div data-testid="memory-page" className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="sticky top-0 layer-sticky border-b border-border bg-background py-2">
          <div data-page-column style={{ maxWidth: max }} className="mx-auto flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 px-page-gutter">
            <h1 className="page-title">{APP_MEMORY.copy.pageTitle}</h1>
            <Segmented label={APP_MEMORY.copy.pageTitle} size="sm" value={scope === 'project' ? 'project' : 'you'} onValueChange={(v) => actions.openMemory(v)} options={[
              { value: 'you', label: APP_MEMORY.scope.you },
              { value: 'project', label: APP_MEMORY.scope.project },
            ]} />
            <Input size="sm" data-testid="memory-search" aria-label={APP_MEMORY.copy.search} placeholder={APP_MEMORY.copy.search} value={query} onChange={(e) => setQuery(e.target.value)} className="max-w-xs" />
            <span className="flex-1" />
            <Button size="sm" data-testid="memory-add" onClick={() => actions.openRemember({
              text: '', sessionId: '', messageId: null, projectId, agent: null, title: null, scope: scope === 'project' && projectId ? 'project' : 'you',
            })}>{APP_MEMORY.copy.addNote}</Button>
          </div>
        </div>
        <div ref={ref} data-page-column style={{ maxWidth: max }} className="mx-auto flex w-full flex-col gap-6 px-page-gutter pt-6 pb-12">
          <p className="type-meta text-muted-foreground">{scope === 'project' ? APP_MEMORY.copy.projectHelp : APP_MEMORY.copy.youHelp} {APP_MEMORY.copy.pageIntro}</p>
          {blocked ? (
            blocked === APP_MEMORY.copy.noProject
              ? <EmptyState icon={BookOpen} title={APP_MEMORY.copy.noProject} />
              : <Notice variant="error" title={APP_MEMORY.copy.loadFailed} action={<Button size="sm" variant="secondary" onClick={page.retry}>{APP_MEMORY.copy.tryAgain}</Button>}>{blocked}</Notice>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border">
              <Section title={APP_MEMORY.copy.pageTitle} help={null}>
                {notes.length === 0 ? <div className="px-4 py-1"><EmptyState compact icon={query.trim() ? SearchX : BookOpen} title={query.trim() ? APP_MEMORY.copy.emptySearch : APP_MEMORY.copy.emptyTitle} description={query.trim() ? null : APP_MEMORY.copy.emptyHint} /></div> : notes.map((item) => <NoteRow key={item.id} item={item} />)}
              </Section>
              {decisions.length > 0 || scope === 'project' ? (
                <Section title={APP_MEMORY.copy.decisions} help={null}>
                  {decisions.length === 0 ? <p className="px-4 py-3 type-meta text-muted-foreground">{APP_MEMORY.copy.decisionsEmpty}</p> : decisions.map((item) => <NoteRow key={item.id} item={item} />)}
                </Section>
              ) : null}
              {(data?.instructions.length ?? 0) > 0 ? (
                <Section title={APP_MEMORY.copy.instructions} help={APP_MEMORY.copy.instructionsHelp}>
                  {data!.instructions.map((row) => <FileRow key={`${row.scope}:${row.path}`} row={row} />)}
                </Section>
              ) : null}
              {scope === 'project' && projectId ? (
                <Section title={APP_MEMORY.copy.pastChats} help={null}>
                  {chats.length === 0 ? <p className="px-4 py-3 type-meta text-muted-foreground">{APP_MEMORY.copy.pastEmpty}</p> : chats.map((c) => (
                    <Row key={c.id} size="lg" title={c.title} {...(c.preview ? { description: c.preview } : {})} onClick={() => void actions.openChat(projectId, c.id)}
                      className="border-b border-border last:border-b-0" controlProps={{ className: 'rounded-none px-4 py-2' }} />
                  ))}
                </Section>
              ) : null}
              {scope === 'project' && projectId ? (
                <Section title={APP_MEMORY.copy.outputs} help={null}>
                  {said.length === 0 ? <p className="px-4 py-3 type-meta text-muted-foreground">{APP_MEMORY.copy.outputsEmpty}</p> : said.map((c) => (
                    <Row key={c.id} size="lg" title={c.title} {...(c.line ? { description: c.line } : {})} onClick={() => void actions.openChat(projectId, c.id)}
                      className="border-b border-border last:border-b-0" controlProps={{ className: 'rounded-none px-4 py-2' }} />
                  ))}
                </Section>
              ) : null}
              <Section title={APP_MEMORY.copy.imports} help={APP_MEMORY.copy.importsHelp}>
                {(data?.imports.length ?? 0) === 0 ? <div className="px-4 py-1"><EmptyState compact icon={FileText} title={APP_MEMORY.copy.importsEmpty} /></div> : data!.imports.map((row) => <ImportRow key={row.id} row={row} scope={scope === 'project' ? 'project' : 'you'} projectId={projectId} />)}
              </Section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Section({ title, help, children }: { title: string; help: string | null; children: ReactNode }) {
  return (
    <section className="border-b border-border last:border-b-0">
      <header className="px-4 pt-3 pb-1">
        <h2 className="header-title">{title}</h2>
        {help ? <p className="type-caption text-muted-foreground">{help}</p> : null}
      </header>
      {children}
    </section>
  );
}

function when(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function agentsLabel(agents: AppMemoryItem['agents']): string {
  if (agents === 'all') return APP_MEMORY.copy.everyAgent;
  if (agents.length === 0) return APP_MEMORY.copy.noAgents;
  return APP_MEMORY.copy.someAgents(agents.map((id) => APP_MEMORY.agentName[id] ?? id).join(', '));
}

function lastSaid(list: Message[] | undefined, preview: string | undefined): string | null {
  if (list) {
    for (let i = list.length - 1; i >= 0; i--) {
      const message = list[i];
      if (!message || message.role !== 'assistant') continue;
      const text = message.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
      const line = text.split('\n').map((s) => s.trim()).filter(Boolean).at(-1);
      if (line) return line;
    }
  }
  const cut = preview?.trim();
  return cut ? cut : null;
}

function NoteRow({ item }: { item: AppMemoryItem }) {
  const client = useClient();
  const actions = useActions();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.text);
  const [ask, setAsk] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const source = item.sourceTitle || item.sourceAgent || APP_MEMORY.copy.noSource;
  const run = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
      actions.touchMemory();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  return (
    <div data-testid={`memory-item-${item.id}`} className="flex flex-col gap-1 border-b border-border px-4 py-3 last:border-b-0">
      {editing ? (
        <Textarea aria-label={APP_MEMORY.copy.edit} data-testid={`memory-edit-${item.id}`} rows={3} maxLength={APP_MEMORY.textMax} value={draft} onChange={(e) => setDraft(e.target.value)} />
      ) : <p className="type-ui text-foreground">{item.text}</p>}
      <p className="type-caption text-muted-foreground">{APP_MEMORY.copy.source} {source} · {when(item.updatedAt)} · {agentsLabel(item.agents)}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Switch data-testid={`memory-enabled-${item.id}`} checked={item.enabled} aria-label={item.enabled ? APP_MEMORY.copy.on : APP_MEMORY.copy.off} onChange={(e) => void run(() => client.call('memory.setEnabled', { id: item.id, enabled: e.target.checked }))} />
        {editing ? (
          <Button size="sm" variant="secondary" onClick={() => void run(async () => { await client.call('memory.update', { id: item.id, text: draft }); setEditing(false); })}>{APP_MEMORY.copy.done}</Button>
        ) : (
          <Button size="sm" variant="quiet" onClick={() => { setDraft(item.text); setEditing(true); }}>{APP_MEMORY.copy.edit}</Button>
        )}
        <Button size="sm" variant="quiet" data-testid={`memory-agents-${item.id}`} onClick={() => setAgentsOpen(true)}>{APP_MEMORY.copy.agents}</Button>
        {ask ? (
          <>
            <span className="type-caption text-muted-foreground">{APP_MEMORY.copy.deleteAsk}</span>
            <Button size="sm" variant="danger" data-testid={`memory-delete-${item.id}`} onClick={() => void run(() => client.call('memory.remove', { id: item.id }))}>{APP_MEMORY.copy.delete}</Button>
            <Button size="sm" variant="ghost" onClick={() => setAsk(false)}>{APP_MEMORY.copy.cancel}</Button>
          </>
        ) : <Button size="sm" variant="quiet" onClick={() => setAsk(true)}>{APP_MEMORY.copy.delete}</Button>}
      </div>
      {error ? <p className="flex items-center gap-1 type-meta text-danger-text" role="alert"><CircleAlert aria-hidden className="size-icon-sm shrink-0" />{error}</p> : null}
      <AgentsDialog item={item} open={agentsOpen} onOpenChange={setAgentsOpen} onSave={(agents) => run(() => client.call('memory.update', { id: item.id, agents }))} />
    </div>
  );
}

function AgentsDialog({ item, open, onOpenChange, onSave }: { item: AppMemoryItem; open: boolean; onOpenChange: (open: boolean) => void; onSave: (agents: AppMemoryItem['agents']) => void }) {
  const [every, setEvery] = useState(item.agents === 'all');
  const [picked, setPicked] = useState<string[]>(item.agents === 'all' ? [...APP_MEMORY.agents] : [...item.agents]);
  useEffect(() => {
    if (!open) return;
    setEvery(item.agents === 'all');
    setPicked(item.agents === 'all' ? [...APP_MEMORY.agents] : [...item.agents]);
  }, [open, item]);
  const toggle = (id: string, on: boolean) => {
    if (every) {
      setEvery(false);
      setPicked(APP_MEMORY.agents.filter((a) => a !== id));
      return;
    }
    setPicked((prev) => (on ? [...prev, id] : prev.filter((a) => a !== id)));
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={APP_MEMORY.copy.agents} description={APP_MEMORY.copy.agentsHelp} size="md" variant="form">
      {open ? (
        <form className="flex flex-col gap-2 p-4" onSubmit={(e) => { e.preventDefault(); onSave(every ? 'all' : picked.filter((id): id is (typeof APP_MEMORY.agents)[number] => (APP_MEMORY.agents as readonly string[]).includes(id))); onOpenChange(false); }}>
          <label className="flex items-center gap-2 type-ui text-foreground">
            <Check checked={every} onChange={(e) => { const on = e.target.checked; setEvery(on); setPicked(on ? [...APP_MEMORY.agents] : []); }} />
            {APP_MEMORY.copy.everyAgent}
          </label>
          {APP_MEMORY.agents.map((id) => (
            <label key={id} className="flex items-center gap-2 type-ui text-foreground">
              <Check checked={every || picked.includes(id)} onChange={(e) => toggle(id, e.target.checked)} />
              {APP_MEMORY.agentName[id]}
            </label>
          ))}
          <DialogFooter className="p-0 pt-2">
            <Button variant="ghost" type="button" onClick={() => onOpenChange(false)}>{APP_MEMORY.copy.cancel}</Button>
            <Button type="submit">{APP_MEMORY.copy.save}</Button>
          </DialogFooter>
        </form>
      ) : null}
    </Dialog>
  );
}

function FileRow({ row }: { row: AppMemoryFileRow }) {
  return (
    <div className="border-b border-border px-4 py-2 last:border-b-0">
      <p className="type-ui text-foreground">{row.path}</p>
      {row.reason ? <p className="type-caption text-muted-foreground">{row.reason}</p> : null}
    </div>
  );
}

function ImportRow({ row, scope, projectId }: { row: AppMemoryImportRow; scope: 'you' | 'project'; projectId: string | null }) {
  const client = useClient();
  const actions = useActions();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  return (
    <div className="flex flex-col gap-1 border-b border-border px-4 py-2 last:border-b-0">
      <p className="type-ui text-foreground">{row.title}</p>
      <p className="type-caption text-muted-foreground">{row.path}</p>
      {row.excerpt ? <p className="line-clamp-2 type-caption text-muted-foreground">{row.excerpt}</p> : null}
      <div>
        <Button size="sm" variant="secondary" data-testid={`memory-import-${row.id}`} onClick={() => {
          setError(null);
          void client.call('memory.importCopy', { id: row.id, scope, ...(scope === 'project' && projectId ? { projectId } : {}) })
            .then(() => { setDone(true); actions.touchMemory(); }, (e: unknown) => setError(errorMessage(e)));
        }}>{done ? APP_MEMORY.copy.copied : APP_MEMORY.copy.copyIn}</Button>
      </div>
      {error ? <p className="flex items-center gap-1 type-meta text-danger-text" role="alert"><CircleAlert aria-hidden className="size-icon-sm shrink-0" />{error}</p> : null}
    </div>
  );
}
