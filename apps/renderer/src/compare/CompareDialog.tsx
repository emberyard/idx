import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { CompareLane, CompareRun, HostClient } from '../host/rpc';
import { preload } from '../host/preload';
import { formatDuration } from '../lib/format';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { isAntigravity } from '../store/profiles';
import { Badge, Button, Card, Dialog, Input, Row, Segmented, Select, Textarea, toast } from '../ui';

const C = TRY_N_WAYS.copy;

/** One open state per window, shared by the message box and ⌘K. `openRev` changes on every open and close, so a second open for the same project still refreshes the draft. */
let openFor: string | null = null;
let seedTask = '';
let openRev = 0;
const subs = new Set<() => void>();
const notifyOpen = (): void => { for (const s of subs) s(); };
export const openCompare = (projectId: string, task = ''): void => { seedTask = task.trim().slice(0, TRY_N_WAYS.maxTaskChars); openFor = projectId; openRev += 1; notifyOpen(); };
const closeCompare = (): void => { openFor = null; openRev += 1; notifyOpen(); };
const useCompareOpen = (): { projectId: string | null; rev: number; seed: string } => {
  const rev = useSyncExternalStore((cb) => { subs.add(cb); return () => { subs.delete(cb); }; }, () => openRev);
  return { projectId: openFor, rev, seed: seedTask };
};

const STATUS_WORD: Record<string, string> = { working: C.working, needs_you: C.waiting, error: C.error, done: C.done, idle: C.done };
const statusWord = (l: CompareLane): string => (l.status === null ? C.stopped : STATUS_WORD[l.status] ?? C.stopped);

/** A lane's column: what it did, side by side with the others. Missing figures read "Not reported", never 0. */
export function LaneColumn({ run, lane, onKeep, onPick, onDiscard, onTests, onOpen, onSteer, onStop, onPreview, busy }: {
  run: CompareRun; lane: CompareLane; onKeep(): void; onPick?: (() => void) | undefined; onDiscard(): void; onTests(): void; onOpen(): void;
  onSteer?: ((text: string) => void) | undefined; onStop?: (() => void) | undefined; onPreview?: ((url: string) => void) | undefined; busy: boolean;
}) {
  const kept = run.keptLane === lane.n;
  const t = lane.tests;
  const [steer, setSteer] = useState('');
  const statusClass = lane.status === 'needs_you' ? 'text-attn-text' : lane.status === 'error' ? 'text-error' : 'text-muted-foreground';
  const status = lane.queued ? C.queued : lane.halted ? C.stopped : statusWord(lane);
  return (
    <Card size="sm" role="region" data-compare-lane={lane.n} data-lane-state={lane.state} aria-label={C.runLabel(lane.n)} className="flex min-w-64 flex-1 flex-col gap-2 type-ui">
      <header className="flex items-center gap-2">
        <span className="font-medium text-foreground">{C.runLabel(lane.n)}</span>
        <span className="truncate text-xs text-muted-foreground">{lane.kind}{lane.model ? ` · ${lane.model}` : ''}</span>
        <span className="ml-auto flex items-center gap-1">
          {kept ? <Badge>{C.kept}</Badge> : lane.state === 'discarded' ? <Badge>{C.discarded}</Badge> : null}
          <span data-lane-status className={`text-xs ${statusClass}`}>{status}</span>
        </span>
      </header>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Time</dt><dd data-lane-time>{lane.ms === null ? C.notReported : formatDuration(lane.ms)}</dd>
        <dt className="text-muted-foreground">Cost</dt><dd data-lane-cost>{lane.costUsd === null ? C.notReported : `$${lane.costUsd.toFixed(2)}`}</dd>
        {lane.summary ? (<><dt className="text-muted-foreground">{C.summary}</dt><dd data-lane-summary>{lane.summary}</dd></>) : null}
        {run.mode === 'code' ? (
          <>
            <dt className="text-muted-foreground">Changes</dt>
            <dd data-lane-diff>{lane.diff === null ? C.notReported : lane.diff.files === 0 ? C.noChanges : C.filesChanged(lane.diff.files, lane.diff.added, lane.diff.removed)}</dd>
            {lane.diff && lane.diff.files > 0 ? (<><dt className="text-muted-foreground">Diff</dt><dd data-lane-diff-size>{C.diffSize(lane.diff.added, lane.diff.removed)}</dd></>) : null}
            <dt className="text-muted-foreground">Tests</dt>
            <dd data-lane-tests={t.state}>{t.state === 'passed' ? C.testsPassed : t.state === 'failed' ? C.testsFailed : t.state === 'running' ? C.testsRunning : C.testsNone}</dd>
            <dt className="text-muted-foreground">Risks</dt>
            <dd data-lane-risks>{lane.risks.length === 0 ? (lane.diff === null ? C.notReported : TRY_N_WAYS.risk_copy.none) : lane.risks.join('; ')}</dd>
            {lane.branch ? (<><dt className="text-muted-foreground">Branch</dt><dd className="truncate font-mono" title={lane.worktree ?? lane.branch}>{lane.branch}{lane.port ? ` · ${C.portLine(lane.port)}` : ''}</dd></>) : null}
          </>
        ) : null}
      </dl>
      {lane.installError ? <p className="text-xs text-error">{C.installFailed}</p> : null}
      {lane.previewUrl && run.devCommand && lane.port ? <p className="text-xs text-muted-foreground">{C.previewHint(run.devCommand, lane.port)}</p> : null}
      <div data-lane-answer className="max-h-72 min-h-16 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-hover/50 p-2 text-sm text-foreground">
        {lane.answer ?? <span className="text-muted-foreground">{C.noAnswer}</span>}
      </div>
      <footer className="mt-auto flex flex-col gap-1">
        {lane.state === 'active' && !kept && onSteer ? (
          <form className="flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); const text = steer.trim(); if (!text) return; setSteer(''); onSteer(text); }}>
            <Input aria-label={C.steer} value={steer} placeholder={C.steerPlaceholder} onChange={(e) => { setSteer(e.target.value); }} />
            <Button size="sm" variant="quiet" type="submit" disabled={busy || steer.trim() === ''}>{C.steer}</Button>
            {onStop ? <Button size="sm" variant="quiet" type="button" disabled={busy} onClick={onStop}>{C.stopLane}</Button> : null}
          </form>
        ) : null}
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" variant="quiet" onClick={onOpen}>{C.open_chat}</Button>
          {lane.previewUrl && onPreview ? <Button size="sm" variant="quiet" onClick={() => { onPreview(lane.previewUrl!); }}>{C.preview}</Button> : null}
          {run.mode === 'code' && run.testCommand && lane.worktree ? <Button size="sm" variant="quiet" disabled={busy || t.state === 'running'} onClick={onTests}>{C.runTests}</Button> : null}
          {run.keptLane === null && lane.state === 'active' ? <Button size="sm" variant="primary" disabled={busy} onClick={onPick ?? onKeep}>{C.pick}</Button> : null}
          {run.mode === 'code' && lane.worktree && !kept ? <Button size="sm" variant="quiet" disabled={busy} onClick={onDiscard}>{C.discard}</Button> : null}
        </div>
      </footer>
    </Card>
  );
}

function CompareView({ client, id, onBack }: { client: HostClient; id: string; onBack(): void }) {
  const actions = useActions();
  const [run, setRun] = useState<CompareRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const refresh = useCallback(async () => { try { setRun(await client.call('compare.get', { id })); } catch (e) { toast({ title: (e as Error).message, tone: 'error' }); } }, [client, id]);
  useEffect(() => {
    void refresh();
    const t = setInterval(() => { void refresh(); }, TRY_N_WAYS.refreshMs);
    return () => { clearInterval(t); };
  }, [refresh]);
  const act = async (method: 'compare.keep' | 'compare.discard' | 'compare.runTests' | 'compare.pick' | 'compare.stop', n: number, noteText?: string) => {
    setBusy(true);
    try { setRun(await client.call(method, { id, n })); if (noteText) toast({ title: noteText, tone: 'neutral' }); } catch (e) { toast({ title: (e as Error).message, tone: 'error' }); } finally { setBusy(false); }
  };
  const sendNote = async () => {
    if (note.trim() === '') { toast({ title: C.noteEmpty, tone: 'error' }); return; }
    setBusy(true);
    try { setRun(await client.call('compare.note', { id, text: note })); setNote(''); } catch (e) { toast({ title: (e as Error).message, tone: 'error' }); } finally { setBusy(false); }
  };
  const setArchived = async (archived: boolean) => {
    setBusy(true);
    try { setRun(await client.call(archived ? 'compare.archive' : 'compare.keepRun', { id })); } catch (e) { toast({ title: (e as Error).message, tone: 'error' }); } finally { setBusy(false); }
  };
  if (!run) return null;
  return (
    <div data-compare-view className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Button size="sm" variant="ghost" onClick={onBack}>{C.back}</Button>
        <span className="truncate" title={run.task}>{run.task}</span>
        {run.archived ? <Badge>{C.archived}</Badge> : null}
        {run.baseSha ? <span className="font-mono">{C.base(run.baseSha.slice(0, 7))}</span> : null}
        <span className="ml-auto flex items-center gap-1">
          <Button size="sm" variant="quiet" disabled={busy} onClick={() => { void setArchived(!run.archived); }}>{run.archived ? C.keepRun : C.archiveRun}</Button>
          <Button size="sm" variant="ghost" onClick={() => { void refresh(); }}>{C.refresh}</Button>
        </span>
      </div>
      {run.broughtIn ? <p className="text-sm text-foreground">{run.broughtIn}</p> : null}
      <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void sendNote(); }}>
        <Input aria-label={C.noteLabel} value={note} placeholder={C.notePlaceholder} onChange={(e) => { setNote(e.target.value); }} />
        <Button size="sm" variant="secondary" type="submit" disabled={busy}>{C.noteSend}</Button>
      </form>
      <div className="flex min-w-0 gap-2 overflow-x-auto pb-1">
        {run.lanes.map((l) => (
          <LaneColumn key={l.n} run={run} lane={l} busy={busy}
            onKeep={() => { void act('compare.keep', l.n, C.keepNote); }}
            onPick={() => { void act('compare.pick', l.n, C.pickNote); }}
            onDiscard={() => { void act('compare.discard', l.n, C.discardNote); }}
            onTests={() => { void act('compare.runTests', l.n); }}
            onStop={() => { void act('compare.stop', l.n); }}
            onSteer={(text) => { setBusy(true); void client.call('compare.steer', { id, n: l.n, text }).then((next) => { setRun(next); }, (e: unknown) => { toast({ title: (e as Error).message, tone: 'error' }); }).finally(() => { setBusy(false); }); }}
            onPreview={(url) => { void preload().openExternal(url); }}
            onOpen={() => { closeCompare(); void actions.openChat(run.projectId, l.sessionId); }} />
        ))}
      </div>
      <div data-compare-agreement className="grid gap-2 text-sm md:grid-cols-2">
        <div><h3 className="mb-1 group-label text-muted-foreground">{C.agree}</h3>{run.agree.length === 0 ? <p className="text-xs text-muted-foreground">{C.agreeNone}</p> : <ul className="list-disc pl-4">{run.agree.map((s) => <li key={s}>{s}</li>)}</ul>}</div>
        <div><h3 className="mb-1 group-label text-muted-foreground">{C.disagree}</h3><ul className="list-disc pl-4">{run.differ.map((d) => <li key={`${d.n}-${d.text}`}><span className="text-muted-foreground">{C.runLabel(d.n)}: </span>{d.text}</li>)}</ul></div>
      </div>
    </div>
  );
}

function StartForm({ client, projectId, seed, onStarted }: { client: HostClient; projectId: string; seed: string; onStarted(id: string): void }) {
  const profiles = useIdx((s) => s.profiles).filter((p) => !isAntigravity(p));
  const [task, setTask] = useState(seed);
  const [mode, setMode] = useState<'code' | 'research'>('code');
  const [count, setCount] = useState<number>(TRY_N_WAYS.runs.default);
  const [accounts, setAccounts] = useState<string[]>([]);
  const [modelChoice, setModelChoice] = useState<string[]>([]);
  const [models, setModels] = useState<Record<string, Array<{ value: string; displayName: string }>>>({});
  const fetched = useRef(new Set<string>());
  const [install, setInstall] = useState('');
  const [test, setTest] = useState('');
  const [busy, setBusy] = useState(false);
  const pick = (i: number): string => accounts[i] ?? profiles[i % Math.max(1, profiles.length)]?.id ?? '';
  useEffect(() => {
    let live = true;
    for (let i = 0; i < count; i++) {
      const id = pick(i);
      if (!id || fetched.current.has(id)) continue;
      fetched.current.add(id);
      void client.call('account.models', { id }).then((r) => { if (live) setModels((m) => ({ ...m, [id]: r.models ?? [] })); }, () => { if (live) setModels((m) => ({ ...m, [id]: [] })); });
    }
    return () => { live = false; };
  }, [client, count, accounts, profiles]);
  const start = async () => {
    setBusy(true);
    try {
      const run = await client.call('compare.start', {
        projectId, task, mode,
        lanes: Array.from({ length: count }, (_, i) => ({ profileId: pick(i) || undefined, ...(modelChoice[i] ? { model: modelChoice[i] } : {}) })),
        ...(install.trim() ? { installCommand: install } : {}), ...(test.trim() ? { testCommand: test } : {}),
      });
      onStarted(run.id);
    } catch (e) { toast({ title: (e as Error).message, tone: 'error' }); } finally { setBusy(false); }
  };
  return (
    <div data-compare-start className="flex flex-col gap-3 text-sm">
      <p className="text-muted-foreground">{C.intro}</p>
      <label className="flex flex-col gap-1"><span className="text-xs text-muted-foreground">{C.taskLabel}</span>
        <Textarea data-compare-task value={task} maxLength={TRY_N_WAYS.maxTaskChars} onChange={(e) => { setTask(e.target.value); }} placeholder={C.taskPlaceholder} rows={4} /></label>
      <Segmented label="Mode" value={mode} onValueChange={setMode} options={[{ value: 'code', label: C.modeCode }, { value: 'research', label: C.modeResearch }]} />
      <p className="text-xs text-muted-foreground">{mode === 'code' ? C.modeCodeHint : C.modeResearchHint}</p>
      <Segmented label={C.runsLabel} value={String(count)} onValueChange={(v) => { setCount(Number(v)); }}
        options={Array.from({ length: TRY_N_WAYS.runs.max - TRY_N_WAYS.runs.min + 1 }, (_, i) => ({ value: String(TRY_N_WAYS.runs.min + i), label: String(TRY_N_WAYS.runs.min + i) }))} />
      <div className="flex flex-col gap-1.5">
        {Array.from({ length: count }, (_, i) => {
          const accountId = pick(i);
          const list = accountId ? models[accountId] ?? [] : [];
          return (
            <div key={i} className="flex items-center gap-2">
              <span className="w-16 shrink-0 text-xs text-muted-foreground">{C.runLabel(i + 1)}</span>
              <Select testId={`compare-account-${i + 1}`} label={`${C.runLabel(i + 1)} account`} className="min-w-0 flex-1" value={accountId || null} emptyText="No accounts"
                onValueChange={(id) => { const next = [...accounts]; next[i] = id; setAccounts(next); }}
                options={profiles.map((p) => ({ id: p.id, label: `${p.label} (${p.provider})` }))} />
              <Select testId={`compare-model-${i + 1}`} label={`${C.runLabel(i + 1)} ${C.modelLabel}`} className="min-w-0 flex-1" value={modelChoice[i] || 'account-default'} emptyText={C.modelDefault}
                onValueChange={(id) => { const next = [...modelChoice]; next[i] = id === 'account-default' ? '' : id; setModelChoice(next); }}
                options={[{ id: 'account-default', label: C.modelDefault }, ...list.map((m) => ({ id: m.value, label: m.displayName || m.value }))]} />
            </div>
          );
        })}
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
  const [runs, setRuns] = useState<Array<{ id: string; task: string; mode: string; lanes: number; keptLane: number | null; archived?: boolean | undefined }>>([]);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(() => { void client.call('compare.list', { projectId, includeArchived: true }).then((r) => { setRuns(r?.runs ?? []); }, () => undefined); }, [client, projectId]);
  useEffect(() => { load(); }, [load]);
  const clean = async () => {
    try {
      const r = await client.call('compare.cleanup', {});
      setNote(r.copies === 0 && r.branches === 0 ? C.nothingToClean : C.cleaned(r.copies, r.branches));
      load();
    } catch (e) { toast({ title: (e as Error).message, tone: 'error' }); }
  };
  return (
    <div data-compare-list className="mt-4 flex flex-col gap-1 border-t border-border pt-3">
      <div className="flex items-center gap-2">
        <h3 className="group-label text-muted-foreground">{C.list}</h3>
        <Button size="sm" variant="quiet" className="ml-auto" onClick={() => { void clean(); }}>{C.cleanUp}</Button>
      </div>
      <p className="text-xs text-muted-foreground">{C.ageNote(TRY_N_WAYS.cleanup.keepRuns)}</p>
      {note ? <p className="text-xs text-foreground">{note}</p> : null}
      {runs.length === 0 ? <p className="text-xs text-muted-foreground">{C.none}</p> : runs.map((r) => (
        <Row key={r.id} title={r.task} meta={`${r.lanes} · ${r.mode}${r.archived ? ` · ${C.archived}` : ''}`} onClick={() => { onOpen(r.id); }} controlProps={{ 'data-compare-run': r.id }} />
      ))}
    </div>
  );
}

/** Mounted once per window (App). Shows nothing unless opened, and nothing at all while the Labs switch is Off. */
export function CompareDialogHost() {
  const { projectId, rev, seed } = useCompareOpen();
  const client = useClient();
  const lab = useLab(TRY_N_WAYS.labId);
  const [runId, setRunId] = useState<string | null>(null);
  useEffect(() => { setRunId(null); }, [rev]);
  if (!lab.allows({ projectId })) return null;
  return (
    <Dialog open={projectId !== null} onOpenChange={(o) => { if (!o) closeCompare(); }} title={C.title} size="settings">
      {projectId !== null ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4">
          {runId ? <CompareView client={client} id={runId} onBack={() => { setRunId(null); }} />
            : (<><StartForm key={rev} client={client} projectId={projectId} seed={seed} onStarted={setRunId} /><RunList client={client} projectId={projectId} onOpen={setRunId} /></>)}
        </div>
      ) : null}
    </Dialog>
  );
}
