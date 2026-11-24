import { CAPABILITIES, CAPABILITIES_PAGE, CAPABILITIES_REVISION, CAPABILITIES_SEEN_KEY, labHeld, unsetMeans, type Capability, type CapGroup } from '@idx/protocol/config-default-on';
import { AGENT_PRESENCE } from '@idx/protocol/config';
import { useEffect, useState } from 'react';
import { openCompare } from '../../compare/CompareDialog';
import { useActions, useClient, useIdx } from '../../store/context';
import { setLab, useLabsStore } from '../../store/labs';
import { usePrefs } from '../../theme/prefs';
import { useSubagentBoard } from '../../subagents/boardStore';
import { Switch, TextLink, toast } from '../../ui';
import { useSettingReveal } from '../reveal';
import { Section, Sections, SettingRow, useHostSettings } from '../row';
import type { SettingsSection } from '../../store/store';

type CapState = 'on' | 'off' | 'needs' | 'always';
interface PhoneSnap { enabled?: boolean; lan?: boolean; awayAddress?: string | null }
interface Read {
  settings: Record<string, unknown> | null;
  settingsReady: boolean;
  labsLoad: 'loading' | 'ready' | 'unreachable';
  labs: ReadonlyArray<{ id: string; state: string }>;
  phone: PhoneSnap | null;
  /** ticket 1383: this window's own prefs (a `pref` row). */
  prefs: Record<string, unknown>;
}

const GROUPS: readonly CapGroup[] = ['agents', 'chats', 'needs'];

function capState(cap: Capability, read: Read): CapState {
  if (cap.control.kind === 'always') return 'always';
  if (cap.control.kind === 'note') return 'needs';
  if (cap.control.kind === 'phone') {
    if (!read.phone) return 'off';
    if (cap.control.field === 'away') return read.phone.awayAddress ? 'on' : 'off';
    if (cap.control.field === 'lan') return read.phone.lan === true ? 'on' : 'off';
    return read.phone.enabled === true ? 'on' : 'off';
  }
  if (cap.control.kind === 'lab') {
    if (read.labsLoad !== 'ready') return cap.defaultOn ? 'on' : 'off';
    const row = read.labs.find((f) => f.id === (cap.control.kind === 'lab' ? cap.control.labId : ''));
    if (!row) return cap.defaultOn ? 'on' : 'off';
    return row.state === 'off' ? 'off' : 'on';
  }
  if (cap.control.kind === 'setting') {
    if (!read.settingsReady || !read.settings) return cap.defaultOn ? 'on' : 'off';
    return unsetMeans(read.settings[cap.control.key], cap.defaultOn) ? 'on' : 'off';
  }
  if (cap.control.kind === 'choice') {
    if (!read.settingsReady || !read.settings) return cap.defaultOn ? 'on' : 'off';
    const v = read.settings[cap.control.key];
    if (v === undefined || v === null) return cap.defaultOn ? 'on' : 'off';
    return v === cap.control.on ? 'on' : 'off';
  }
  if (cap.control.kind === 'pref') return read.prefs[cap.control.key] === true ? 'on' : 'off';
  return 'off';
}

function showCapability(cap: Capability, actions: ReturnType<typeof useActions>, projectId: string | null): void {
  const target = cap.show;
  if (target.kind === 'activity') { actions.closeSettings(); actions.openActivity(); return; }
  if (target.kind === 'past') { actions.closeSettings(); actions.openProjects('past'); return; }
  if (target.kind === 'subagents') {
    actions.closeSettings();
    useSubagentBoard.getState().set(true);
    actions.openPanel('details');
    return;
  }
  if (target.kind === 'compare') {
    if (!projectId) { toast({ title: 'Open a project first' }); return; }
    actions.closeSettings();
    openCompare(projectId);
    return;
  }
  const section = target.section as SettingsSection;
  actions.openSettings(section);
  if (target.key || target.sectionName) useSettingReveal.getState().showRoute(section, { ...(target.key ? { key: target.key } : {}), ...(target.sectionName ? { section: target.sectionName } : {}) });
}

function Rows({ read, onToggle }: { read: Read; onToggle(cap: Capability, next: boolean): void }) {
  const actions = useActions();
  const projectId = useIdx((s) => s.activeProjectId);
  // Ticket 1384: an agent row that is on but whose agent the host found missing on this Mac says so, instead of a plain On.
  const profiles = useIdx((s) => s.profiles);
  const notHere = (cap: Capability): boolean => {
    if (!cap.agent) return false;
    const mine = profiles.filter((p) => p.provider === cap.agent);
    return mine.length > 0 && mine.every((p) => p.available === false && p.off !== true);
  };
  // Ticket 1387: switched off in Agents and accounts reads Off here too (one switch, one answer).
  const switchedOff = (cap: Capability): boolean => {
    if (!cap.agent) return false;
    const mine = profiles.filter((p) => p.provider === cap.agent);
    return mine.length > 0 && mine.every((p) => p.off === true);
  };
  return (
    <>
      {GROUPS.map((group) => (
        <Section key={group} name={CAPABILITIES_PAGE.groups[group]}>
          <ul aria-label={CAPABILITIES_PAGE.groups[group]}>
            {/* ticket 1327: the switch of an agent that is held (HELD_AGENTS) is not offered. */}
            {CAPABILITIES.filter((c) => c.group === group && !(c.control.kind === 'lab' && labHeld(c.control.labId))).map((cap) => {
              const state = switchedOff(cap) ? 'off' : capState(cap, read);
              const locked = cap.control.kind === 'always' || cap.control.kind === 'note';
              const missing = state === 'on' && notHere(cap);
              // Ticket 1387: a Not installed row never shows its switch in the On look: dimmed, off, with How to add beside it.
              const checked = !missing && (state === 'on' || state === 'always');
              const help = missing ? AGENT_PRESENCE.notInstalledLine(cap.name.replace(/ as an agent$/, '')) : cap.line;
              return (
                <li key={cap.id} data-capability={cap.id} data-capability-state={missing ? 'missing' : state}>
                  <SettingRow label={cap.name} help={help}>
                    <span className="flex items-center gap-3">
                      <span className={state === 'needs' ? 'type-meta text-attn-text' : 'type-meta text-muted-foreground'}>{missing ? AGENT_PRESENCE.notInstalledState : CAPABILITIES_PAGE.states[state]}</span>
                      <Switch aria-label={cap.name} checked={checked} disabled={locked || missing} {...(missing ? { 'data-not-installed': '' } : {})} onChange={(e) => onToggle(cap, e.target.checked)} />
                      {missing
                        ? <TextLink data-how-to-add aria-label={`${AGENT_PRESENCE.howToAdd}: ${cap.name}`} onClick={() => actions.openSettings('profiles')}>{AGENT_PRESENCE.howToAdd}</TextLink>
                        : <TextLink aria-label={`${CAPABILITIES_PAGE.showMe}: ${cap.name}`} onClick={() => showCapability(cap, actions, projectId)}>{CAPABILITIES_PAGE.showMe}</TextLink>}
                    </span>
                  </SettingRow>
                </li>
              );
            })}
          </ul>
        </Section>
      ))}
    </>
  );
}

/** Defaults only. Nothing is read on mount, so a first run can show the list before any setting is loaded. */
export function CapabilityCatalogue() {
  const client = useClient();
  const actions = useActions();
  const prefs = { showShortcutHints: usePrefs((p) => p.showShortcutHints) };
  const read: Read = { settings: null, settingsReady: false, labsLoad: 'loading', labs: [], phone: null, prefs };
  const onToggle = (cap: Capability, next: boolean): void => {
    if (cap.control.kind === 'phone' && cap.control.field === 'away' && next) { actions.openSettings('phone'); return; }
    void writeCapability(client, cap, next);
  };
  return (
    <section aria-label={CAPABILITIES_PAGE.firstRunHeading} className="flex max-h-[40vh] flex-col gap-2 overflow-y-auto" data-capability-catalogue>
      <h3 className="group-label text-muted-foreground">{CAPABILITIES_PAGE.firstRunHeading}</h3>
      <p className="text-muted-foreground">{CAPABILITIES_PAGE.intro}</p>
      <Rows read={read} onToggle={onToggle} />
    </section>
  );
}

async function writeCapability(client: ReturnType<typeof useClient>, cap: Capability, next: boolean, patch?: (p: Record<string, unknown>) => void, setPhone?: (s: PhoneSnap) => void): Promise<void> {
  const control = cap.control;
  if (control.kind === 'always' || control.kind === 'note') return;
  if (control.kind === 'setting') {
    const body = { [control.key]: next };
    if (patch) patch(body);
    else await client.call('settings.set', body);
    return;
  }
  if (control.kind === 'lab') {
    await setLab({ id: control.labId, state: next ? 'on' : 'off' });
    return;
  }
  if (control.kind === 'choice') {
    const body = { [control.key]: next ? control.on : control.off };
    if (patch) patch(body);
    else await client.call('settings.set', body);
    return;
  }
  if (control.kind === 'pref') {
    usePrefs.getState().update({ [control.key]: next });
    return;
  }
  if (control.field === 'away') {
    if (next) return;
    const status = await client.call('phone.configure', { away: null });
    if (status) setPhone?.({ enabled: status.enabled, lan: status.lan, awayAddress: status.awayAddress ?? null });
    return;
  }
  const status = await client.call('phone.configure', { [control.field]: next });
  if (status) setPhone?.({ enabled: status.enabled, lan: status.lan, awayAddress: status.awayAddress ?? null });
}

/** The settings page: live switches. A missing value uses the catalogue default. A stored off stays off. */
export function Capabilities() {
  const host = useHostSettings();
  const snap = useLabsStore((s) => s.snapshot);
  const load = useLabsStore((s) => s.load);
  const client = useClient();
  const actions = useActions();
  const [phone, setPhone] = useState<PhoneSnap | null>(null);
  const hints = usePrefs((p) => p.showShortcutHints);
  useEffect(() => {
    let stop = false;
    void client.call('phone.status', {}).then((s) => {
      if (stop || !s) return;
      setPhone({ enabled: s.enabled, lan: s.lan, awayAddress: s.awayAddress ?? null });
    }).catch(() => undefined);
    return () => { stop = true; };
  }, [client]);
  const read: Read = {
    settings: (host.data ?? null) as Record<string, unknown> | null,
    settingsReady: host.ready,
    labsLoad: load,
    labs: snap?.features ?? [],
    phone,
    prefs: { showShortcutHints: hints },
  };
  const onToggle = (cap: Capability, next: boolean): void => {
    if (cap.control.kind === 'phone' && cap.control.field === 'away' && next) { actions.openSettings('phone'); return; }
    // Ticket 1387: turning an agent row on here also lifts its switch in Agents and accounts (one switch, one answer).
    const off = (host.data?.agentsOff ?? []) as string[];
    const lift = next && cap.agent && off.includes(cap.agent) ? { agentsOff: off.filter((a) => a !== cap.agent) } : null;
    void writeCapability(client, cap, next, (body) => { void host.patch({ ...(body as object), ...(lift ?? {}) } as never).then(() => actions.refreshProfiles()); }, setPhone);
    if (lift && cap.control.kind !== 'setting') void host.patch(lift as never).then(() => actions.refreshProfiles());
  };
  return (
    <Sections>
      <p className="type-meta text-muted-foreground">{CAPABILITIES_PAGE.intro}</p>
      <Rows read={read} onToggle={onToggle} />
    </Sections>
  );
}

export const markCapabilitiesSeen = (): void => { try { localStorage.setItem(CAPABILITIES_SEEN_KEY, CAPABILITIES_REVISION); } catch { /* shown again next launch */ } };
