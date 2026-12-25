import { WAITING_FOR_ROOM } from '@idx/protocol/config-orchestration';
import { type AgentChoice, CLI_MARK, MODELS, PERMISSION_MODES, SCHEDULED_WORK } from '#config';
import { plainNext } from '../lib/format';
import {
  SCHEDULES, cadenceError, describeCadence, formatOnce, oncePresets, parseOnce, scheduleTitle,
  type ScheduleCadence,
} from '@idx/protocol/config-schedules';
import type { PermissionMode, ScheduleDraft, ScheduleItem, ScheduleRunState, SchedulesSnapshot, SessionKind } from '@idx/protocol/schemas';
import { useCallback, useEffect, useId, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { errorMessage, useAsync } from '../lib/useAsync';
import { useNow } from '../lib/useNow';
import { jobLine } from '../chat/ScheduledWork';
import { placeOf, projectLabel, sessionLabel } from '../store/selectors';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx } from '../store/context';
import { usePageColumn } from '../shell/pageFrame';
import { Button, Card, Check, Dialog, DialogFooter, EmptyState, Field, Input, Notice, PageHeader, Row, Segmented, Select, SkeletonList, Textarea } from '../ui';
import { useCatchUp } from '../store/resync';
import { newChatAccount } from '../store/profiles';
import { usePrefs } from '../theme/prefs';

const C = SCHEDULES.copy;

type Shape = 'one' | 'try' | 'lead';
type CadenceKind = ScheduleCadence['kind'];
type AgentKind = keyof typeof MODELS.providerLabel;

interface Form {
  prompt: string;
  projectId: string;
  kind: SessionKind;
  profileId: string;
  permissionMode: PermissionMode;
  allowWithoutAsking: boolean;
  cadenceKind: CadenceKind;
  hour: number;
  minute: number;
  every: number;
  onceText: string;
  cron: string;
  where: 'new' | 'same';
  skipIfRunning: boolean;
  stopAfter: string;
  pauseNearLimit: boolean;
  catchUp: boolean;
  shape: Shape;
  tryCount: number;
  workerCount: number;
}

const AGENTS = Object.keys(MODELS.providerLabel) as AgentKind[];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function blank(projectId: string, profileId: string, kind: SessionKind = 'claude', permissionMode: PermissionMode = 'ask'): Form {
  return {
    prompt: '', projectId, kind, profileId, permissionMode, allowWithoutAsking: false,
    cadenceKind: 'daily', hour: 9, minute: 0, every: 1, onceText: '', cron: '', where: 'new',
    skipIfRunning: true, stopAfter: '', pauseNearLimit: true, catchUp: true, shape: 'one',
    tryCount: SCHEDULES.tryCount.min, workerCount: SCHEDULES.workerCount.min,
  };
}

function formFrom(item: ScheduleItem): Form {
  const c = item.cadence;
  return {
    prompt: item.prompt,
    projectId: item.projectId,
    kind: item.kind,
    profileId: item.profileId,
    permissionMode: item.permissionMode,
    allowWithoutAsking: item.allowWithoutAsking,
    cadenceKind: c.kind,
    hour: c.kind === 'daily' || c.kind === 'weekdays' ? c.hour : 9,
    minute: c.kind === 'daily' || c.kind === 'weekdays' ? c.minute : 0,
    every: c.kind === 'hours' ? c.every : 1,
    onceText: c.kind === 'once' ? formatOnce(c.at) : '',
    cron: c.kind === 'cron' ? c.expr : '',
    where: item.where,
    skipIfRunning: item.skipIfRunning,
    stopAfter: item.stopAfterMinutes === null ? '' : String(item.stopAfterMinutes),
    pauseNearLimit: item.pauseNearLimit,
    catchUp: item.catchUp,
    shape: item.shape,
    tryCount: item.tryCount ?? SCHEDULES.tryCount.min,
    workerCount: item.workerCount ?? SCHEDULES.workerCount.min,
  };
}

function cadenceOf(form: Form): ScheduleCadence {
  if (form.cadenceKind === 'daily') return { kind: 'daily', hour: form.hour, minute: form.minute };
  if (form.cadenceKind === 'weekdays') return { kind: 'weekdays', hour: form.hour, minute: form.minute };
  if (form.cadenceKind === 'hours') return { kind: 'hours', every: form.every };
  if (form.cadenceKind === 'once') return { kind: 'once', at: parseOnce(form.onceText) ?? Number.NaN };
  return { kind: 'cron', expr: form.cron.trim() };
}

function stopMinutes(text: string): number | null | 'bad' {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d+$/.test(t)) return 'bad';
  const n = Number(t);
  if (n < SCHEDULES.stopAfter.min || n > SCHEDULES.stopAfter.max) return 'bad';
  return n;
}

function stateClass(state: ScheduleRunState): string {
  if (state === 'failed') return 'text-danger-text';
  if (state === 'needs_you') return 'text-attn-text';
  return 'text-muted-foreground';
}

/** Where and on what it runs, when it runs next and how the last run ended. */
function rowLine(item: ScheduleItem, project: string, last: ScheduleRunState | undefined): string {
  const when = describeCadence(item.cadence);
  const next = item.nextAt === null ? C.notScheduled : item.paused || item.waitingChat || item.cadence.kind === 'once' ? null : C.next(plainNext(item.nextAt));
  return [project, CLI_MARK.names[item.kind as AgentChoice], when, next, last ? C.last(C.states[last]) : null].filter(Boolean).join(' · ');
}

function CheckLine({ label, checked, onChange, testId }: { label: string; checked: boolean; onChange: (v: boolean) => void; testId?: string }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <Check id={id} checked={checked} data-testid={testId} onChange={(e) => onChange(e.target.checked)} />
      <label htmlFor={id} className="type-ui text-foreground">{label}</label>
    </div>
  );
}

/**
 * A prompt on a cadence. The host starts it while the app is open. Results open as chats.
 */
export function ScheduledPage() {
  const { ref: columnRef, max } = usePageColumn<HTMLDivElement>();
  const client = useClient();
  const actions = useActions();
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const profiles = useIdx((s) => s.profiles);
  const frontProject = useIdx((s) => s.activeProjectId);
  const [snap, setSnap] = useState<SchedulesSnapshot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [form, setForm] = useState<Form>(() => blank('', ''));
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const reload = useCallback(async () => {
    try {
      const next = await client.call('schedules.list', {});
      if (!next?.items || !next.runs) { setProblem(C.unavailable); return; }
      setProblem(null);
      setSnap(next);
    } catch (e) {
      setProblem(errorMessage(e));
    }
  }, [client]);
  useCatchUp('schedules', reload);
  // ticket 1950: the jobs agents set up inside chats are listed here too, so no repeating prompt is only visible in its own chat.
  const now = useNow(SCHEDULED_WORK.clockTickMs);
  const fromChats = useAsync(() => client.call('schedule.list', {}), [client, now]).data?.items ?? [];

  useEffect(() => {
    let live = true;
    const load = () => { if (live) void reload(); };
    load();
    const timer = setInterval(load, SCHEDULES.pollMs);
    return () => { live = false; clearInterval(timer); };
  }, [reload]);

  useEffect(() => {
    if (dirty || selected === null || selected === 'new') return;
    const item = snap?.items.find((i) => i.id === selected);
    if (item) setForm(formFrom(item));
  }, [selected, snap, dirty]);

  const listed = Object.values(projects).filter((p) => !p.archived).sort((a, b) => a.name.localeCompare(b.name));
  const accounts = profiles.filter((p) => p.provider === form.kind);
  const saved = selected !== null && selected !== 'new' ? snap?.items.find((i) => i.id === selected) : undefined;
  const runs = saved ? snap?.runs.filter((r) => r.scheduleId === saved.id) ?? [] : [];
  const cadence = cadenceOf(form);
  const cadenceWhy = cadenceError(cadence, Date.now());
  const stop = stopMinutes(form.stopAfter);
  const forced = form.shape !== 'one';
  const canSave = form.prompt.trim().length > 0
    && listed.some((p) => p.id === form.projectId)
    && accounts.some((p) => p.id === form.profileId)
    && cadenceWhy === null
    && stop !== 'bad'
    && (form.permissionMode !== 'bypass' || form.allowWithoutAsking)
    && !busy;

  const patch = (part: Partial<Form>): void => { setDirty(true); setForm((f) => ({ ...f, ...part })); };

  const startNew = (): void => {
    // Ticket 1916: start from the project in front and what a new chat there would use; "ask" alone stalls an unattended run.
    const projectId = listed.find((p) => p.id === frontProject)?.id ?? listed[0]?.id ?? '';
    const account = profiles.find((p) => p.id === newChatAccount(profiles, projectId || null).id);
    const prefs = usePrefs.getState();
    setSelected('new');
    setDirty(false);
    setError(null);
    setForm(blank(projectId, account?.id ?? '', account?.provider, prefs.alwaysBypass ? 'bypass' : prefs.defaultMode));
  };

  const pick = (id: string): void => {
    setSelected(id);
    setDirty(false);
    setError(null);
    const item = snap?.items.find((i) => i.id === id);
    if (item) setForm(formFrom(item));
  };

  const save = async (): Promise<void> => {
    if (!canSave) return;
    const where = forced ? 'new' : form.where;
    const draft: ScheduleDraft = {
      ...(saved ? { id: saved.id } : {}),
      projectId: form.projectId,
      prompt: form.prompt.trim(),
      kind: form.kind,
      profileId: form.profileId,
      permissionMode: form.permissionMode,
      ...(form.permissionMode === 'bypass' ? { allowWithoutAsking: true } : {}),
      cadence,
      where,
      skipIfRunning: form.skipIfRunning,
      stopAfterMinutes: stop,
      pauseNearLimit: form.pauseNearLimit,
      catchUp: form.catchUp,
      shape: form.shape,
      ...(form.shape === 'try' ? { tryCount: form.tryCount } : {}),
      ...(form.shape === 'lead' ? { workerCount: form.workerCount } : {}),
    };
    setBusy(true);
    setError(null);
    try {
      const item = await client.call('schedules.save', draft);
      if (!item?.id) { setError(C.unavailable); return; }
      setSnap((s) => {
        const base = s ?? { items: [], runs: [], tryN: false, lead: false };
        const items = base.items.some((i) => i.id === item.id) ? base.items.map((i) => (i.id === item.id ? item : i)) : [...base.items, item];
        return { ...base, items };
      });
      setSelected(item.id);
      setDirty(false);
      setForm(formFrom(item));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const runNow = async (): Promise<void> => {
    if (!saved) return;
    setBusy(true);
    setError(null);
    try {
      await client.call('schedules.runNow', { id: saved.id });
      await reload();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const togglePause = async (): Promise<void> => {
    if (!saved) return;
    setBusy(true);
    setError(null);
    try {
      const item = await client.call('schedules.setPaused', { id: saved.id, paused: !saved.paused });
      if (item?.id) setSnap((s) => s ? { ...s, items: s.items.map((i) => (i.id === item.id ? item : i)) } : s);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (): Promise<void> => {
    if (!saved) return;
    setBusy(true);
    setError(null);
    try {
      await client.call('schedules.remove', { id: saved.id });
      setSnap((s) => s ? { ...s, items: s.items.filter((i) => i.id !== saved.id), runs: s.runs.filter((r) => r.scheduleId !== saved.id) } : s);
      setSelected(null);
      setConfirmDelete(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const minutes = (SCHEDULES.minuteSteps as readonly number[]).includes(form.minute)
    ? SCHEDULES.minuteSteps
    : [...SCHEDULES.minuteSteps, form.minute].sort((a, b) => a - b);
  const shapes: { value: Shape; label: string }[] = [
    { value: 'one', label: C.one },
    ...(snap?.tryN || form.shape === 'try' ? [{ value: 'try' as const, label: C.try }] : []),
    ...(snap?.lead || form.shape === 'lead' ? [{ value: 'lead' as const, label: C.lead }] : []),
  ];
  const showEditor = selected === 'new' || saved !== undefined;

  return (
    <div ref={columnRef} data-testid="scheduled-page" data-page-column style={{ maxWidth: max }} className="mx-auto flex h-0 min-h-0 w-full flex-1 flex-col gap-4 px-page-gutter pt-8 pb-4">
      <PageHeader testId="scheduled-header" title={C.title} description={C.subtitle}
        actions={snap && (snap.items.length > 0 || fromChats.length > 0) ? <Button variant={showEditor ? 'secondary' : 'primary'} data-testid="schedule-new" onClick={startNew}>{C.new}</Button> : null} />
      {problem ? <Notice variant="error" title={C.loadFailed} action={<Button size="sm" variant="secondary" onClick={() => void reload()}>{C.tryAgain}</Button>}>{problem}</Notice> : null}
      {/* ticket 1350: nothing yet is one kit empty state across the card (not a line in each pane), with the one action that fills it. */}
      {!snap && problem ? null : snap && snap.items.length === 0 && fromChats.length === 0 && !showEditor ? (
        <EmptyState variant="page" testId="scheduled-empty" icon={CalendarClock} title={C.empty} description={C.emptyHint} action={<Button variant="primary" size="sm" onClick={startNew}>{C.new}</Button>} />
      ) : (
      <Card variant="plain" padded={false} className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex w-80 shrink-0 flex-col overflow-y-auto border-r border-border">
          {!snap && !problem ? <div className="p-2"><SkeletonList rows={4} rowClassName="h-10" label={C.loading} /></div> : null}
          {snap?.items.map((item) => (
            <Row
              key={item.id}
              variant="selectable"
              size="lg"
              title={scheduleTitle(item.prompt)}
              description={rowLine(item, placeOf(projects[item.projectId]), snap.runs.find((r) => r.scheduleId === item.id)?.state)}
              meta={item.needsYou ? <span className="text-attn-text">{C.needsYou}</span> : item.paused ? <span>{C.paused}</span> : item.waitingRoom ? <span>{WAITING_FOR_ROOM}</span> : item.waitingChat ? <span>{C.waitingChat}</span> : undefined}
              selected={selected === item.id}
              testId={`schedule-row-${item.id}`}
              onClick={() => pick(item.id)}
            />
          ))}
          {fromChats.length > 0 ? <h2 className="px-3 pt-3 pb-1 group-label text-muted-foreground">{SCHEDULED_WORK.copy.fromChats}</h2> : null}
          {fromChats.map(({ sessionId, projectId, job }) => {
            const chat = sessions[sessionId];
            const project = projects[projectId];
            return (
              <Row
                key={`${sessionId}:${job.key}`}
                variant="selectable"
                size="lg"
                title={scheduleTitle(job.prompt)}
                description={[project ? projectLabel(project) : null, chat ? sessionLabel(chat) : null, jobLine(job, now)].filter(Boolean).join(' · ')}
                testId={`schedule-chat-job-${job.key}`}
                onClick={() => void actions.openChat(projectId, sessionId)}
              />
            );
          })}
        </div>
        <div className="min-w-0 flex-1 overflow-y-auto p-4">
          {!showEditor ? (
            snap ? <p className="type-ui text-muted-foreground">{C.pick}</p> : null
          ) : (
            <div className="flex max-w-3xl flex-col gap-4">
              {saved ? (
                <section className="flex flex-col gap-1 border-b border-border pb-2">
                  <h2 className="header-title">{C.runs}</h2>
                  {runs.length === 0 ? <p className="type-meta text-muted-foreground">{C.noRuns}</p> : null}
                  {runs.slice(0, SCHEDULES.runsShown).map((run) => (
                    <div key={run.id} className="flex flex-col gap-1 border-t border-border py-2">
                      <div className="flex items-baseline gap-2">
                        <span className={cn('type-ui', stateClass(run.state))}>{C.states[run.state]}</span>
                        <span className="type-meta tabular-nums text-muted-foreground">{formatOnce(run.startedAt)}</span>
                      </div>
                      {run.reason ? <p className="type-meta text-muted-foreground">{run.reason}</p> : null}
                      {run.sessionIds.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                          {run.sessionIds.map((id, i) => (
                            <Button key={id} variant="quiet" size="sm" data-testid={i === 0 ? 'schedule-open-chat' : `schedule-open-chat-${i + 1}`} onClick={() => actions.selectSession(saved.projectId, id)}>
                              {run.sessionIds.length === 1 ? C.openChat : C.openChatN(i + 1)}
                            </Button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ))}
                </section>
              ) : null}
              <Field label={C.prompt}>
                {(c) => <Textarea {...c} data-testid="schedule-prompt" rows={4} value={form.prompt} placeholder={C.promptPlaceholder} onChange={(e) => patch({ prompt: e.target.value })} />}
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={C.project}>
                  {(c) => (
                    <Select id={c.id} aria-describedby={c['aria-describedby']} label={C.project} emptyText={C.noProjects} value={form.projectId || null} options={listed.map((p) => ({ id: p.id, label: p.name }))} onValueChange={(id) => patch({ projectId: id })} />
                  )}
                </Field>
                <Field label={C.agent}>
                  {(c) => (
                    <Select id={c.id} label={C.agent} emptyText={C.agent} value={form.kind} options={AGENTS.map((id) => ({ id, label: MODELS.providerLabel[id] }))} onValueChange={(id) => {
                      const kind = id as SessionKind;
                      const profileId = profiles.find((p) => p.provider === kind)?.id ?? '';
                      patch({ kind, profileId });
                    }} />
                  )}
                </Field>
                <Field label={C.account} {...(accounts.length === 0 ? { error: C.noAccount } : {})}>
                  {(c) => (
                    <Select id={c.id} label={C.account} emptyText={C.noAccount} value={form.profileId || null} options={accounts.map((p) => ({ id: p.id, label: p.label }))} onValueChange={(id) => patch({ profileId: id })} />
                  )}
                </Field>
                <Field label={C.mode}>
                  {(c) => (
                    <Select id={c.id} label={C.mode} emptyText={C.mode} value={form.permissionMode} options={PERMISSION_MODES.map((m) => ({ id: m.id, label: m.label }))} onValueChange={(id) => {
                      const permissionMode = id as PermissionMode;
                      patch({ permissionMode, allowWithoutAsking: permissionMode === 'bypass' ? form.allowWithoutAsking : false });
                    }} />
                  )}
                </Field>
              </div>
              {form.permissionMode === 'bypass' ? (
                <>
                  <Notice variant="warning" title={C.warningTitle}>{C.warningBody}</Notice>
                  <CheckLine testId="schedule-without-asking" label={C.warningCheck} checked={form.allowWithoutAsking} onChange={(v) => patch({ allowWithoutAsking: v })} />
                </>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                <Field label={C.when}>
                  {(c) => (
                    <Select id={c.id} label={C.when} emptyText={C.when} value={form.cadenceKind} options={[
                      { id: 'daily', label: C.cadenceDaily },
                      { id: 'weekdays', label: C.cadenceWeekdays },
                      { id: 'hours', label: C.cadenceHours },
                      { id: 'once', label: C.cadenceOnce },
                      { id: 'cron', label: C.cadenceCron },
                    ]} onValueChange={(id) => patch({ cadenceKind: id as CadenceKind })} />
                  )}
                </Field>
                {form.cadenceKind === 'daily' || form.cadenceKind === 'weekdays' ? (
                  <div className="grid grid-cols-2 gap-3">
                    <Field label={C.hour}>
                      {(c) => <Select id={c.id} label={C.hour} emptyText={C.hour} value={String(form.hour)} options={Array.from({ length: 24 }, (_, hour) => ({ id: String(hour), label: pad(hour) }))} onValueChange={(id) => patch({ hour: Number(id) })} />}
                    </Field>
                    <Field label={C.minute}>
                      {(c) => <Select id={c.id} label={C.minute} emptyText={C.minute} value={String(form.minute)} options={minutes.map((minute) => ({ id: String(minute), label: pad(minute) }))} onValueChange={(id) => patch({ minute: Number(id) })} />}
                    </Field>
                  </div>
                ) : null}
                {form.cadenceKind === 'hours' ? (
                  <Field label={C.every} {...(cadenceWhy ? { error: cadenceWhy } : {})}>
                    {(c) => <Input {...c} type="number" min={SCHEDULES.everyHours.min} max={SCHEDULES.everyHours.max} value={Number.isFinite(form.every) ? String(form.every) : ''} onChange={(e) => patch({ every: e.target.value === '' ? Number.NaN : Number(e.target.value) })} />}
                  </Field>
                ) : null}
                {form.cadenceKind === 'once' ? (
                  <Field label={C.cadenceOnce} {...(cadenceWhy ? { error: cadenceWhy } : {})}>
                    {(c) => (
                      <div className="flex flex-col gap-2">
                        <Input {...c} type="text" placeholder={C.oncePlaceholder} value={form.onceText} onChange={(e) => patch({ onceText: e.target.value })} />
                        <div className="flex flex-wrap gap-2">
                          {oncePresets(Date.now()).map((p) => <Button key={p.label} size="sm" variant="quiet" onClick={() => patch({ onceText: formatOnce(p.at) })}>{p.label}</Button>)}
                        </div>
                      </div>
                    )}
                  </Field>
                ) : null}
                {form.cadenceKind === 'cron' ? (
                  <Field label={C.cadenceCron} {...(cadenceWhy ? { error: cadenceWhy } : { help: C.cronHelp })}>
                    {(c) => <Input {...c} type="text" value={form.cron} onChange={(e) => patch({ cron: e.target.value })} />}
                  </Field>
                ) : null}
              </div>
              <Field label={C.where} {...(forced ? { help: C.whereForced } : {})}>
                {() => (
                  <Segmented label={C.where} value={forced ? 'new' : form.where} onValueChange={(where) => patch({ where })} options={[
                    { value: 'new', label: C.newChat, disabled: forced },
                    { value: 'same', label: C.sameChat, disabled: forced },
                  ]} />
                )}
              </Field>
              {shapes.length > 1 ? (
                <Field label={C.shape}>
                  {() => <Segmented label={C.shape} value={form.shape} onValueChange={(shape) => patch({ shape, where: shape === 'one' ? form.where : 'new' })} options={shapes} />}
                </Field>
              ) : null}
              {form.shape === 'try' ? (
                <>
                  <Notice variant="info">{C.tryPlans}</Notice>
                  <Field label={C.tryCount}>
                    {(c) => <Select id={c.id} label={C.tryCount} emptyText={C.tryCount} value={String(form.tryCount)} options={Array.from({ length: SCHEDULES.tryCount.max - SCHEDULES.tryCount.min + 1 }, (_, i) => { const n = SCHEDULES.tryCount.min + i; return { id: String(n), label: String(n) }; })} onValueChange={(id) => patch({ tryCount: Number(id) })} />}
                  </Field>
                </>
              ) : null}
              {form.shape === 'lead' ? (
                <Field label={C.workers}>
                  {(c) => <Select id={c.id} label={C.workers} emptyText={C.workers} value={String(form.workerCount)} options={[1, 2, 3, 4].map((n) => ({ id: String(n), label: String(n) }))} onValueChange={(id) => patch({ workerCount: Number(id) })} />}
                </Field>
              ) : null}
              <div className="flex flex-col gap-3 border-t border-border pt-4">
                <p className="type-ui font-medium text-foreground">{C.limits}</p>
                <CheckLine label={C.skip} checked={form.skipIfRunning} onChange={(v) => patch({ skipIfRunning: v })} />
                <Field label={C.stopAfter} help={C.stopHelp}>
                  {(c) => (
                    <div className="flex items-center gap-2">
                      <Input {...c} className="max-w-24" type="number" min={SCHEDULES.stopAfter.min} max={SCHEDULES.stopAfter.max} value={form.stopAfter} onChange={(e) => patch({ stopAfter: e.target.value })} />
                      <span className="type-ui text-muted-foreground">{C.minutes}</span>
                    </div>
                  )}
                </Field>
                <CheckLine label={C.pauseNear} checked={form.pauseNearLimit} onChange={(v) => patch({ pauseNearLimit: v })} />
                <CheckLine label={C.catchUp} checked={form.catchUp} onChange={(v) => patch({ catchUp: v })} />
              </div>
              {saved?.pauseReason ? <Notice variant="action">{saved.pauseReason}</Notice> : null}
              {error ? <Notice variant="error">{error}</Notice> : null}
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="primary" data-testid="schedule-save" disabled={!canSave} onClick={() => void save()}>{C.save}</Button>
                {saved ? (
                  <>
                    <Button variant="secondary" data-testid="schedule-run-now" disabled={busy} onClick={() => void runNow()}>{C.runNow}</Button>
                    <Button variant="secondary" disabled={busy} onClick={() => void togglePause()}>{saved.paused ? C.resume : C.pause}</Button>
                    <Button variant="danger" disabled={busy} onClick={() => setConfirmDelete(true)}>{C.delete}</Button>
                  </>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </Card>
      )}
      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete} title={C.deleteTitle} description={C.deleteBody} severity="danger">
        <DialogFooter>
          <Button variant="secondary" data-dialog-cancel onClick={() => setConfirmDelete(false)}>{C.cancel}</Button>
          <Button variant="danger" solid disabled={busy} onClick={() => void remove()}>{C.delete}</Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}
