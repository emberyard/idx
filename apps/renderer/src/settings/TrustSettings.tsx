import { MODE_MEMORY, TRUST_LEVEL_IDS, TRUST_LEVELS, type TrustLevelId } from '#config';
import { AWAY_ANSWER } from '@idx/protocol/config-away';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { BypassConfirm } from '../composer/BypassConfirm';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { globalTrust, modeForProject, projectTrust, setGlobalTrust, setProjectTrust } from '../store/modes';
import { usePrefs } from '../theme/prefs';
import { Button, Dialog, IconButton, Tabs, toast } from '../ui';
import { useOtherFileAsks } from './OtherFiles';
import { Section, SettingRow } from './row';

/** ticket 169: the plain-words line under the control: what the level means, and what each CLI is told. */
export const trustLine = (level: TrustLevelId | null): string => {
  if (level === null) return 'Custom: a mode that is none of the three levels (set below).';
  const l = TRUST_LEVELS[level];
  return `${l.summary} Claude runs in ${l.claude}; Gemini in ${l.gemini}.`;
};

/** Ask first | Accept edits | Bypass (plus Custom when the current mode is none of them). ticket 755. */
function LevelTabs({ label, value, onChange }: { label: string; value: TrustLevelId | null; onChange(l: TrustLevelId): void }) {
  const items = [...TRUST_LEVEL_IDS.map((id) => ({ value: id as TrustLevelId | 'custom', label: TRUST_LEVELS[id].label })), ...(value === null ? [{ value: 'custom' as const, label: 'Custom' }] : [])];
  return <Tabs label={label} value={value ?? 'custom'} onValueChange={(v) => { if (v !== 'custom') onChange(v); }} items={items} checkPicked />;
}

/** ticket 742: the old extra tab used a fourth name. ticket 755: when that name is the Bypass word, the Bypass tab is the one control. ticket 786: Last used is a tab on the same control. */
type GlobalChoice = TrustLevelId | 'autonomous' | 'last';

/**
 * New chats start in: one choice, Last used or one level. ticket 2036: it is one of the three controls of the "A new chat starts with" row,
 * so this gives the row the choices; the first "Run without asking" still asks once, from the same place.
 */
export function useTrustPick() {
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
    { value: 'full' as const, label: TRUST_LEVELS.full.label },
    ...(value === null ? [{ value: 'custom' as const, label: 'Custom' }] : []),
  ];
  const description = last ? MODE_MEMORY.lastHint : autonomous ? `${AWAY_ANSWER.copy.autonomousHint}. ${AWAY_ANSWER.copy.autonomousSummary}` : trustLine(level);
  const current = value ?? 'custom';
  return {
    value: current,
    label: items.find((i) => i.value === current)?.label ?? '',
    items: items.filter((i) => i.value !== 'custom'),
    choose: (v: string) => { if (v !== 'custom') choose(v as GlobalChoice); },
    description,
    confirm: <BypassConfirm open={confirming} scope="everyProject" onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); prefs.update({ rememberModeChoice: false }); setGlobalTrust('full'); mark(false); }} />,
  };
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
          <Button ref={done} variant="secondary" onClick={close}>Done</Button>
        </div>
      </Dialog>
      <BypassConfirm open={confirming} scope="thisProject" onCancel={() => setConfirming(false)} onConfirm={() => { setConfirming(false); setProjectTrust(projectId, 'full'); }} />
    </>
  );
}

/**
 * ticket 170 / ticket 623: a project that is not on Careful may have its folder marked trusted for Claude Code and Gemini, so their
 * own "do you trust this folder" dialogs never appear. The host returns what it would change and, with Settings 'Ask first' off (the default since ticket 851), has already applied it quietly
 * (backup + the changed-files list, with Undo); with it on nothing is written until the person answers, and OtherFileAskBar shows it inline in a chat of that project (ticket 643). Once per project per window; only for folders the user added.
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
  const note = (text: string, testId: string) => <p data-testid={testId} className="px-4 py-3 type-ui text-muted-foreground">{text}</p>;
  return (
    <Section name="Always allowed" more="What you chose “Always allow” for, kept per project in .claude/settings.local.json. Remove one to be asked again.">
      {rules.status === 'loading' && list.length === 0 ? note('Loading…', 'allow-rules-loading') : null}
      {rules.status === 'ready' && list.length === 0 ? note('Nothing yet.', 'allow-rules-empty') : null}
      {rules.status === 'error' ? note('Could not read the rules.', 'allow-rules-error') : null}
      {list.map((r) => (
        <SettingRow key={`${r.projectId}\u0000${r.rule}`} label={r.rule} help={`${r.projectName}.`} attrs={{ 'data-allow-rule': r.rule, 'data-setting-item': `${r.projectId}|${r.rule}` }}>
          <IconButton size="xs" variant="quiet" label={`Remove rule ${r.rule} in ${r.projectName}`} onClick={() => remove(r.projectId, r.rule)}><X /></IconButton>
        </SettingRow>
      ))}
    </Section>
  );
}
