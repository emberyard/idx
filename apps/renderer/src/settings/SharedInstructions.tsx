import { SHARED_INSTRUCTIONS as S } from '@idx/protocol/config-shared-instructions';
import { TriangleAlert } from 'lucide-react';
import type { SharedCliRow, SharedPreview, SharedScopeView } from '@idx/protocol/schemas';
import { useMemo, useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Badge, Button, Dialog, toast } from '../ui';
import { Card, Row } from './parts';

const C = S.copy;

/**
 * Settings ▸ Shared instructions (ticket 736). One block for the person's own instructions (`~/.claude/CLAUDE.md`) and one for the chosen
 * project's CLAUDE.md. Each other CLI has a status line (in sync, out of date, not set up) and one button: Preview and apply. Nothing is
 * written until Apply in the preview; Undo puts the file back (and is also listed in the Files changed list).
 */
export function SharedInstructions() {
  const all = useIdx((s) => s.projects);
  const activeId = useIdx((s) => s.activeProjectId);
  const projects = useMemo(() => Object.values(all).filter((p) => !p.archived).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [all]);
  const [picked, setPicked] = useState<string | null>(null);
  const projectId = picked ?? (activeId && all[activeId] ? activeId : projects[0]?.id ?? null);
  return (
    <div className="flex flex-col gap-3" data-shared-instructions>
      <p className="text-sm text-muted-foreground">{S.intro}</p>
      <ScopeCard title={C.userTitle} scope="user" projectId={null} />
      {projects.length === 0 ? <p className="text-sm text-muted-foreground">{C.noProjects}</p> : (
        <div className="flex flex-col gap-2">
          <label className="flex flex-wrap items-center gap-2 text-sm font-medium">
            {C.projectLabel}
            <select aria-label={C.projectLabel} value={projectId ?? ''} onChange={(e) => setPicked(e.target.value)}
              className="min-w-0 max-w-full rounded-lg border border-border bg-background px-2 py-1 text-sm font-normal">
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          {projectId ? <ScopeCard key={projectId} title={C.projectTitle} scope="project" projectId={projectId} /> : <p className="text-sm text-muted-foreground">{C.pickHint}</p>}
        </div>
      )}
      <p className="text-xs text-muted-foreground">{C.listedIn} {C.later}</p>
    </div>
  );
}

const TONE = { 'in-sync': 'ok', 'out-of-date': 'neutral', 'not-set-up': 'neutral', 'not-available': 'neutral' } as const;

function ScopeCard({ title, scope, projectId }: { title: string; scope: 'user' | 'project'; projectId: string | null }) {
  const client = useClient();
  const params = { scope, ...(projectId ? { projectId } : {}) };
  const view = useAsync<SharedScopeView>(() => client.call('instructions.status', params), [client, scope, projectId]);
  const [preview, setPreview] = useState<SharedPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const v = view.data;

  const fail = (title: string, e: unknown) => toast({ title, description: errorMessage(e), tone: 'error' });
  const open = async (row: SharedCliRow) => {
    try { setPreview(await client.call('instructions.preview', { ...params, cli: row.cli })); } catch (e) { fail(C.applyFailed, e); }
  };
  const apply = async (p: SharedPreview) => {
    setBusy(true);
    try { await client.call('instructions.apply', { ...params, cli: p.cli }); toast({ title: C.applied(p.name), tone: 'success' }); } catch (e) { fail(C.applyFailed, e); }
    setBusy(false);
    view.retry();
  };
  const undo = async (row: SharedCliRow) => {
    if (!row.undoId) return;
    setBusy(true);
    try { await client.call('otherFiles.undo', { id: row.undoId }); toast({ title: C.undone(row.name), tone: 'success' }); } catch (e) { fail(C.undoFailed, e); }
    setBusy(false);
    view.retry();
  };

  return (
    <Card>
      <div className="border-b border-border px-4 py-3" data-scope={scope}>
        <h2 className="section-title">{title}</h2>
        {v ? (
          <>
            <p className="break-words text-xs text-muted-foreground" data-source>
              {C.sourceLabel}: {v.source ? C.sourceLine(v.source.path, v.source.tokens) : v.problem ? C.sourceBlocked(v.problem) : C.sourceNone(scope === 'user' ? 'in ~/.claude' : 'in this project')}
            </p>
            {v.secrets.length > 0 ? <p className="text-xs text-muted-foreground" role="alert"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{C.secretWarn(v.secrets.join(', '))}</p> : null}
          </>
        ) : <p className="text-xs text-muted-foreground">…</p>}
      </div>
      {v?.rows.map((row) => (
        <Row key={row.cli} label={row.name} description={<RowText row={row} />}>
          <div className="flex items-center gap-2" data-cli={row.cli}>
            <Badge tone={TONE[row.status]} data-status={row.status}>{S.status[row.status]}</Badge>
            {row.canApply ? (
              <Button size="sm" variant="outline" disabled={busy} aria-label={`${row.status === 'out-of-date' ? C.updateButton : C.previewButton}: ${row.name}`} onClick={() => void open(row)}>
                {row.status === 'out-of-date' ? C.updateButton : C.previewButton}
              </Button>
            ) : null}
            {row.undoId ? <Button size="sm" variant="ghost-muted" disabled={busy} aria-label={`${C.undoButton}: ${row.name}`} onClick={() => void undo(row)}>{C.undoButton}</Button> : null}
          </div>
        </Row>
      ))}
      <Dialog open={preview !== null} onOpenChange={(o) => { if (!o) setPreview(null); }} title={preview ? C.previewTitle(preview.name) : ''} description={C.previewIntro}>
        {preview ? (
          <div className="flex max-h-[70vh] flex-col gap-3 overflow-auto p-4">
            <section data-file={preview.file} className="rounded-lg border border-border">
              <header className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs">
                <span className="text-muted-foreground">{C.where}</span>
                <code className="break-all">{preview.file}</code>
                <Badge tone={preview.blocked ? 'danger' : 'neutral'}>{C.action[preview.action]}</Badge>
                {preview.tokens > 0 ? <span className="text-muted-foreground">{C.tokens(preview.tokens)}</span> : null}
              </header>
              {preview.reason ? <p className="px-3 py-2 text-xs text-muted-foreground">{preview.reason}</p> : null}
              {preview.removed.length + preview.added.length === 0 ? (preview.reason ? null : <p className="px-3 py-2 text-xs text-muted-foreground">{C.noDiff}</p>) : (
                <pre className="overflow-auto px-3 py-2 font-mono text-xs">
                  {preview.removed.map((l, i) => <div key={`r${i}`} data-diff="removed" className="text-danger-text">{`- ${l}`}</div>)}
                  {preview.added.map((l, i) => <div key={`a${i}`} data-diff="added" className="text-ok-text">{`+ ${l}`}</div>)}
                </pre>
              )}
            </section>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPreview(null)}>{C.cancel}</Button>
              <Button disabled={busy || preview.blocked || preview.action === 'unchanged'} onClick={() => { const p = preview; setPreview(null); void apply(p); }}>{C.applyButton}</Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </Card>
  );
}

/** The note and, when there is one, the reason in words. Where the CLI loads it from is always said. */
function RowText({ row }: { row: SharedCliRow }) {
  const confidence = row.confidence === 'docs' ? null : row.confidence === 'third-party' ? ' Not confirmed by the vendor.' : ' Not confirmed yet.';
  return <span>{row.note}{confidence}{row.reason && row.status !== 'in-sync' ? ` (${row.reason})` : ''}</span>;
}
