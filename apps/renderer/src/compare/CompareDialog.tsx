import { AGENT_CHOICE_LABEL, agentAccountName, type AgentChoice } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import { ChevronDown, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CompareRun, HostClient, ModelInfo, Profile } from '../host/rpc';
import { cn } from '../lib/cn';
import { agentGroups, chipNameOf, menuFor, providerOf, rowsOf } from '../composer/switcher/switcherModel';
import { useClient, useIdx, useIdxStore } from '../store/context';
import { loadMessages, loadSessions } from '../store/hydrate';
import { useLab } from '../store/labs';
import { isAntigravity, kindInfo } from '../store/profiles';
import { Button, Dialog, DialogFooter, DropdownMenu, Fold, IconButton, Input, Textarea, type MenuEntry } from '../ui';
import { BrandIcon } from '../ui/BrandIcon';
import { noteStarted } from './tryHide';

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
    return <span aria-hidden className={cn('inline-flex size-4 shrink-0 items-center justify-center type-caption text-muted-foreground', className)}>Aa</span>;
  }
  return <BrandIcon id={agent} size="icon" {...(className ? { className } : {})} />;
}

function laneLabel(profiles: readonly Profile[], models: Record<string, ModelInfo[]>, pick: LanePick): string {
  const profile = profiles.find((p) => p.id === pick.profileId);
  const agent = profile ? kindInfo(profile).agent : 'claude';
  const agentName = profile ? AGENT_CHOICE_LABEL[agent] : 'Agent';
  const list = profile ? models[profile.id] ?? [] : [];
  const menu = menuFor({ provider: profile ? providerOf(profile) : 'claude', agent }, list);
  if (!profile) return agentName;
  const name = chipNameOf({ current: pick.model === '' ? null : pick.model, menu, models: list, agentName });
  // ticket 1804: the toolbar chip says a neutral word when the model is not read yet because the toolbar names the agent; here the rows are
  // the only place that tells the lanes apart, so an unread model is named by its agent.
  return name === COMPOSER_PICKERS.copy.modelUnreadWord ? agentName : name;
}

function AgentRow({ profiles, models, pick, onPick, onRemove, canRemove }: {
  profiles: readonly Profile[]; models: Record<string, ModelInfo[]>; pick: LanePick;
  onPick(next: LanePick): void; onRemove(): void; canRemove: boolean;
}) {
  const profile = profiles.find((p) => p.id === pick.profileId);
  const agent = profile ? kindInfo(profile).agent : 'claude';
  const label = laneLabel(profiles, models, pick);
  const groups = agentGroups(profiles, {}, [], 0, () => '');
  const entries: MenuEntry[] = [];
  for (const g of groups) {
    const multi = g.accounts.length > 1;
    for (const a of g.accounts) {
      const accountModels = models[a.id] ?? [];
      const accountMenu = menuFor(a, accountModels);
      entries.push({ kind: 'label', id: `h-${a.id}`, label: multi ? agentAccountName(g.name, a.label, ' \u00b7 ') : g.name });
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
        <Button look="text" {...p} variant="ghost" size="sm" aria-label={`Model: ${label}`} data-compare-agent className="min-w-0 max-w-full shrink gap-2 border-0 text-muted-foreground shadow-none">
          <AgentMark agent={agent} className="shrink-0" />
          <span data-picker-label className="min-w-14 max-w-56 shrink truncate font-medium text-foreground">{label}</span>
          <ChevronDown className="shrink-0" />
        </Button>
      )} />
      {canRemove ? <IconButton label={C.removeRun} size="xs" variant="quiet" onClick={onRemove} className="shrink-0"><X aria-hidden /></IconButton> : null}
    </div>
  );
}

function StartForm({ client, projectId, seed, onCancel, onStarted }: { client: HostClient; projectId: string; seed: string; onCancel(): void; onStarted(run: CompareRun): void }) {
  const all = useIdx((s) => s.profiles);
  const sourceId = useIdx((s) => (s.activeProjectId === projectId ? s.activeSessionByProject[projectId] : undefined));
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
      const run = await client.call('compare.start', {
        projectId, task, mode: 'code',
        ...(sourceId ? { sourceSessionId: sourceId } : {}),
        lanes: rows.map((r) => {
          const label = laneLabel(profiles, models, r).slice(0, 200);
          return { ...(r.profileId ? { profileId: r.profileId } : {}), ...(r.model ? { model: r.model } : {}), ...(label ? { label } : {}) };
        }),
        ...(setup.trim() ? { installCommand: setup.trim() } : {}),
        ...(check.trim() ? { testCommand: check.trim() } : {}),
      });
      noteStarted({
        id: run.id,
        projectId: run.projectId,
        task: run.task,
        lanes: run.lanes,
        keptLane: run.keptLane,
        ...(run.archived === undefined ? {} : { archived: run.archived }),
      }, { projectId, task, lanes: rows.length });
      onStarted(run);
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
            <Textarea aria-label={C.taskLabel} data-compare-task value={task} rows={3} maxLength={TRY_N_WAYS.maxTaskChars} onChange={(e) => { setTask(e.target.value); }} className="border-0 p-0 text-foreground shadow-none" />
          </blockquote>
        ) : (
          <Textarea aria-label={C.taskLabel} data-compare-task value={task} rows={3} maxLength={TRY_N_WAYS.maxTaskChars} placeholder={C.taskPlaceholder} onChange={(e) => { setTask(e.target.value); }} className="min-h-[calc(3lh+1rem)] [field-sizing:fixed]" />
        )}
      </div>
      <div className="flex flex-col gap-1">
        <h3 className="header-title px-4">{C.agents}</h3>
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
          <Button variant="primary" type="submit" disabled={busy || !ready}>{C.start(rows.length)}</Button>
        </div>
      </DialogFooter>
    </form>
  );
}

/** Mounted once per window. Shows nothing unless opened, and nothing while the switch is off. */
export function CompareDialogHost() {
  const { projectId, rev, seed } = useCompareOpen();
  const client = useClient();
  const store = useIdxStore();
  const lab = useLab(TRY_N_WAYS.labId);
  if (!lab.allows({ projectId })) return null;
  return (
    <Dialog open={projectId !== null} onOpenChange={(o) => { if (!o) closeCompare(); }} title={C.title} description={C.intro}>
      {projectId !== null ? (
        <StartForm key={rev} client={client} projectId={projectId} seed={seed} onCancel={closeCompare} onStarted={(run) => {
          closeCompare();
          const id = run.projectId || projectId;
          store.setState({ view: 'chat', activeProjectId: id });
          if (!store.getState().sessionsLoad[id]) void loadSessions(client, store, id);
          for (const lane of run.lanes ?? []) if (lane.sessionId) void loadMessages(client, store, lane.sessionId);
        }} />
      ) : null}
    </Dialog>
  );
}
