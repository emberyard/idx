import { SHARED_INSTRUCTIONS as S } from '@idx/protocol/config-shared-instructions';
import { ChevronDown, Ellipsis, TriangleAlert } from 'lucide-react';
import type { SharedCliRow, SharedPreview, SharedScopeView } from '@idx/protocol/schemas';
import { useMemo, useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Badge, Button, Dialog, DropdownMenu, Fold, IconButton, toast } from '../ui';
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
      trigger={(p) => <Button {...p} variant="secondary" size="sm" aria-label={`${C.projectLabel}: ${name}`}><span className="max-w-48 truncate">{name}</span><ChevronDown /></Button>} />
  );
  return (
    <Section name={S.section} title={S.section}
      more={<span className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 flex-1">{S.intro}</span>{picker ? <span className="flex items-center gap-2"><span>{C.projectLabel}</span>{picker}</span> : null}</span>}>
      <div data-shared-instructions>
        <SharedTable key={projectId ?? 'none'} projectId={projectId} />
      </div>
      {projects.length === 0 ? <p className="border-b border-border px-4 py-3 type-meta text-muted-foreground">{C.noProjects}</p> : null}
      <p className="px-4 py-3 type-meta text-muted-foreground">{C.listedIn} {C.later}</p>
    </Section>
  );
}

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
      <ul className="flex flex-col" aria-label={S.section}>
        {clis.map((r) => {
          const sc = [...scopes].reverse().find((s) => s.view?.rows.some((y) => y.cli === r.cli && y.status !== 'not-available')) ?? scopes[0]!;
          return (
            // ticket 1259 (pages): each CLI is a settings row in the group's card: name and where it stands on the left, its one action on the right.
            <li key={r.cli} data-cli-row={r.cli} className="border-b border-border px-4 py-2">
              <Cell sc={sc} cli={r.cli} name={r.name} />
            </li>
          );
        })}
      </ul>
      <Fold label="Sources" className="border-b border-border px-4 py-2 text-sm text-muted-foreground" headerClassName="inline-flex h-control-xs">
        {scopes.map((sc) => {
          const v = sc.view;
          return (
            <div key={sc.scope} data-scope={sc.scope} className="pt-2">
              {v ? (
                <>
                  <p className="break-words type-meta" data-source>
                    {COLUMN[sc.scope]}: {v.source ? C.sourceLine(v.source.path, v.source.tokens) : v.problem ? C.sourceBlocked(v.problem) : C.sourceNone(sc.scope === 'user' ? 'in ~/.claude' : 'in this project')}
                  </p>
                  {v.secrets.length > 0 ? <p className="type-meta" role="alert"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{C.secretWarn(v.secrets.join(', '))}</p> : null}
                </>
              ) : <p className="type-meta">…</p>}
            </div>
          );
        })}
      </Fold>
      {scopes.map((sc) => <PreviewDialog key={sc.scope} sc={sc} />)}
    </>
  );
}

function Cell({ sc, cli, name }: { sc: Scope; cli: string; name: string }) {
  const row = sc.view?.rows.find((r) => r.cli === cli);
  if (!row) return <div className="flex min-h-9 items-center gap-3"><span className="min-w-0 flex-1 truncate type-ui">{name}</span><span className="type-meta text-muted-foreground">…</span></div>;
  const verb = row.status === 'out-of-date' ? C.updateButton : C.previewButton;
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3" data-cli={row.cli} data-scope-cell={sc.scope}>
      <div className="flex min-w-0 flex-col">
        <span className="truncate type-ui text-foreground">{name}</span>
        <span className="flex flex-wrap items-center gap-x-2">
          <span data-status={row.status} className="type-meta text-muted-foreground">{S.status[row.status]}</span>
          <Fold label="Details" className="type-meta text-muted-foreground" headerClassName="inline-flex h-control-xs"><p className="pt-1"><RowText row={row} /></p></Fold>
        </span>
      </div>
      <div className="flex items-center justify-end gap-2">
        {row.canApply ? <Button size="sm" variant="secondary" disabled={sc.busy} aria-label={`${verb}: ${row.name} (${COLUMN[sc.scope]})`} onClick={() => void sc.open(row)}>{row.status === 'not-set-up' ? 'Set up…' : verb}</Button> : null}
        {row.undoId ? (
          <DropdownMenu label={`${row.name} ${COLUMN[sc.scope]} menu`} align="end"
            entries={[{ kind: 'item', id: 'undo', label: C.undoButton, disabled: sc.busy, onSelect: () => void sc.undo(row) }]}
            trigger={(p) => <IconButton {...p} label={`${row.name} (${COLUMN[sc.scope]}): more`} size="xs" variant="quiet"><Ellipsis aria-hidden /></IconButton>} />
        ) : null}
      </div>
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
            <Button variant="primary" disabled={busy || preview.blocked || preview.action === 'unchanged'} onClick={() => { const p = preview; setPreview(null); void apply(p); }}>{C.applyButton}</Button>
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
