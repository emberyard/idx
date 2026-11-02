import { MODE_MEMORY, TRUST_LEVEL_IDS, TRUST_LEVELS, type TrustLevelId } from '#config';
import { AWAY_ANSWER } from '@idx/protocol/config-away';
import { ShieldAlert, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { BypassConfirm } from '../composer/BypassConfirm';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { globalTrust, modeForProject, projectTrust, setGlobalTrust, setProjectTrust } from '../store/modes';
import { usePrefs } from '../theme/prefs';
import { Button, Dialog, IconButton, Tabs, toast } from '../ui';
import { useOtherFileAsks } from './OtherFiles';
import { Row } from './parts';

/** ticket 169: the plain-words line under the control: what the level means, and what each CLI is told. */
export const trustLine = (level: TrustLevelId | null): string => {
  if (level === null) return 'Custom: a mode that is none of the three levels (set below).';
  const l = TRUST_LEVELS[level];
  return `${l.summary} Claude runs in ${l.claude}; Gemini in ${l.gemini}.`;
};

/** Ask first | Accept edits | Bypass (plus Custom when the current mode is none of them). ticket 755. */
function LevelTabs({ label, value, onChange }: { label: string; value: TrustLevelId | null; onChange(l: TrustLevelId): void }) {
  const items = [...TRUST_LEVEL_IDS.map((id) => ({ value: id as TrustLevelId | 'custom', label: TRUST_LEVELS[id].label, ...(id === 'full' ? { icon: ShieldAlert, danger: true } : {}) })), ...(value === null ? [{ value: 'custom' as const, label: 'Custom' }] : [])];
  return <Tabs label={label} value={value ?? 'custom'} onValueChange={(v) => { if (v !== 'custom') onChange(v); }} items={items} />;
}

/** ticket 742: the old extra tab used a fourth name. ticket 755: when that name is the Bypass word, the Bypass tab is the one control. ticket 786: Last used is a tab on the same control. */
type GlobalChoice = TrustLevelId | 'autonomous' | 'last';

/** Settings ▸ Trust ▸ New chats start in: one control. Last used, or one level. */
export function TrustLevelRow() {
  const client = useClient();
  const prefs = usePrefs();
  const [confirming, setConfirming] = useState(false);
  const settings = useAsync(() => client.call('settings.get', {}), [client]);
  const level = globalTrust();
  const autonomous = level === 'full' && settings.data?.autonomousStart === true;
  const ownWord = AWAY_ANSWER.copy.autonomousLabel !== TRUST_LEVELS.full.label;
  const last = prefs.rememberModeChoice && !prefs.alwaysBypass;
  const value: GlobalChoice | null = last ? 'last' : autonomous && ownWord ? 'autonomous' : level;
  const mark = (on: boolean) => { void client.call('settings.set', { autonomousStart: on }).then(settings.retry, () => {}); };
  const choose = (l: GlobalChoice) => {
    if (l === 'last') { prefs.update({ rememberModeChoice: true, alwaysBypass: false }); if (settings.data?.autonomousStart === true) mark(false); return; }
    prefs.update({ rememberModeChoice: false });
    if (l === 'autonomous') { setGlobalTrust('full'); mark(true); return; }
    if (l === 'full' && !prefs.alwaysBypassIntroduced && !prefs.alwaysBypass) { setConfirming(true); return; }
    setGlobalTrust(l);
    if (settings.data?.autonomousStart === true) mark(false);
  };
  const items = [
    { value: 'last' as const, label: MODE_MEMORY.lastLabel },
    ...TRUST_LEVEL_IDS.filter((id) => id !== 'full').map((id) => ({ value: id as GlobalChoice | 'custom', label: TRUST_LEVELS[id].label })),
    ...(ownWord ? [{ value: 'autonomous' as const, label: AWAY_ANSWER.copy.autonomousLabel }] : []),
    { value: 'full' as const, label: TRUST_LEVELS.full.label, icon: ShieldAlert, danger: true },
    ...(value === null ? [{ value: 'custom' as const, label: 'Custom' }] : []),
  ];
  const description = last ? MODE_MEMORY.lastHint : autonomous ? `${AWAY_ANSWER.copy.autonomousHint}. ${AWAY_ANSWER.copy.autonomousSummary}` : trustLine(level);
  return (
    <Row label="New chats start in" description={description}>
      <Tabs label="Trust level" value={value ?? 'custom'} onValueChange={(v) => { if (v !== 'custom') choose(v as GlobalChoice); }} items={items} />
      <BypassConfirm open={confirming} scope="everyProject" onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); prefs.update({ rememberModeChoice: false }); setGlobalTrust('full'); mark(false); }} />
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
      <BypassConfirm open={confirming} scope="thisProject" onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); setProjectTrust(projectId, 'full'); }} />
    </>
  );
}

/**
 * ticket 170 / ticket 623: a project that is not on Careful may have its folder marked trusted for Claude Code and Gemini, so their
 * own "do you trust this folder" dialogs never appear. The app only ASKS here: the host returns what it would change (nothing is
 * written) and OtherFileAskBar shows it inline in a chat of that project (ticket 643). Once per project per window; only for folders the user added.
 */
export function TrustEffects() {
  const client = useClient();
  const projectId = useIdx((s) => s.activeProjectId);
  const own = usePrefs((p) => (projectId ? p.trustByProject[projectId] : undefined));
  const bypass = usePrefs((p) => p.alwaysBypass);
  const defaultMode = usePrefs((p) => p.defaultMode);
  const offer = useOtherFileAsks((s) => s.offer);
  const done = useRef(new Set<string>());
  useEffect(() => {
    if (!projectId || done.current.has(projectId) || modeForProject(projectId) === 'ask') return;
    done.current.add(projectId);
    void client.call('otherFiles.ask', { projectId }).then((r) => offer(r.asks), () => done.current.delete(projectId));
  }, [client, projectId, own, bypass, defaultMode, offer]);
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
