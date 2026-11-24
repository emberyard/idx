import { AGENT_CHOICE_LABEL, AGENT_PRESENCE, SWITCHABLE_AGENTS, agentSwitchedOff } from '#config';
import { useState } from 'react';
import type { Profile } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { kindInfo } from '../store/profiles';
import { Switch } from '../ui';
import { Section, SettingRow, useHostSettings } from './row';

type Agent = (typeof SWITCHABLE_AGENTS)[number];
const nameOf = (a: string): string => (AGENT_CHOICE_LABEL as Readonly<Record<string, string>>)[a] ?? a;

/** Pure: the built-in agents that have an account here, in Settings order. */
export function switchableAgents(profiles: readonly Profile[]): Agent[] {
  const have = new Set(profiles.filter((p) => p.provider !== 'acp').map((p) => kindInfo(p).agent));
  return SWITCHABLE_AGENTS.filter((a) => have.has(a));
}

/** Pure: true when, with `agent` switched off, no built-in agent is left on and installed (said, never blocked). */
export function lastOneOff(profiles: readonly Profile[], agentsOff: readonly string[], agent: string): boolean {
  const usable = (a: string): boolean => a !== agent && !agentsOff.includes(a) && profiles.some((p) => kindInfo(p).agent === a && p.off !== true && p.available !== false);
  return !switchableAgents(profiles).some(usable);
}

/** Settings › Agents and accounts: one switch per agent. Off = never looked for, offered or run; its chats stay readable. */
export function AgentSwitches() {
  const host = useHostSettings();
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const [note, setNote] = useState<string | null>(null);
  const agents = switchableAgents(profiles);
  if (agents.length === 0) return null;
  const off = (host.data?.agentsOff ?? []) as string[];
  const set = async (agent: Agent, on: boolean): Promise<void> => {
    const next = on ? off.filter((a) => a !== agent) : [...new Set([...off, agent])];
    const patch: Record<string, unknown> = { agentsOff: next };
    // The old Kimi and OpenCode switches: turning the agent on here turns them back on too (one switch, one answer).
    if (on && agent === 'kimi' && host.data?.kimiEnabled === false) patch.kimiEnabled = true;
    if (on && agent === 'opencode' && host.data?.opencodeEnabled === false) patch.opencodeEnabled = true;
    setNote(!on && lastOneOff(profiles, off, agent) ? AGENT_PRESENCE.lastOff(nameOf(agent)) : null);
    await host.patch(patch as never);
    await actions.refreshProfiles();
  };
  return (
    <Section name={AGENT_PRESENCE.switchesTitle}>
      <p className="px-4 pt-2 type-meta text-muted-foreground">{AGENT_PRESENCE.switchesHelp}</p>
      <ul aria-label={AGENT_PRESENCE.switchesTitle} data-agent-switches>
        {agents.map((agent) => {
          const isOff = agentSwitchedOff(host.data, agent);
          const missing = !isOff && profiles.filter((p) => kindInfo(p).agent === agent).every((p) => p.available === false);
          return (
            <li key={agent} data-agent-switch={agent} data-agent-state={isOff ? 'off' : missing ? 'missing' : 'on'}>
              <SettingRow label={nameOf(agent)} help={isOff ? AGENT_PRESENCE.offShort(nameOf(agent)) : missing ? AGENT_PRESENCE.notInstalledLine(nameOf(agent)) : undefined} onActivate={() => { void set(agent, isOff); }} disabled={!host.ready}>
                <span className="flex items-center gap-3">
                  {missing ? <span className="type-meta text-muted-foreground">{AGENT_PRESENCE.notInstalledShort}</span> : null}
                  <Switch aria-label={AGENT_PRESENCE.switchLabel(nameOf(agent))} checked={!isOff} disabled={!host.ready} onChange={(e) => { void set(agent, e.target.checked); }} />
                </span>
              </SettingRow>
            </li>
          );
        })}
      </ul>
      {note ? <p role="status" data-last-off className="px-4 pb-2 type-meta text-attn-text">{note}</p> : null}
    </Section>
  );
}
