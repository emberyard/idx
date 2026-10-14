import { TRUST, TRUST_LEVEL_IDS, TRUST_LEVELS, type TrustLevelId } from '#config';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { globalTrust, modeForProject, projectTrust, setGlobalTrust, setProjectTrust } from '../store/modes';
import { usePrefs } from '../theme/prefs';
import { Button, Dialog, IconButton, Tabs, toast } from '../ui';
import { Row } from './parts';

/** ticket 169: the plain-words line under the control: what the level means, and what each CLI is told. */
export const trustLine = (level: TrustLevelId | null): string => {
  if (level === null) return 'Custom: a mode that is none of the three levels (set below).';
  const l = TRUST_LEVELS[level];
  return `${l.summary} Claude runs in ${l.claude}; Gemini in ${l.gemini}.`;
};

/** The one confirm before Full access (the first time, per Settings and per project). */
export function FullAccessConfirm({ open, onCancel, onConfirm, scope }: { open: boolean; onCancel(): void; onConfirm(): void; scope: string }) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onCancel(); }} title={`${TRUST.fullConfirmTitle} ${scope}`} description={TRUST.fullRisk} initialFocusRef={cancel}>
      <div className="flex justify-end gap-2 p-4">
        <Button ref={cancel} variant="outline" onClick={onCancel}>Cancel</Button>
        <Button variant="destructive" onClick={onConfirm}>Turn on</Button>
      </div>
    </Dialog>
  );
}

/** Careful | Balanced | Full access (plus Custom when the current mode is none of them). */
function LevelTabs({ label, value, onChange }: { label: string; value: TrustLevelId | null; onChange(l: TrustLevelId): void }) {
  const items = [...TRUST_LEVEL_IDS.map((id) => ({ value: id as TrustLevelId | 'custom', label: TRUST_LEVELS[id].label })), ...(value === null ? [{ value: 'custom' as const, label: 'Custom' }] : [])];
  return <Tabs label={label} value={value ?? 'custom'} onValueChange={(v) => { if (v !== 'custom') onChange(v); }} items={items} />;
}

/** Settings ▸ Trust & permissions ▸ Trust level: new chats everywhere that have no level of their own. */
export function TrustLevelRow() {
  const prefs = usePrefs();
  const [confirming, setConfirming] = useState(false);
  const level = globalTrust();
  const choose = (l: TrustLevelId) => {
    if (l === 'full' && !prefs.alwaysBypassIntroduced && !prefs.alwaysBypass) { setConfirming(true); return; }
    setGlobalTrust(l);
  };
  return (
    <Row label="Trust level" description={trustLine(level)}>
      <LevelTabs label="Trust level" value={level} onChange={choose} />
      <FullAccessConfirm open={confirming} scope="for every project?" onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); setGlobalTrust('full'); }} />
    </Row>
  );
}

// ---- A project's own level (project menu ▸ Trust) ----

export const useTrustDialog = create<{ projectId: string | null; open(id: string): void; close(): void }>((set) => ({
  projectId: null, open: (projectId) => set({ projectId }), close: () => set({ projectId: null }),
}));

export function ProjectTrustDialog() {
  const { projectId, close } = useTrustDialog();
  const prefs = usePrefs();
  const project = useIdx((s) => (projectId ? s.projects[projectId] : undefined));
  const [confirming, setConfirming] = useState(false);
  const done = useRef<HTMLButtonElement>(null);
  if (!projectId || !project) return null;
  const { level, own } = projectTrust(projectId);
  const choose = (l: TrustLevelId) => {
    if (l === 'full' && !prefs.alwaysBypass && !prefs.alwaysBypassIntroduced && !prefs.bypassConfirmed[projectId]) { setConfirming(true); return; }
    setProjectTrust(projectId, l);
  };
  return (
    <>
      <Dialog open onOpenChange={(o) => { if (!o) close(); }} title={`Trust in ${project.name}`} description="Applies to new chats here. A chat's own mode picker still switches that one chat." initialFocusRef={done}>
        <div className="flex flex-col gap-3 px-4 pt-1">
          <LevelTabs label="Trust level for this project" value={level} onChange={choose} />
          <p className="text-xs text-muted-foreground">{trustLine(level)}</p>
          <p className="text-xs text-muted-foreground">{own ? 'Set for this project.' : 'Follows Settings.'}</p>
        </div>
        <div className="flex justify-between gap-2 p-4">
          <Button variant="ghost" disabled={!own} onClick={() => setProjectTrust(projectId, null)}>Follow Settings</Button>
          <Button ref={done} variant="outline" onClick={close}>Done</Button>
        </div>
      </Dialog>
      <FullAccessConfirm open={confirming} scope="in this project?" onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); setProjectTrust(projectId, 'full'); }} />
    </>
  );
}

/**
 * ticket 170: a project that is not on Careful gets its folder marked trusted for Claude Code and Gemini, so their own
 * "do you trust this folder" dialogs never appear. Once per project per window; only for folders the user added.
 */
export function TrustEffects() {
  const client = useClient();
  const projectId = useIdx((s) => s.activeProjectId);
  const own = usePrefs((p) => (projectId ? p.trustByProject[projectId] : undefined));
  const bypass = usePrefs((p) => p.alwaysBypass);
  const defaultMode = usePrefs((p) => p.defaultMode);
  const done = useRef(new Set<string>());
  useEffect(() => {
    if (!projectId || done.current.has(projectId) || modeForProject(projectId) === 'ask') return;
    done.current.add(projectId);
    void client.call('trust.folder', { projectId }).catch(() => done.current.delete(projectId));
  }, [client, projectId, own, bypass, defaultMode]);
  return null;
}

// ---- "Always allow" rules ----

export function AllowRules() {
  const client = useClient();
  const rules = useAsync(() => client.call('trust.rules', {}), [client]);
  const list = rules.data?.rules ?? [];
  const remove = (projectId: string, rule: string) => {
    void client.call('trust.removeRule', { projectId, rule }).then(rules.retry, (e: unknown) => {
      toast({ title: "Rule wasn't removed", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    });
  };
  return (
    <div className="rounded-xl border border-border bg-card">
      <p className="border-b border-border px-4 py-3 text-xs text-muted-foreground">
        What you chose "Always allow" for. Kept per project in .claude/settings.local.json, so Claude never asks again. Remove one to be asked again.
      </p>
      {rules.status === 'loading' && list.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">Loading…</p> : null}
      {rules.status === 'ready' && list.length === 0 ? <p className="px-4 py-3 text-sm text-muted-foreground">Nothing yet.</p> : null}
      {rules.status === 'error' ? <p className="px-4 py-3 text-sm text-muted-foreground">Could not read the rules.</p> : null}
      <ul>
        {list.map((r) => (
          <li key={`${r.projectId}\u0000${r.rule}`} className="flex items-center gap-3 border-b border-border px-4 py-2 last:border-b-0">
            <code className="min-w-0 flex-1 truncate text-xs" title={r.rule}>{r.rule}</code>
            <span className="shrink-0 text-xs text-muted-foreground">{r.projectName}</span>
            <IconButton size="xs" label={`Remove rule ${r.rule} in ${r.projectName}`} onClick={() => remove(r.projectId, r.rule)}><X /></IconButton>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---- macOS permission guide ----

export function MacGuide() {
  const client = useClient();
  const state = useAsync(() => client.call('permissions.macos', {}), [client]);
  const g = TRUST.guide;
  const open = (pane: 'fullDisk' | 'privacy') => { void client.call('permissions.openPane', { pane }).catch(() => {}); };
  const fda = state.data?.fullDisk;
  return (
    <div className="rounded-xl border border-border bg-card">
      <Row label="Full Disk Access" description={`${fda === 'granted' ? g.granted : fda === 'denied' ? g.notGranted : g.unknown} ${g.best}`}>
        <Button variant="outline" size="sm" onClick={() => open('fullDisk')}>{g.open}</Button>
      </Row>
      <Row label="Other macOS permissions" description={g.never}>
        <Button variant="outline" size="sm" onClick={() => open('privacy')}>{g.openPrivacy}</Button>
      </Row>
    </div>
  );
}

/** First run: one calm screen, only when Full Disk Access is known to be off. Skip is remembered. */
export function PermissionsIntro() {
  const client = useClient();
  const seen = usePrefs((p) => p.permissionsIntroSeen);
  const [fda, setFda] = useState<string | null>(null);
  const skip = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (seen) return;
    let live = true;
    void client.call('permissions.macos', {}).then((r) => { if (live) setFda(r.fullDisk); }, () => {});
    return () => { live = false; };
  }, [client, seen]);
  if (seen || fda !== 'denied') return null;
  const g = TRUST.guide;
  const finish = () => usePrefs.getState().update({ permissionsIntroSeen: true });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) finish(); }} title={g.introTitle} description={g.introBody} initialFocusRef={skip}>
      <div className="flex justify-end gap-2 p-4">
        <Button ref={skip} variant="outline" onClick={finish}>{g.skip}</Button>
        <Button onClick={() => { void client.call('permissions.openPane', { pane: 'fullDisk' }).catch(() => {}); finish(); }}>{g.open}</Button>
      </div>
    </Dialog>
  );
}
