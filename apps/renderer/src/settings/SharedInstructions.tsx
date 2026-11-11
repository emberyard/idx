import { SHARED_INSTRUCTIONS as S } from '@idx/protocol/config-shared-instructions';
import { ChevronDown, EllipsisVertical, TriangleAlert } from 'lucide-react';
import type { SharedCliRow, SharedPreview, SharedScopeView } from '@idx/protocol/schemas';
import { useMemo, useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Badge, Button, Dialog, DropdownMenu, IconButton, toast } from '../ui';
import { Section } from './row';

const C = S.copy;
const COLUMN = { user: 'For every project', project: C.projectTitle } as const;

/**
 * Settings ▸ Rules & memory ▸ Shared instructions (ticket 736, one table: 1165). Rows are the other CLIs (the ones with nothing to offer in either column
 * are hidden); the columns are "For every project" (your own `~/.claude/CLAUDE.md`) and "This project" (the project picked above the table). A cell says
 * where that CLI stands (in sync, out of date, not set up) and has one button: Preview and apply. Nothing is written until Apply in the preview; the cell ⋯ holds Undo.
 */
export function SharedInstructions() {
  const all = useIdx((s) => s.projects);
  const activeId = useIdx((s) => s.activeProjectId);
  const projects = useMemo(() => Object.values(all).filter((p) => !p.archived).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [all]);
  const [picked, setPicked] = useState<string | null>(null);
  const projectId = picked ?? (activeId && all[activeId] ? activeId : projects[0]?.id ?? null);
  const name = projects.find((p) => p.id === projectId)?.name ?? '';
  const picker = projects.length === 0 ? null : (
    <DropdownMenu label={C.projectLabel} align="end"
      entries={projects.map((p) => ({ kind: 'item' as const, id: p.id, label: p.name, checked: p.id === projectId, onSelect: () => setPicked(p.id) }))}
      trigger={(p) => <Button {...p} variant="outline" size="xs" aria-label={`${C.projectLabel}: ${name}`}><span className="max-w-48 truncate">{name}</span><ChevronDown /></Button>} />
  );
  return (
    <Section name={S.section} title={S.section} bare
      more={<span className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 flex-1">{S.intro}</span>{picker ? <span className="flex items-center gap-2"><span>{C.projectLabel}</span>{picker}</span> : null}</span>}>
      <div data-shared-instructions className="rounded-lg border border-border bg-card">
        <SharedTable key={projectId ?? 'none'} projectId={projectId} />
      </div>
      {projects.length === 0 ? <p className="type-meta text-muted-foreground">{C.noProjects}</p> : null}
      <p className="type-meta text-muted-foreground">{C.listedIn} {C.later}</p>
    </Section>
  );
}

const TONE = { 'in-sync': 'ok', 'out-of-date': 'neutral', 'not-set-up': 'neutral', 'not-available': 'neutral' } as const;

/** One scope's status, preview and writes. Used once for "For every project" and once for "This project". */
function useScope(scope: 'user' | 'project', projectId: string | null, enabled: boolean) {
  const client = useClient();
  const params = { scope, ...(projectId ? { projectId } : {}) };
  const view = useAsync<SharedScopeView | null>(() => (enabled ? client.call('instructions.status', params) : Promise.resolve(null)), [client, scope, projectId, enabled]);
  const [preview, setPreview] = useState<SharedPreview | null>(null);
  const [busy, setBusy] = useState(false);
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
  return { scope, view: view.data ?? null, preview, setPreview, busy, open, apply, undo };
}
type Scope = ReturnType<typeof useScope>;

function SharedTable({ projectId }: { projectId: string | null }) {
  const user = useScope('user', null, true);
  const project = useScope('project', projectId, projectId !== null);
  const scopes = [user, ...(projectId ? [project] : [])];
  // A CLI row stays while at least one column has something to say about it.
  const clis = (user.view?.rows ?? project.view?.rows ?? []).filter((r) => scopes.some((sc) => { const x = sc.view?.rows.find((y) => y.cli === r.cli); return x ? x.status !== 'not-available' : false; }));
  return (
    <>
      <table className="w-full table-fixed border-collapse text-left">
        <colgroup><col className="w-28" />{scopes.map((sc) => <col key={sc.scope} />)}</colgroup>
        <thead>
          <tr className="border-b border-border/70 type-meta text-muted-foreground">
            <th scope="col" className="px-4 py-2 font-medium">CLI</th>
            {scopes.map((sc) => <th key={sc.scope} scope="col" className="px-4 py-2 font-medium">{COLUMN[sc.scope]}</th>)}
          </tr>
        </thead>
        <tbody>
          {clis.map((r) => (
            <tr key={r.cli} data-cli-row={r.cli} className="border-b border-border/70 align-top last:border-b-0">
              <th scope="row" className="px-4 py-3 type-ui font-normal text-foreground">{r.name}</th>
              {scopes.map((sc) => <td key={sc.scope} className="px-4 py-3"><Cell sc={sc} cli={r.cli} /></td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {scopes.map((sc) => {
        const v = sc.view;
        return (
          <div key={sc.scope} data-scope={sc.scope} className="border-t border-border/70 px-4 py-3">
            <p className="type-meta font-medium text-foreground">{COLUMN[sc.scope]}</p>
            {v ? (
              <>
                <p className="break-words type-meta text-muted-foreground" data-source>
                  {C.sourceLabel}: {v.source ? C.sourceLine(v.source.path, v.source.tokens) : v.problem ? C.sourceBlocked(v.problem) : C.sourceNone(sc.scope === 'user' ? 'in ~/.claude' : 'in this project')}
                </p>
                {v.secrets.length > 0 ? <p className="type-meta text-muted-foreground" role="alert"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{C.secretWarn(v.secrets.join(', '))}</p> : null}
              </>
            ) : <p className="type-meta text-muted-foreground">…</p>}
          </div>
        );
      })}
      {scopes.map((sc) => <PreviewDialog key={sc.scope} sc={sc} />)}
    </>
  );
}

function Cell({ sc, cli }: { sc: Scope; cli: string }) {
  const row = sc.view?.rows.find((r) => r.cli === cli);
  if (!row) return <span className="type-meta text-muted-foreground">…</span>;
  const verb = row.status === 'out-of-date' ? C.updateButton : C.previewButton;
  return (
    <div className="flex flex-col gap-1" data-cli={row.cli} data-scope-cell={sc.scope}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={TONE[row.status]} data-status={row.status}>{S.status[row.status]}</Badge>
        {row.canApply ? <Button size="sm" variant="outline" disabled={sc.busy} aria-label={`${verb}: ${row.name} (${COLUMN[sc.scope]})`} onClick={() => void sc.open(row)}>{verb}</Button> : null}
        {row.undoId ? (
          <DropdownMenu label={`${row.name} ${COLUMN[sc.scope]} menu`} align="end"
            entries={[{ kind: 'item', id: 'undo', label: C.undoButton, disabled: sc.busy, onSelect: () => void sc.undo(row) }]}
            trigger={(p) => <IconButton {...p} label={`${row.name} (${COLUMN[sc.scope]}): more`} size="xs" variant="ghost-muted"><EllipsisVertical aria-hidden /></IconButton>} />
        ) : null}
      </div>
      <p className="type-meta text-muted-foreground"><RowText row={row} /></p>
    </div>
  );
}

function PreviewDialog({ sc }: { sc: Scope }) {
  const { preview, setPreview, busy, apply } = sc;
  return (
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
              <pre className="overflow-auto px-3 py-2 type-code">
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
  );
}

/** The note and, when there is one, the reason in words. Where the CLI loads it from is always said. */
function RowText({ row }: { row: SharedCliRow }) {
  const confidence = row.confidence === 'docs' ? null : row.confidence === 'third-party' ? ' Not confirmed by the vendor.' : ' Not confirmed yet.';
  return <span>{row.note}{confidence}{row.reason && row.status !== 'in-sync' ? ` (${row.reason})` : ''}</span>;
}
