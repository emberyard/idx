import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { CompareLane, CompareRun, HostClient } from '../host/rpc';
import { formatDuration } from '../lib/format';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { isAntigravity } from '../store/profiles';
import { Badge, Button, Dialog, Input, Segmented, toast } from '../ui';

const C = TRY_N_WAYS.copy;

/** One open state per window, shared by ⌘K and any later entry point. */
let openFor: string | null = null;
const subs = new Set<() => void>();
export const openCompare = (projectId: string): void => { openFor = projectId; for (const s of subs) s(); };
const closeCompare = (): void => { openFor = null; for (const s of subs) s(); };
const useOpenFor = (): string | null => useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => openFor);

const STATUS_WORD: Record<string, string> = { working: C.working, needs_you: C.waiting, error: C.error, done: C.done, idle: C.done };
const statusWord = (l: CompareLane): string => (l.status === null ? C.stopped : STATUS_WORD[l.status] ?? C.stopped);

/** A lane's column: what it did, side by side with the others. Missing figures read "Not reported", never 0. */
export function LaneColumn({ run, lane, onKeep, onDiscard, onTests, onOpen, busy }: { run: CompareRun; lane: CompareLane; onKeep(): void; onDiscard(): void; onTests(): void; onOpen(): void; busy: boolean }) {
  const kept = run.keptLane === lane.n;
  const t = lane.tests;
  return (
    <section data-compare-lane={lane.n} data-lane-state={lane.state} aria-label={C.runLabel(lane.n)} className="flex min-w-64 flex-1 flex-col gap-2 rounded-lg border border-border p-3 text-sm">
      <header className="flex items-center gap-2">
        <span className="font-medium text-foreground">{C.runLabel(lane.n)}</span>
        <span className="truncate text-xs text-muted-foreground">{lane.kind}{lane.model ? ` · ${lane.model}` : ''}</span>
        <span className="ml-auto flex items-center gap-1">
          {kept ? <Badge>{C.kept}</Badge> : lane.state === 'discarded' ? <Badge>{C.discarded}</Badge> : null}
          <span data-lane-status className="text-xs text-muted-foreground">{statusWord(lane)}</span>
        </span>
      </header>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Time</dt><dd data-lane-time>{lane.ms === null ? C.notReported : formatDuration(lane.ms)}</dd>
        <dt className="text-muted-foreground">Cost</dt><dd data-lane-cost>{lane.costUsd === null ? C.notReported : `$${lane.costUsd.toFixed(2)}`}</dd>
        {run.mode === 'code' ? (
          <>
            <dt className="text-muted-foreground">Changes</dt>
            <dd data-lane-diff>{lane.diff === null ? C.notReported : lane.diff.files === 0 ? C.noChanges : C.filesChanged(lane.diff.files, lane.diff.added, lane.diff.removed)}</dd>
            <dt className="text-muted-foreground">Tests</dt>
            <dd data-lane-tests={t.state}>{t.state === 'passed' ? C.testsPassed : t.state === 'failed' ? C.testsFailed : t.state === 'running' ? C.testsRunning : C.testsNone}</dd>
            <dt className="text-muted-foreground">Risks</dt>
            <dd data-lane-risks>{lane.risks.length === 0 ? (lane.diff === null ? C.notReported : TRY_N_WAYS.risk_copy.none) : lane.risks.join('; ')}</dd>
            {lane.branch ? (<><dt className="text-muted-foreground">Branch</dt><dd className="truncate font-mono" title={lane.worktree ?? lane.branch}>{lane.branch}{lane.port ? ` · ${C.portLine(lane.port)}` : ''}</dd></>) : null}
          </>
        ) : null}
      </dl>
      {lane.installError ? <p className="text-xs text-error">{C.installFailed}</p> : null}
      <div data-lane-answer className="max-h-72 min-h-16 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-hover/50 p-2 text-sm text-foreground">
        {lane.answer ?? <span className="text-muted-foreground">{C.noAnswer}</span>}
      </div>
      <footer className="mt-auto flex flex-wrap items-center gap-1">
        <Button size="xs" variant="outline" onClick={onOpen}>{C.open_chat}</Button>
        {run.mode === 'code' && run.testCommand && lane.worktree ? <Button size="xs" variant="outline" disabled={busy || t.state === 'running'} onClick={onTests}>{C.runTests}</Button> : null}
        {run.keptLane === null && lane.state === 'active' ? <Button size="xs" disabled={busy} onClick={onKeep}>{C.keep}</Button> : null}
        {run.mode === 'code' && lane.worktree && !kept ? <Button size="xs" variant="outline" disabled={busy} onClick={onDiscard}>{C.discard}</Button> : null}
      </footer>
    </section>
  );
}

function CompareView({ client, id, onBack }: { client: HostClient; id: string; onBack(): void }) {
  const actions = useActions();
  const [run, setRun] = useState<CompareRun | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async () => { try { setRun(await client.call('compare.get', { id })); } catch (e) { toast({ title: (e as Error).message, tone: 'error' }); } }, [client, id]);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => { void refresh(); }, TRY_N_WAYS.refreshMs);
    return () => { clearInterval(t); };
  }, [refresh]);
  const act = async (method: 'compare.keep' | 'compare.discard' | 'compare.runTests', n: number, note?: string) => {
    setBusy(true);
    try { setRun(await client.call(method, { id, n })); if (note) toast({ title: note, tone: 'neutral' }); } catch (e) { toast({ title: (e as Error).message, tone: 'error' }); } finally { setBusy(false); }
  };
  if (!run) return null;
  return (
    <div data-compare-view className="flex flex-col gap-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Button size="xs" variant="ghost" onClick={onBack}>{C.back}</Button>
        <span className="truncate" title={run.task}>{run.task}</span>
        {run.baseSha ? <span className="ml-auto font-mono">{C.base(run.baseSha.slice(0, 7))}</span> : null}
        <Button size="xs" variant="ghost" onClick={() => { void refresh(); }}>{C.refresh}</Button>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {run.lanes.map((l) => (
          <LaneColumn key={l.n} run={run} lane={l} busy={busy}
            onKeep={() => { void act('compare.keep', l.n, C.keepNote); }} onDiscard={() => { void act('compare.discard', l.n, C.discardNote); }}
            onTests={() => { void act('compare.runTests', l.n); }} onOpen={() => { closeCompare(); void actions.openChat(run.projectId, l.sessionId); }} />
        ))}
      </div>
      <div data-compare-agreement className="grid gap-2 text-sm md:grid-cols-2">
        <div><h3 className="mb-1 text-xs font-medium text-muted-foreground">{C.agree}</h3>{run.agree.length === 0 ? <p className="text-xs text-muted-foreground">{C.agreeNone}</p> : <ul className="list-disc pl-4">{run.agree.map((s) => <li key={s}>{s}</li>)}</ul>}</div>
        <div><h3 className="mb-1 text-xs font-medium text-muted-foreground">{C.disagree}</h3><ul className="list-disc pl-4">{run.differ.map((d) => <li key={`${d.n}-${d.text}`}><span className="text-muted-foreground">{C.runLabel(d.n)}: </span>{d.text}</li>)}</ul></div>
      </div>
    </div>
  );
}

function StartForm({ client, projectId, onStarted }: { client: HostClient; projectId: string; onStarted(id: string): void }) {
  const profiles = useIdx((s) => s.profiles).filter((p) => !isAntigravity(p));
  const [task, setTask] = useState('');
  const [mode, setMode] = useState<'code' | 'research'>('code');
  const [count, setCount] = useState<number>(TRY_N_WAYS.runs.default);
  const [accounts, setAccounts] = useState<string[]>([]);
  const [install, setInstall] = useState('');
  const [test, setTest] = useState('');
  const [busy, setBusy] = useState(false);
  const pick = (i: number): string => accounts[i] ?? profiles[i % Math.max(1, profiles.length)]?.id ?? '';
  const start = async () => {
    setBusy(true);
    try {
      const run = await client.call('compare.start', {
        projectId, task, mode,
        lanes: Array.from({ length: count }, (_, i) => ({ profileId: pick(i) || undefined })),
        ...(install.trim() ? { installCommand: install } : {}), ...(test.trim() ? { testCommand: test } : {}),
      });
      onStarted(run.id);
    } catch (e) { toast({ title: (e as Error).message, tone: 'error' }); } finally { setBusy(false); }
  };
  return (
    <div data-compare-start className="flex flex-col gap-3 text-sm">
      <p className="text-muted-foreground">{C.intro}</p>
      <label className="flex flex-col gap-1"><span className="text-xs text-muted-foreground">{C.taskLabel}</span>
        <textarea data-compare-task value={task} maxLength={TRY_N_WAYS.maxTaskChars} onChange={(e) => { setTask(e.target.value); }} placeholder={C.taskPlaceholder} rows={4}
          className="w-full resize-y rounded-lg border border-field-border bg-background p-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" /></label>
      <Segmented label="Mode" value={mode} onValueChange={setMode} options={[{ value: 'code', label: C.modeCode }, { value: 'research', label: C.modeResearch }]} />
      <p className="text-xs text-muted-foreground">{mode === 'code' ? C.modeCodeHint : C.modeResearchHint}</p>
      <Segmented label={C.runsLabel} value={String(count)} onValueChange={(v) => { setCount(Number(v)); }}
        options={Array.from({ length: TRY_N_WAYS.runs.max - TRY_N_WAYS.runs.min + 1 }, (_, i) => ({ value: String(TRY_N_WAYS.runs.min + i), label: String(TRY_N_WAYS.runs.min + i) }))} />
      <div className="flex flex-col gap-1.5">
        {Array.from({ length: count }, (_, i) => (
          <label key={i} className="flex items-center gap-2"><span className="w-16 text-xs text-muted-foreground">{C.runLabel(i + 1)}</span>
            <select data-compare-account={i + 1} value={pick(i)} onChange={(e) => { const next = [...accounts]; next[i] = e.target.value; setAccounts(next); }}
              className="h-input min-w-0 flex-1 rounded-lg border border-field-border bg-background px-2 text-sm text-foreground">
              {profiles.map((p) => <option key={p.id} value={p.id}>{p.label} ({p.provider})</option>)}
            </select></label>
        ))}
      </div>
      {mode === 'code' ? (
        <>
          <label className="flex flex-col gap-1"><span className="text-xs text-muted-foreground">{C.installLabel}</span><Input value={install} maxLength={TRY_N_WAYS.command.maxChars} onChange={(e) => { setInstall(e.target.value); }} /></label>
          <label className="flex flex-col gap-1"><span className="text-xs text-muted-foreground">{C.testLabel}</span><Input value={test} maxLength={TRY_N_WAYS.command.maxChars} onChange={(e) => { setTest(e.target.value); }} /></label>
        </>
      ) : null}
      <p data-compare-estimate className="text-xs text-muted-foreground">{C.estimate(count)}</p>
      <div className="flex justify-end"><Button disabled={busy || task.trim() === '' || profiles.length === 0} onClick={() => { void start(); }}>{C.start}</Button></div>
    </div>
  );
}

function RunList({ client, projectId, onOpen }: { client: HostClient; projectId: string; onOpen(id: string): void }) {
  const [runs, setRuns] = useState<Array<{ id: string; task: string; mode: string; lanes: number; keptLane: number | null }>>([]);
  useEffect(() => { void client.call('compare.list', { projectId }).then((r) => { setRuns(r.runs); }, () => undefined); }, [client, projectId]);
  if (runs.length === 0) return null;
  return (
    <div data-compare-list className="mt-4 flex flex-col gap-1 border-t border-border pt-3">
      <h3 className="text-xs font-medium text-muted-foreground">{C.list}</h3>
      {runs.map((r) => (
        <button key={r.id} type="button" data-compare-run={r.id} onClick={() => { onOpen(r.id); }} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-0 flex-1 truncate">{r.task}</span><span className="text-xs text-muted-foreground">{r.lanes} · {r.mode}</span>
        </button>
      ))}
    </div>
  );
}

/** Mounted once per window (App). Shows nothing unless opened, and nothing at all while the Labs switch is Off. */
export function CompareDialogHost() {
  const projectId = useOpenFor();
  const client = useClient();
  const lab = useLab(TRY_N_WAYS.labId);
  const [runId, setRunId] = useState<string | null>(null);
  useEffect(() => { if (projectId === null) setRunId(null); }, [projectId]);
  if (!lab.allows({ projectId })) return null;
  return (
    <Dialog open={projectId !== null} onOpenChange={(o) => { if (!o) closeCompare(); }} title={C.title} className="w-full max-w-5xl">
      {projectId !== null ? (
        runId ? <CompareView client={client} id={runId} onBack={() => { setRunId(null); }} />
          : (<><StartForm client={client} projectId={projectId} onStarted={setRunId} /><RunList client={client} projectId={projectId} onOpen={setRunId} /></>)
      ) : null}
    </Dialog>
  );
}
