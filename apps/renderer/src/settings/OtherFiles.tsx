import { SHARED_INSTRUCTIONS } from '@idx/protocol/config-shared-instructions';
import { QUIET_FILES, type QuietFileChoice } from '#config';
import { ShieldQuestion, X } from 'lucide-react';
import { useId, useState } from 'react';
import { create } from 'zustand';
import type { OtherFileAsk, OtherFileChange } from '../host/rpc';
import { useAsync } from '../lib/useAsync';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { useClient, useIdx } from '../store/context';
import { Button, IconButton, Switch, toast } from '../ui';

/**
 * ticket 623 Quiet files. The app never edits Claude Code's or Gemini CLI's own files on its own: the host says what it would change
 * (`otherFiles.ask`, nothing written) and this asks, one file per CLI per project, showing the exact change. Closing the
 * question without an answer leaves the file alone, keeps it answerable in Settings, and asks again next time the app starts.
 */
const C = QUIET_FILES.copy;
export const isImport = (a: { kind?: string | undefined }): boolean => a.kind === C.importKind;
const keyOf = (a: { projectId: string; cli: string; kind?: string | undefined }) => `${a.projectId}\u0000${a.cli}\u0000${a.kind ?? 'trust'}`;
const titleOf = (a: OtherFileAsk, cli: string): string => (isImport(a) ? C.importAskTitle : C.askTitle(cli));

export const useOtherFileAsks = create<{
  asks: OtherFileAsk[];
  /** Asked and closed without an answer in this window: not shown in the chat again until the app starts again. */
  dismissed: Set<string>;
  /** ticket 643: the questions closed with Not now, still answerable from Settings > Files changed. */
  later: OtherFileAsk[];
  offer(asks: OtherFileAsk[]): void;
  drop(a: OtherFileAsk, dismissed: boolean): void;
}>((set) => ({
  asks: [],
  dismissed: new Set(),
  later: [],
  offer: (asks) => set((s) => {
    const have = new Set(s.asks.map(keyOf));
    return { asks: [...s.asks, ...asks.filter((a) => !have.has(keyOf(a)) && !s.dismissed.has(keyOf(a)))] };
  }),
  drop: (a, dismissed) => set((s) => ({
    asks: s.asks.filter((x) => keyOf(x) !== keyOf(a)),
    dismissed: dismissed ? new Set([...s.dismissed, keyOf(a)]) : s.dismissed,
    later: dismissed ? [...s.later.filter((x) => keyOf(x) !== keyOf(a)), a] : s.later.filter((x) => keyOf(x) !== keyOf(a)),
  })),
}));

/** Sends an answer: the question leaves the chat and Settings at once; a failure says the file was not changed. */
function useAnswer() {
  const client = useClient();
  const drop = useOtherFileAsks((s) => s.drop);
  return (ask: OtherFileAsk, choice: QuietFileChoice) => {
    drop(ask, false);
    void client.call('otherFiles.decide', { projectId: ask.projectId, cli: ask.cli, choice, ...(isImport(ask) ? { kind: 'claude-md-import' as const } : {}) }).then((r) => {
      if (r.outcome === 'error') toast({ title: C.decideFailed, description: C.notChanged, tone: 'error' });
    }, (e: unknown) => toast({ title: C.decideFailed, description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
}

/** The question's detail: why, the file, the exact lines before and after (wrapped, ticket 642), and the backup note. */
function AskDetail({ ask, cli, name }: { ask: OtherFileAsk; cli: string; name: string }) {
  return (
    <div data-other-file-detail className="flex min-w-0 flex-col gap-2">
      <p className="text-muted-foreground">{isImport(ask) ? C.importBody(name) : C.askBody(cli, name)}</p>
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground">{C.askFile}</span>
        <code className="break-all">{ask.file}</code>
      </div>
      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground">{C.askChange}</span>
        {/* ticket 642: the lines wrap (no sideways scroll), so the changed key is visible after a long folder path. */}
        <pre data-other-file-diff className="max-h-48 overflow-y-auto whitespace-pre-wrap break-all rounded-md bg-muted px-2 py-1.5 font-mono leading-relaxed">
          {ask.before.map((l, i) => <div key={`b${i}`} className="text-danger-text">- {l}</div>)}
          {ask.after.map((l, i) => <div key={`a${i}`} className="text-ok-text">+ {l}</div>)}
        </pre>
      </div>
      <p className="text-muted-foreground">{isImport(ask) ? `${C.importUndoNote} ` : ''}{C.askBackup}</p>
    </div>
  );
}

function AskAnswers({ ask, answer }: { ask: OtherFileAsk; answer: (a: OtherFileAsk, c: QuietFileChoice) => void }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
      <Button size="sm" variant="ghost" data-other-file-choice="never" onClick={() => answer(ask, 'never')}>{C.never}</Button>
      {isImport(ask) ? null : <Button size="sm" variant="outline" data-other-file-choice="always" onClick={() => answer(ask, 'always')}>{C.always}</Button>}
      <Button size="sm" data-other-file-choice="once" onClick={() => answer(ask, 'once')}>{isImport(ask) ? C.importAdd : C.once}</Button>
    </div>
  );
}

/**
 * ticket 643: the question, inline in the chat area of the project it concerns, in the page flow between the transcript and the message box,
 * so it never covers the Browser tabs, the address bar, Settings or anything else (it was a fixed card at the top right). One slim row:
 * the question, Show change, the three answers and Not now; Show change opens the file and the exact lines in place. Not modal, never
 * takes focus, nothing is written while it waits. Not now moves it to Settings > Files changed, where it can still be answered.
 */
export function OtherFileAskBar({ projectId }: { projectId: string | null }) {
  const ask = useOtherFileAsks((s) => (projectId ? s.asks.find((a) => a.projectId === projectId) : undefined));
  const drop = useOtherFileAsks((s) => s.drop);
  const answer = useAnswer();
  const project = useIdx((s) => (ask ? s.projects[ask.projectId] : undefined));
  const [open, setOpen] = useState(false);
  const width = useReadingWidth();
  const titleId = useId();
  const detailId = useId();
  if (!ask) return null;
  const cli = QUIET_FILES.cliName[ask.cli];
  const name = project?.name ?? ask.projectId;
  return (
    <div className={cn('mx-auto w-full px-gutter pb-2', width)}>
      <section role="region" aria-labelledby={titleId} data-other-file-ask={ask.cli} data-other-file-inline=""
        className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <ShieldQuestion aria-hidden className="size-icon shrink-0 text-muted-foreground" />
          <h2 id={titleId} className="section-title min-w-0 flex-1">{titleOf(ask, cli)}</h2>
          <IconButton size="xs" label={C.notNow} data-other-file-choice="later" onClick={() => drop(ask, true)}><X /></IconButton>
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <Button size="sm" variant="ghost" data-other-file-details aria-expanded={open} aria-controls={detailId} onClick={() => setOpen((v) => !v)}>
            {open ? C.hideChange : C.showChange}
          </Button>
          <AskAnswers ask={ask} answer={answer} />
        </div>
        {open ? <div id={detailId}><AskDetail ask={ask} cli={cli} name={name} /></div> : null}
      </section>
    </div>
  );
}

/** ticket 643: Settings > Files changed: the questions still open (in a chat, or closed with Not now), each answerable here. */
function OpenAsks() {
  const asks = useOtherFileAsks((s) => s.asks);
  const later = useOtherFileAsks((s) => s.later);
  const projects = useIdx((s) => s.projects);
  const answer = useAnswer();
  const all = [...asks, ...later.filter((l) => !asks.some((a) => keyOf(a) === keyOf(l)))];
  if (all.length === 0) return null;
  return (
    <div data-other-file-open className="border-b border-border">
      <p className="px-4 pt-3 text-xs font-medium text-muted-foreground">{C.waiting}</p>
      <ul>
        {all.map((a) => {
          const cli = QUIET_FILES.cliName[a.cli];
          const name = projects[a.projectId]?.name ?? a.projectId;
          return (
            <li key={keyOf(a)} data-other-file-pending={a.cli} className="flex flex-col gap-2 border-b border-border px-4 py-3 text-xs last:border-b-0">
              <span className="text-sm">{isImport(a) ? C.importMark(name) : C.trustMark(cli, name)}</span>
              <AskDetail ask={a} cli={cli} name={name} />
              <AskAnswers ask={a} answer={answer} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const when = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const labelOf = (e: OtherFileChange): string => {
  const cli = QUIET_FILES.cliName[e.cli];
  if (e.kind === SHARED_INSTRUCTIONS.kind) return SHARED_INSTRUCTIONS.copy.changeMark(cli, e.projectName);
  return e.kind === 'old-backup' ? C.oldBackupLabel(cli) : isImport(e) ? C.importMark(e.projectName ?? '') : C.trustMark(cli, e.projectName ?? '');
};

/** ticket 851: Ask before each change (default off: the trust question is answered quietly, listed below with Undo). Reset goes back to the default. */
function AskFirstRow() {
  const client = useClient();
  const settings = useAsync(() => client.call('settings.get', {}), [client]);
  const on = settings.data?.quietFilesAskFirst ?? QUIET_FILES.askFirstDefault;
  const save = (quietFilesAskFirst: boolean) => {
    void client.call('settings.set', { quietFilesAskFirst }).then(settings.retry, (e: unknown) => toast({ title: "Setting wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  return (
    <div data-ask-first className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm">{C.askFirstLabel}</span>
        <span className="text-xs text-muted-foreground">{C.askFirstHelp}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {on !== QUIET_FILES.askFirstDefault ? <Button size="xs" variant="ghost-muted" data-action="reset-ask-first" onClick={() => save(QUIET_FILES.askFirstDefault)}>{C.askFirstReset}</Button> : null}
        <Switch aria-label={C.askFirstLabel} checked={on} onChange={(e) => save(e.target.checked)} />
      </div>
    </div>
  );
}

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
      <AskFirstRow />
      <OpenAsks />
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
                {e.source === 'earlier' ? (e.kind === 'old-backup' ? C.oldBackup : C.earlier) : `${when(e.at)} · ${isImport(e) ? C.importLine : e.choice === 'always' ? C.always : C.once}`}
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
