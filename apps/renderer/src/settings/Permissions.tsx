import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { useFirstRunPending } from '../setup/FirstRunSetup';
import { create } from 'zustand';
import { LAYOUT, PERMISSIONS, type PermissionDef, type PermissionGroup, type PermissionStatus } from '#config';
import { preload, type PermissionState } from '../host/preload';
import { errorMessage } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { Badge, type BadgeTone, Button, Dialog, Fold, Notice, toast, Card as KitCard } from '../ui';
import { SwitchRow, useHomeValue, type HomeValue } from './row';
import { canGrant, defsIn, fixFor, reconcile, sameKeys, setupSteps, statusOf, type States } from './permissionsModel';

const TONE: Record<PermissionStatus, BadgeTone> = { granted: 'ok', denied: 'neutral', 'not-asked': 'neutral', unknown: 'neutral' };

interface PermissionStore {
  states: States;
  loaded: boolean;
  /** Reads every status (never a macOS question) and updates the "seen granted" memory used for drift. */
  refresh(): Promise<void>;
  /** The user pressed Grant now. */
  grant(id: string): Promise<void>;
  openPane(id: string): Promise<void>;
}

export const usePermissions = create<PermissionStore>((set, get) => ({
  states: {}, loaded: false,
  async refresh() {
    let list: PermissionState[];
    try { list = await preload().permissions.list(); } catch { return; }
    const states: States = Object.fromEntries(list.map((s) => [s.id, { status: s.status, detail: s.detail }]));
    set({ states, loaded: true });
    const p = usePrefs.getState();
    const r = reconcile(states, p.permissionsSeenGranted, p.permissionsDriftHidden);
    if (!sameKeys(r.seen, p.permissionsSeenGranted) || !sameKeys(r.hidden, p.permissionsDriftHidden)) usePrefs.getState().update({ permissionsSeenGranted: r.seen, permissionsDriftHidden: r.hidden });
  },
  async grant(id) {
    try {
      const s = await preload().permissions.grant(id);
      set({ states: { ...get().states, [id]: { status: s.status, detail: s.detail } } });
    } catch (e) {
      toast({ title: "That didn't work", description: errorMessage(e), tone: 'error' });
    }
    await get().refresh();
  },
  async openPane(id) {
    try { await preload().permissions.openPane(id); } catch (e) { toast({ title: "Couldn't open System Settings", description: errorMessage(e), tone: 'error' }); }
  },
}));

/** Re-reads the statuses at start, when the window gains focus, and now and then while it stays focused. Mount once. */
export function PermissionsWatcher() {
  const refresh = usePermissions((s) => s.refresh);
  useEffect(() => {
    void refresh();
    const onFocus = (): void => { void refresh(); };
    window.addEventListener('focus', onFocus);
    const t = window.setInterval(() => { if (document.hasFocus()) void refresh(); }, PERMISSIONS.driftRecheckMs);
    return () => { window.removeEventListener('focus', onFocus); window.clearInterval(t); };
  }, [refresh]);
  return null;
}

// ---- The list ----

function PermRow({ def }: { def: PermissionDef }) {
  const s = usePermissions((st) => st.states[def.id]);
  const grant = usePermissions((st) => st.grant);
  const openPane = usePermissions((st) => st.openPane);
  const status = s?.status ?? 'unknown';
  const B = PERMISSIONS.buttons;
  return (
    <li data-perm-row={def.id} data-status={status} className="flex flex-col gap-1.5 border-b border-border px-4 py-3 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-sm font-medium">{def.name}</p>
        <Badge tone={TONE[status]}>{PERMISSIONS.status[status]}</Badge>
      </div>
      <p className="text-xs break-words text-muted-foreground">{def.enables}</p>
      {s?.detail ? <p className="text-xs break-words text-muted-foreground" data-perm-detail>{s.detail}</p> : null}
      <p className="text-xs break-words"><span className="font-medium">Advice: </span>{def.advice}</p>
      <p className="text-xs break-words text-muted-foreground"><span className="font-medium">Risk: </span>{def.risk}</p>
      <div className="flex flex-wrap gap-2 pt-1">
        {canGrant(def, status) ? <Button size="sm" data-perm-grant={def.id} aria-label={`${B.grant}: ${def.name}`} onClick={() => { void grant(def.id); }}>{B.grant}</Button> : null}
        {def.pane !== null ? <Button size="sm" variant="secondary" data-perm-pane={def.id} aria-label={`${B.openSettings}: ${def.name}`} onClick={() => { void openPane(def.id); }}>{B.openSettings}</Button> : null}
      </div>
    </li>
  );
}

function Group({ group }: { group: PermissionGroup }) {
  const g = PERMISSIONS.groups[group];
  return (
    <section className="flex flex-col gap-2" data-perm-group={group}>
      <h2 className="section-title">{g.title}</h2>
      <p className="text-xs text-muted-foreground">{g.help}</p>
      <KitCard padded={false}><ul>{defsIn(group).map((d) => <PermRow key={d.id} def={d} />)}</ul></KitCard>
    </section>
  );
}

/** Settings ▸ Mac permissions: the explanation, the guard, the setup button and the three groups. */
/** `guard` false leaves the AppleScript switch out: it stays on Trust (Agents on this Mac) while the rest moves to Diagnostics (ticket 1165). */
export function PermissionsCenter({ guard = true }: { guard?: boolean } = {}) {
  const loaded = usePermissions((s) => s.loaded);
  const refresh = usePermissions((s) => s.refresh);
  const states = usePermissions((s) => s.states);
  const steps = useMemo(() => setupSteps(states), [states]);
  const [setup, setSetup] = useState(false);
  useEffect(() => { void refresh(); }, [refresh]);
  return (
    <div className="flex flex-col gap-4" data-perm-center>
      <p className="text-xs text-muted-foreground">{PERMISSIONS.intro}</p>
      <KitCard size="sm" data-perm-inheritance><p className="type-meta">{PERMISSIONS.inheritance}</p></KitCard>
      <div className="flex items-center gap-2">
        <Button size="sm" disabled={!loaded || steps.length === 0} onClick={() => setSetup(true)}>Set up all recommended</Button>
        <Button size="sm" variant="ghost" onClick={() => { void refresh(); }}>{PERMISSIONS.buttons.recheck}</Button>
        {loaded && steps.length === 0 ? <span className="text-xs text-muted-foreground">Nothing left to set up.</span> : null}
      </div>
      {guard ? <KitCard padded={false}><AutomationGuardRow /></KitCard> : null}
      {(['recommended', 'optional', 'never'] as const).map((g) => <Group key={g} group={g} />)}
      <SetupFlow open={setup} onClose={() => setSetup(false)} />
    </div>
  );
}

// ---- Automation guard ----

/** The Trust page's "Let agents control other Mac apps" switch (host `agentsControlMacApps`, off by default). It renders no other permission UI. */
export function AutomationGuardRow() {
  const client = useClient();
  const home = useHomeValue<boolean>('agentsControlMacApps');
  // ticket 434: the box shows what was just chosen. The click does not bubble to the label (that second activation
  // toggled the box again and both events reported "on", so the off save never stuck). Saves run in order: a slow
  // "on" cannot be written after "off".
  const [chosen, setChosen] = useState<boolean | null>(null);
  const on = chosen ?? Boolean(home.value);
  const chain = useRef(Promise.resolve());
  const desired = useRef<boolean | null>(null);
  const save = (next: boolean): void => {
    desired.current = next;
    setChosen(next);
    chain.current = chain.current.then(async () => {
      while (desired.current !== null) {
        const value = desired.current;
        desired.current = null;
        try {
          await client.call('settings.set', { agentsControlMacApps: value });
        } catch (err: unknown) {
          if (desired.current === null) {
            setChosen(null);
            toast({ title: "Setting wasn't saved", description: errorMessage(err), tone: 'error' });
          }
          return;
        }
      }
    });
  };
  const model: HomeValue<boolean> = { value: on, default: false, changed: on, ready: home.ready, set: save, reset: () => save(false) };
  return <div data-automation-guard><SwitchRow k="agentsControlMacApps" model={model} onChange={save} /></div>;
}

// ---- "Set up all recommended" ----

/** Walks the recommended permissions one at a time, explaining each BEFORE its macOS question can appear. */
export function SetupFlow({ open, onClose }: { open: boolean; onClose(): void }) {
  const S = PERMISSIONS.setup;
  const grant = usePermissions((s) => s.grant);
  const openPane = usePermissions((s) => s.openPane);
  const refresh = usePermissions((s) => s.refresh);
  const states = usePermissions((s) => s.states);
  // The step list is fixed when the walk starts (a granted step must not vanish under the reader's eyes).
  const [queue, setQueue] = useState<PermissionDef[] | null>(null);
  const [i, setI] = useState(0);
  const [acted, setActed] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (open) { setQueue(setupSteps(usePermissions.getState().states)); setI(0); setActed(false); } else setQueue(null); }, [open]);
  if (!open || queue === null) return null;
  const def = queue[i];
  const finish = (): void => { usePrefs.getState().update({ permissionsIntroSeen: true }); onClose(); };
  const advance = (): void => { setActed(false); setI((n) => n + 1); void refresh(); };
  if (!def) {
    return (
      <Dialog open onOpenChange={(o) => { if (!o) finish(); }} title={S.done} description={S.doneBody} initialFocusRef={first}>
        <div className="flex justify-end p-4" data-setup-done><Button ref={first} onClick={finish}>Close</Button></div>
      </Dialog>
    );
  }
  const status = statusOf(states, def.id);
  const prompt = def.how === 'prompt';
  return (
    <Dialog open onOpenChange={(o) => { if (!o) finish(); }} title={`${S.title} (${i + 1} of ${queue.length}): ${def.name}`} description={def.enables} initialFocusRef={first}>
      <div className="flex flex-col gap-2 px-4 pt-1 text-xs" data-setup-step={def.id}>
        <p><span className="font-medium">{S.willHappen}: </span>{prompt ? S.prompt : S.pane}</p>
        <p><span className="font-medium">Advice: </span>{def.advice}</p>
        <p className="text-muted-foreground"><span className="font-medium">Risk: </span>{def.risk}</p>
        {acted ? <p data-setup-result>Now: {PERMISSIONS.status[status]}.</p> : null}
      </div>
      <div className="flex flex-wrap justify-between gap-2 p-4">
        <Button variant="ghost" onClick={finish}>{S.stop}</Button>
        <div className="flex gap-2">
          {!acted ? <Button variant="secondary" onClick={advance}>{S.skipStep}</Button> : null}
          {acted
            ? <Button ref={first} data-setup-next onClick={advance}>{S.next}</Button>
            : <Button ref={first} data-setup-go onClick={() => { setActed(true); void (prompt ? grant(def.id) : openPane(def.id)); }}>{prompt ? PERMISSIONS.buttons.grant : PERMISSIONS.buttons.openSettings}</Button>}
        </div>
      </div>
    </Dialog>
  );
}

/**
 * First run: an offer for the walk, once. ticket 1183 (UX-01): not a modal over the new chat (it took the focus off the message box the moment a first folder was opened):
 * a calm notice at the top that waits until a first chat exists, so the person types first and is asked after. Skipping, finishing or stopping is remembered; it never returns unless asked.
 */
export function PermissionsIntro() {
  const seen = usePrefs((p) => p.permissionsIntroSeen);
  const firstRun = useFirstRunPending();
  const hasChat = useIdx((s) => Object.keys(s.sessions).length > 0);
  const loaded = usePermissions((s) => s.loaded);
  const states = usePermissions((s) => s.states);
  const steps = useMemo(() => setupSteps(states), [states]);
  const [walking, setWalking] = useState(false);
  const S = PERMISSIONS.setup;
  const hasMac = useMemo(() => steps.length > 0, [steps]);
  if (seen || firstRun || !loaded || (!hasChat && !walking) || (!hasMac && !walking)) return null;
  if (walking) return <SetupFlow open onClose={() => setWalking(false)} />;
  const dismiss = (): void => usePrefs.getState().update({ permissionsIntroSeen: true });
  return (
    <div data-perm-intro className="pointer-events-none fixed inset-x-0 top-12 z-40 flex justify-center px-4">
      <Notice variant="info" title={S.title} onDismiss={dismiss} dismissLabel={S.notNow} className="pointer-events-auto w-full max-w-xl shadow-menu"
        action={<Button size="sm" variant="secondary" onClick={() => setWalking(true)}>{S.start}</Button>}>
        {S.intro}
      </Notice>
    </div>
  );
}

// ---- Drift ----

/** Pixels from the viewport bottom. With a composer, the card sits one gap above it so it does not cover the message box. */
export function driftBannerBottom(slotTop: number | null, viewportHeight: number): number {
  const { gap, fallback } = LAYOUT.driftClearance;
  if (slotTop === null || !Number.isFinite(slotTop) || viewportHeight <= 0) return fallback;
  return Math.max(gap, Math.round(viewportHeight - slotTop + gap));
}

/** A calm banner when something that was on is now off. One click fixes it (asks again, or opens the right page). */
export function DriftBanner() {
  const states = usePermissions((s) => s.states);
  const seen = usePrefs((p) => p.permissionsSeenGranted);
  const hidden = usePrefs((p) => p.permissionsDriftHidden);
  const grant = usePermissions((s) => s.grant);
  const openPane = usePermissions((s) => s.openPane);
  const drift = useMemo(() => reconcile(states, seen, hidden).drift, [states, seen, hidden]);
  const [bottom, setBottom] = useState<number>(LAYOUT.driftClearance.fallback);
  useLayoutEffect(() => {
    if (drift.length === 0) return;
    const measure = (): void => {
      const slot = document.querySelector('[data-testid="composer-slot"]');
      const top = slot ? slot.getBoundingClientRect().top : null;
      setBottom(driftBannerBottom(top, window.innerHeight));
    };
    measure();
    const slot = document.querySelector('[data-testid="composer-slot"]');
    const ro = slot && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (slot && ro) ro.observe(slot);
    window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, [drift.length]);
  const D = PERMISSIONS.driftBanner;
  if (drift.length === 0) return null;
  const dismiss = (): void => usePrefs.getState().update({ permissionsDriftHidden: { ...hidden, ...Object.fromEntries(drift.map((d) => [d.id, true as const])) } });
  const next = drift.length === 1 ? `Turn ${drift[0]!.name} back on.` : 'Turn each one back on.';
  return (
    <KitCard variant="raised" size="sm" role="status" data-perm-drift style={{ bottom }} className="fixed right-3 z-50 flex max-w-sm flex-col gap-2 type-ui shadow-menu">
      <p><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{D.title(drift.length)}. {next}</p>
      <ul className="flex flex-col gap-1">
        {drift.map((d) => (
          <li key={d.id} className="flex items-center gap-2" data-drift-id={d.id}>
            <span className="min-w-0 flex-1 truncate">{d.name}</span>
            <Button size="sm" variant="secondary" data-drift-fix={d.id} aria-label={`${D.fix}: ${d.name}`}
              onClick={() => { void (fixFor(d, statusOf(states, d.id)) === 'grant' ? grant(d.id) : openPane(d.id)); }}>{D.fix}</Button>
          </li>
        ))}
      </ul>
      <div className="flex justify-end"><Button size="sm" variant="ghost" data-drift-dismiss onClick={dismiss}>{D.dismiss}</Button></div>
      <Fold label="Details"><p>{D.body}</p></Fold>
    </KitCard>
  );
}
