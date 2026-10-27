import { QUIET_FILES, type QuietFileChoice } from '#config';
import { X } from 'lucide-react';
import { useId } from 'react';
import { create } from 'zustand';
import type { OtherFileAsk, OtherFileChange } from '../host/rpc';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { Button, IconButton, toast } from '../ui';

/**
 * ticket 623 Quiet files. The app never edits Claude Code's or Gemini CLI's own files on its own: the host says what it would change
 * (`otherFiles.ask`, nothing written) and this asks, one file per CLI per project, showing the exact change. Closing the
 * question without an answer leaves the file alone and asks again next time the app starts.
 */
const C = QUIET_FILES.copy;
const keyOf = (a: { projectId: string; cli: string }) => `${a.projectId}\u0000${a.cli}`;

export const useOtherFileAsks = create<{
  asks: OtherFileAsk[];
  /** Asked and closed without an answer in this window: not asked again until the app starts again. */
  dismissed: Set<string>;
  offer(asks: OtherFileAsk[]): void;
  drop(a: OtherFileAsk, dismissed: boolean): void;
}>((set) => ({
  asks: [],
  dismissed: new Set(),
  offer: (asks) => set((s) => {
    const have = new Set(s.asks.map(keyOf));
    return { asks: [...s.asks, ...asks.filter((a) => !have.has(keyOf(a)) && !s.dismissed.has(keyOf(a)))] };
  }),
  drop: (a, dismissed) => set((s) => ({
    asks: s.asks.filter((x) => keyOf(x) !== keyOf(a)),
    dismissed: dismissed ? new Set([...s.dismissed, keyOf(a)]) : s.dismissed,
  })),
}));

/**
 * The question: the file, the exact lines before and after, and Allow once / Always for this project / Don't. A quiet card where
 * notices appear (not a modal): it never blocks the window or takes focus, and nothing is written while it waits. Not now
 * closes it without an answer.
 */
export function OtherFileAskDialog() {
  const client = useClient();
  const ask = useOtherFileAsks((s) => s.asks[0]);
  const drop = useOtherFileAsks((s) => s.drop);
  const project = useIdx((s) => (ask ? s.projects[ask.projectId] : undefined));
  const titleId = useId();
  if (!ask) return null;
  const cli = QUIET_FILES.cliName[ask.cli];
  const name = project?.name ?? ask.projectId;
  const answer = (choice: QuietFileChoice) => {
    drop(ask, false);
    void client.call('otherFiles.decide', { projectId: ask.projectId, cli: ask.cli, choice }).then((r) => {
      if (r.outcome === 'error') toast({ title: C.decideFailed, description: C.notChanged, tone: 'error' });
    }, (e: unknown) => toast({ title: C.decideFailed, description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  return (
    <section role="region" aria-labelledby={titleId} data-other-file-ask={ask.cli}
      className="glass fixed right-3 top-[calc(var(--idx-size-topbar)+var(--idx-size-row-slim))] z-40 mt-3 flex w-[min(28rem,calc(100vw-1.5rem))] flex-col gap-3 rounded-xl border border-border p-3 text-xs shadow-menu">
      <div className="flex items-start gap-2">
        <h2 id={titleId} className="min-w-0 flex-1 text-sm font-medium">{C.askTitle(cli)}</h2>
        <IconButton size="xs" label={C.notNow} data-other-file-choice="later" onClick={() => drop(ask, true)}><X /></IconButton>
      </div>
      <p className="text-muted-foreground">{C.askBody(cli, name)}</p>
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground">{C.askFile}</span>
        <code className="break-all">{ask.file}</code>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground">{C.askChange}</span>
        {/* ticket 642: each line wraps. A line is "projects › <long path> › key: value", so a sideways scroll hid the one part that changes. */}
        <pre data-other-file-diff className="max-h-48 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-muted px-2 py-1.5 font-mono leading-relaxed">
          {ask.before.map((l, i) => <div key={`b${i}`} className="text-error">- {l}</div>)}
          {ask.after.map((l, i) => <div key={`a${i}`} className="text-success">+ {l}</div>)}
        </pre>
      </div>
      <p className="text-muted-foreground">{C.askBackup}</p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="ghost" data-other-file-choice="never" onClick={() => answer('never')}>{C.never}</Button>
        <Button size="sm" variant="outline" data-other-file-choice="always" onClick={() => answer('always')}>{C.always}</Button>
        <Button size="sm" data-other-file-choice="once" onClick={() => answer('once')}>{C.once}</Button>
      </div>
    </section>
  );
}

const when = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const labelOf = (e: OtherFileChange): string => {
  const cli = QUIET_FILES.cliName[e.cli];
  return e.kind === 'old-backup' ? C.oldBackupLabel(cli) : C.trustMark(cli, e.projectName ?? '');
};

/** Settings > Files changed: every change the app made in another program's own file, newest first, each with Undo. */
export function FilesChanged() {
  const client = useClient();
  const list = useAsync(() => client.call('otherFiles.list', {}), [client]);
  const entries = list.data?.entries ?? [];
  const undo = (id: string) => {
    void client.call('otherFiles.undo', { id }).then(list.retry, (e: unknown) => {
      toast({ title: C.undoFailed, description: e instanceof Error ? e.message : String(e), tone: 'error' });
    });
  };
  return (
    <div className="rounded-xl border border-border bg-card" data-files-changed>
      <p className="border-b border-border px-4 py-3 text-xs text-muted-foreground">{C.sectionHelp}</p>
      {list.status === 'loading' && entries.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">{C.loading}</p> : null}
      {list.status === 'ready' && entries.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">{C.empty}</p> : null}
      {list.status === 'error' ? <p className="px-4 py-3 text-sm text-muted-foreground">{C.readError}</p> : null}
      <ul>
        {entries.map((e) => (
          <li key={e.id} data-file-change={e.id} className="flex items-start gap-3 border-b border-border px-4 py-2 last:border-b-0">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm">{labelOf(e)}</span>
              <code className="truncate text-xs text-muted-foreground" title={e.file}>{e.file}</code>
              <span className="text-xs text-muted-foreground">
                {e.source === 'earlier' ? (e.kind === 'old-backup' ? C.oldBackup : C.earlier) : `${when(e.at)} · ${e.choice === 'always' ? C.always : C.once}`}
              </span>
            </div>
            {e.undoneAt !== null
              ? <span className="shrink-0 text-xs text-muted-foreground">{C.undone}</span>
              : <Button size="sm" variant="outline" aria-label={`${C.undo}: ${labelOf(e)}`} onClick={() => undo(e.id)}>{C.undo}</Button>}
          </li>
        ))}
      </ul>
    </div>
  );
}
