import { CircleAlert, Ellipsis } from 'lucide-react';
import { INTEL_POINTERS } from '#config';
import type { HostSettings, IntelFilePlan, IntelPreview, Project } from '@idx/protocol/schemas';
import { useMemo, useState } from 'react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Badge, Button, Dialog, DialogFooter, DropdownMenu, IconButton, toast } from '../ui';
import { KeySwitchRow } from './KeySwitchRow';
import { Section, SettingRow } from './row';
import { isImport, useOtherFileAsks } from './OtherFiles';

const U = INTEL_POINTERS.ui;

/** Settings ▸ Shared context (ticket 487): opt-in pointer files. Off by default; every write is per project, after a preview. */
export function IntelSettings() {
  const client = useClient();
  const all = useIdx((s) => s.projects);
  const projects = useMemo(() => Object.values(all).filter((p) => !p.archived).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [all]);
  const settings = useAsync<HostSettings>(() => client.call('settings.get', {}), []);
  const [preview, setPreview] = useState<{ project: Project; data: IntelPreview } | null>(null);
  const [removing, setRemoving] = useState<Project | null>(null);
  const [resetting, setResetting] = useState(false);
  const [busy, setBusy] = useState(false);
  const offer = useOtherFileAsks((s) => s.offer);
  const enabled = settings.data?.intelFilesEnabled === true;
  const written = settings.data?.intelFiles ?? {};
  const writtenCount = Object.keys(written).length;

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await fn(); if (done) toast({ title: done, tone: 'success' }); } catch (e) { toast({ title: U.failed, description: errorMessage(e), tone: 'error' }); }
    setBusy(false);
    settings.retry();
  };
  const open = async (project: Project) => {
    try { setPreview({ project, data: await client.call('intel.preview', { projectId: project.id }) }); } catch (e) { toast({ title: U.failed, description: errorMessage(e), tone: 'error' }); }
  };

  return (
    <>
      <Section name="Notes for agents" title="Notes for agents" more={INTEL_POINTERS.intro}
        menu={writtenCount > 0 ? [{ kind: 'item', id: 'turn-off-remove', label: U.resetButton, destructive: true, disabled: busy, onSelect: () => setResetting(true) }] : []}>
        <KeySwitchRow k="intelFilesEnabled" checked={enabled} disabled={!settings.data || busy}
          onChange={(v) => void run(() => client.call('settings.set', { intelFilesEnabled: v }), '')} />
        {!enabled ? null : projects.length === 0 ? <SettingRow label={U.noProjects} /> : projects.map((p) => {
          const w = written[p.id];
          return (
            <div key={p.id} data-project-id={p.id} className="border-b border-border/70 last:border-b-0">
              <SettingRow label={p.name} help={w ? (w.created ? U.writtenCreated : U.writtenAppended) : U.notWritten}>
                {w ? <Badge tone="neutral">{INTEL_POINTERS.file}</Badge> : null}
                <Button size="sm" variant="secondary" disabled={busy} aria-label={`${U.previewButton}: ${p.name}`} onClick={() => void open(p)}>{U.previewButton}</Button>
                {w ? (
                  <DropdownMenu label={`${p.name} menu`} align="end"
                    entries={[{ kind: 'item', id: 'remove', label: U.removeButton, disabled: busy, onSelect: () => setRemoving(p) }]}
                    trigger={(t) => <IconButton {...t} label={`${p.name}: more`} size="xs" variant="quiet"><Ellipsis aria-hidden /></IconButton>} />
                ) : null}
              </SettingRow>
            </div>
          );
        })}
      </Section>

      <Dialog open={preview !== null} onOpenChange={(o) => { if (!o) setPreview(null); }} title={preview ? U.previewTitle(preview.project.name) : ''} description={U.previewIntro}>
        {preview ? (
          <div className="flex max-h-[70vh] flex-col gap-3 overflow-auto p-4">
            {preview.data.files.map((f) => <FilePreview key={`${f.where}:${f.path}`} file={f} />)}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setPreview(null)}>{U.cancel}</Button>
              <Button variant="primary" disabled={busy || preview.data.blocked} onClick={() => { const id = preview.project.id; setPreview(null); void run(async () => { await client.call('intel.apply', { projectId: id }); await offerImport(id); }, U.writtenDone); }}>{U.writeButton}</Button>
            </div>
          </div>
        ) : null}
      </Dialog>

      <Dialog open={removing !== null} onOpenChange={(o) => { if (!o) setRemoving(null); }} title={removing ? U.removeTitle(removing.name) : ''} description={U.removeIntro}>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setRemoving(null)}>{U.cancel}</Button>
          <Button variant="primary" onClick={() => { const id = removing?.id; setRemoving(null); if (id) void run(() => removeAndReport(id), U.removedDone); }}>{U.removeButton}</Button>
        </DialogFooter>
      </Dialog>

      <Dialog open={resetting} onOpenChange={setResetting} title={U.resetTitle} description={U.resetIntro(writtenCount)}>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setResetting(false)}>{U.cancel}</Button>
          <Button variant="primary" onClick={() => { setResetting(false); void run(async () => { await removeAndReport(undefined); await client.call('settings.set', { intelFilesEnabled: false }); }, U.removedDone); }}>{U.resetButton}</Button>
        </DialogFooter>
      </Dialog>
    </>
  );

  /** Once pointers are in AGENTS.md, a project with a CLAUDE.md gets the question "Let Claude read AGENTS.md?" (nothing written yet). */
  async function offerImport(projectId: string): Promise<void> {
    try { offer((await client.call('otherFiles.ask', { projectId })).asks.filter(isImport)); } catch { /* the question is also asked when the project is opened */ }
  }

  async function removeAndReport(projectId: string | undefined): Promise<void> {
    const r = await client.call('intel.remove', projectId ? { projectId } : {});
    if (r.notes.length > 0) toast({ title: U.removedDone, description: r.notes.join('\n'), tone: 'neutral' });
  }
}

function FilePreview({ file }: { file: IntelFilePlan }) {
  const labels = file.where === 'project' ? INTEL_POINTERS.actionLabel : INTEL_POINTERS.dataActionLabel;
  return (
    <section data-file={file.path} className="rounded-lg border border-border">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-xs">
        <span className="text-muted-foreground">{U.where[file.where]}</span>
        <code className="break-all">{file.path}</code>
        <Badge tone={file.action === 'blocked' ? 'danger' : 'neutral'}>{file.action === 'blocked' ? <CircleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" /> : null}{labels[file.action]}</Badge>
        {file.tokens > 0 ? <span className="text-muted-foreground">{U.tokens(file.tokens)}</span> : null}
      </header>
      {file.reason ? <p className="px-3 py-2 text-xs text-muted-foreground">{file.reason}</p> : null}
      {file.removed.length + file.added.length === 0 ? (file.reason ? null : <p className="px-3 py-2 text-xs text-muted-foreground">{U.noDiff}</p>) : (
        <pre className="overflow-auto px-3 py-2 type-code">
          {file.removed.map((l, i) => <div key={`r${i}`} data-diff="removed" className="text-danger-text">{`- ${l}`}</div>)}
          {file.added.map((l, i) => <div key={`a${i}`} data-diff="added" className="text-ok-text">{`+ ${l}`}</div>)}
        </pre>
      )}
    </section>
  );
}
