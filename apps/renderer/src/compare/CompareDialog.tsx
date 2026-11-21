import { AGENT_CHOICE_LABEL, CLI_CHIP, type AgentChoice } from '#config';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { ChevronDown } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CompareLane, CompareRun, HostClient, ModelInfo, Profile } from '../host/rpc';
import { cn } from '../lib/cn';
import { formatDuration } from '../lib/format';
import { agentGroups, chipNameOf, menuFor, providerOf, rowsOf } from '../composer/switcher/switcherModel';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { isAntigravity, kindInfo } from '../store/profiles';
import { Badge, Button, Card, Dialog, DialogFooter, DropdownMenu, Fold, Input, Textarea, type MenuEntry } from '../ui';
import { BrandIcon } from '../ui/BrandIcon';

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

const TOOL_WORD = /\bgit\b|\bcommits?\b/i;
function plain(message: string): string {
  const t = message.trim();
  if (t === '' || TOOL_WORD.test(t)) return C.startFailed;
  return t;
}

interface LanePick { profileId: string; model: string }

function defaultLanes(profiles: readonly Profile[]): LanePick[] {
  const list = profiles.filter((p) => !isAntigravity(p));
  const picked: Profile[] = [];
  const seen = new Set<string>();
  for (const p of list) {
    const agent = kindInfo(p).agent;
    if (seen.has(agent)) continue;
    seen.add(agent);
    picked.push(p);
    if (picked.length >= TRY_N_WAYS.runs.default) break;
  }
  let i = 0;
  while (picked.length < TRY_N_WAYS.runs.default && list.length > 0) {
    const unused = list.find((p) => !picked.includes(p));
    picked.push(unused ?? list[i % list.length]!);
    i += 1;
    if (i > list.length + TRY_N_WAYS.runs.default) break;
  }
  const out: LanePick[] = [];
  for (let k = 0; k < TRY_N_WAYS.runs.default; k++) out.push({ profileId: picked[k]?.id ?? '', model: '' });
  return out;
}

function nextLane(rows: readonly LanePick[], profiles: readonly Profile[]): LanePick {
  const list = profiles.filter((p) => !isAntigravity(p));
  const used = new Set(rows.map((r) => r.profileId));
  const usedAgents = new Set(list.filter((p) => used.has(p.id)).map((p) => kindInfo(p).agent));
  const fresh = list.find((p) => !usedAgents.has(kindInfo(p).agent)) ?? list.find((p) => !used.has(p.id)) ?? list[rows.length % Math.max(1, list.length)];
  return { profileId: fresh?.id ?? '', model: '' };
}

function AgentMark({ agent, className }: { agent: AgentChoice; className?: string | undefined }) {
  if (agent === 'acp') {
    return <span aria-hidden className={cn('inline-flex size-4 shrink-0 items-center justify-center text-[10px] font-medium leading-none text-muted-foreground', className)}>Aa</span>;
  }
  return <BrandIcon id={agent} size="icon" {...(className ? { className } : {})} />;
}

function AgentRow({ profiles, models, pick, onPick, onRemove, canRemove }: {
  profiles: readonly Profile[]; models: Record<string, ModelInfo[]>; pick: LanePick;
  onPick(next: LanePick): void; onRemove(): void; canRemove: boolean;
}) {
  const profile = profiles.find((p) => p.id === pick.profileId);
  const agent = profile ? kindInfo(profile).agent : 'claude';
  const agentName = profile ? AGENT_CHOICE_LABEL[agent] : 'Agent';
  const list = profile ? models[profile.id] ?? [] : [];
  const menu = menuFor({ provider: profile ? providerOf(profile) : 'claude', agent }, list);
  const label = profile ? chipNameOf({ current: pick.model === '' ? null : pick.model, menu, models: list, agentName }) : agentName;
  const groups = agentGroups(profiles, {}, [], 0, () => '');
  const entries: MenuEntry[] = [];
  for (const g of groups) {
    const multi = g.accounts.length > 1;
    for (const a of g.accounts) {
      const accountModels = models[a.id] ?? [];
      const accountMenu = menuFor(a, accountModels);
      entries.push({ kind: 'label', id: `h-${a.id}`, label: multi ? CLI_CHIP.label(g.name, a.label) : g.name });
      for (const r of rowsOf(a, accountMenu)) {
        entries.push({
          kind: 'item', id: `${pick.profileId}:${r.key}`, label: r.label,
          checked: a.id === pick.profileId && (r.auto ? pick.model === '' : r.value === pick.model),
          glyph: <AgentMark agent={a.agent} />,
          onSelect: () => onPick({ profileId: a.id, model: r.auto ? '' : r.value }),
        });
      }
    }
  }
  return (
    <div className="flex items-center gap-1 px-2">
      <DropdownMenu label="Model" side="bottom" shape="model" entries={entries} trigger={(p) => (
        <Button {...p} variant="ghost" size="sm" aria-label={`Model: ${label}`} data-compare-agent className="min-w-0 max-w-full shrink gap-2 border-0 font-normal text-muted-foreground shadow-none">
          <AgentMark agent={agent} className="shrink-0" />
          <span data-picker-label className="min-w-14 max-w-56 shrink truncate font-medium text-foreground">{label}</span>
          <ChevronDown className="shrink-0" />
        </Button>
      )} />
      {canRemove ? <Button variant="ghost" size="xs" aria-label={C.removeRun} onClick={onRemove} className="shrink-0 text-muted-foreground">✕</Button> : null}
    </div>
  );
}

function StartForm({ client, projectId, seed, onCancel, onStarted }: { client: HostClient; projectId: string; seed: string; onCancel(): void; onStarted(): void }) {
  const all = useIdx((s) => s.profiles);
  const profiles = useMemo(() => all.filter((p) => !isAntigravity(p)), [all]);
  const [task, setTask] = useState(seed);
  const [rows, setRows] = useState<LanePick[]>(() => defaultLanes(profiles));
  const filled = useRef(profiles.length > 0);
  const [models, setModels] = useState<Record<string, ModelInfo[]>>({});
  const [copies, setCopies] = useState<boolean | null>(null);
  const [setup, setSetup] = useState('');
  const [check, setCheck] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const quoted = seed.trim() !== '';
  useEffect(() => {
    if (filled.current || profiles.length === 0) return;
    filled.current = true;
    setRows(defaultLanes(profiles));
  }, [profiles]);
  useEffect(() => {
    let live = true;
    void client.call('compare.canCopy', { projectId }).then((r) => { if (live) setCopies(r.copies); }, () => { if (live) setCopies(false); });
    return () => { live = false; };
  }, [client, projectId]);
  useEffect(() => {
    let live = true;
    for (const p of profiles) {
      void client.call('account.models', { id: p.id }).then((r) => { if (live) setModels((m) => ({ ...m, [p.id]: r.models ?? [] })); }, () => { if (live) setModels((m) => ({ ...m, [p.id]: [] })); });
    }
    return () => { live = false; };
  }, [client, profiles]);
  const start = async () => {
    setError(null);
    setBusy(true);
    try {
      await client.call('compare.start', {
        projectId, task, mode: 'code',
        lanes: rows.map((r) => ({ ...(r.profileId ? { profileId: r.profileId } : {}), ...(r.model ? { model: r.model } : {}) })),
        ...(setup.trim() ? { installCommand: setup.trim() } : {}),
        ...(check.trim() ? { testCommand: check.trim() } : {}),
      });
      onStarted();
    } catch (e) {
      setError(plain((e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  const ready = task.trim() !== '' && profiles.length > 0 && rows.every((r) => r.profileId !== '');
  return (
    <form className="flex flex-col gap-3 pt-3" onSubmit={(e) => { e.preventDefault(); if (ready && !busy) void start(); }}>
      <div className={quoted ? 'prose-idx px-4' : 'px-4'}>
        {quoted ? (
          <blockquote>
            <Textarea aria-label={C.taskLabel} data-compare-task value={task} rows={3} maxLength={TRY_N_WAYS.maxTaskChars} onChange={(e) => { setTask(e.target.value); }} className="border-0 bg-transparent p-0 text-foreground shadow-none" />
          </blockquote>
        ) : (
          <Textarea aria-label={C.taskLabel} data-compare-task value={task} rows={3} maxLength={TRY_N_WAYS.maxTaskChars} placeholder={C.taskPlaceholder} onChange={(e) => { setTask(e.target.value); }} className="min-h-[calc(3lh+1rem)] [field-sizing:fixed]" />
        )}
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="px-4 text-sm font-medium text-foreground">{C.agents}</h3>
        {rows.map((row, i) => (
          <AgentRow key={i} profiles={profiles} models={models} pick={row} canRemove={rows.length > TRY_N_WAYS.runs.min}
            onPick={(next) => { setRows((cur) => cur.map((r, j) => j === i ? next : r)); }}
            onRemove={() => { setRows((cur) => cur.filter((_, j) => j !== i)); }} />
        ))}
        {rows.length < TRY_N_WAYS.runs.max && profiles.length > 0 ? (
          <Button type="button" variant="ghost" size="sm" className="ml-2 w-fit text-muted-foreground" onClick={() => { setRows((cur) => [...cur, nextLane(cur, profiles)]); }}>{C.addAnother}</Button>
        ) : null}
      </div>
      {copies === null ? null : <p data-compare-line className="px-4 text-sm text-muted-foreground">{copies ? C.copiesLine : C.answersLine}</p>}
      <div className="px-4">
        <Fold label={C.options}>
          <div className="flex flex-col gap-3 pt-2">
            <label className="flex flex-col gap-1">
              <span className="text-sm text-foreground">{C.setupLabel}</span>
              <Input aria-label={C.setupLabel} value={setup} maxLength={TRY_N_WAYS.command.maxChars} onChange={(e) => { setSetup(e.target.value); }} />
              <span className="text-sm text-muted-foreground">{C.setupHint}</span>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm text-foreground">{C.checkLabel}</span>
              <Input aria-label={C.checkLabel} value={check} maxLength={TRY_N_WAYS.command.maxChars} onChange={(e) => { setCheck(e.target.value); }} />
              <span className="text-sm text-muted-foreground">{C.checkHint}</span>
            </label>
          </div>
        </Fold>
      </div>
      {error ? <p data-compare-error role="alert" className="px-4 text-sm text-danger-text">{error}</p> : null}
      <DialogFooter className="justify-between">
        <p className="text-sm text-muted-foreground">{C.usage(rows.length)}</p>
        <div className="flex items-center gap-2">
          <Button type="button" variant="secondary" onClick={onCancel}>{C.cancel}</Button>
          <Button type="submit" disabled={busy || !ready}>{C.start(rows.length)}</Button>
        </div>
      </DialogFooter>
    </form>
  );
}

/** Mounted once per window. Shows nothing unless opened, and nothing while the switch is off. */
export function CompareDialogHost() {
  const { projectId, rev, seed } = useCompareOpen();
  const client = useClient();
  const actions = useActions();
  const lab = useLab(TRY_N_WAYS.labId);
  if (!lab.allows({ projectId })) return null;
  return (
    <Dialog open={projectId !== null} onOpenChange={(o) => { if (!o) closeCompare(); }} title={C.title} description={C.intro}>
      {projectId !== null ? (
        <StartForm key={rev} client={client} projectId={projectId} seed={seed} onCancel={closeCompare} onStarted={() => { closeCompare(); actions.openPanel('agents'); }} />
      ) : null}
    </Dialog>
  );
}
