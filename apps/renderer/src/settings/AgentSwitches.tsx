import { AGENT_CHOICE_LABEL, AGENT_PRESENCE, SWITCHABLE_AGENTS, agentSwitchedOff } from '#config';
import { CODEX_CLI } from '@idx/protocol/config';
import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';
import type { Profile } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { setLab, useLabsStore } from '../store/labs';
import { kindInfo } from '../store/profiles';
import { Switch, toast, Tooltip } from '../ui';
import { useHostSettings } from './row';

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

interface Switches { agents: readonly Agent[]; ready: boolean; isOff(agent: string): boolean; set(agent: Agent, on: boolean): void }
const None: Switches = { agents: [], ready: false, isOff: () => false, set: () => undefined };
const SwitchesContext = createContext<Switches>(None);

/** ticket 1899: one switch per agent, on the agent's own card (it was a second list of the same names). Off = never looked for, offered or run; its chats stay readable. */
export function AgentSwitchesProvider({ children }: { children: ReactNode }) {
  const host = useHostSettings();
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  // The host also counts Codex as off while its old Labs switch is Off, so this card is that switch too.
  const codexLabOff = useLabsStore((s) => (s.snapshot?.features ?? []).some((f) => f.id === CODEX_CLI.labId && f.state === 'off'));
  const [, setSaving] = useState(0);
  const value = useMemo<Switches>(() => {
    const off = (host.data?.agentsOff ?? []) as string[];
    const save = async (agent: Agent, on: boolean): Promise<void> => {
      const next = on ? off.filter((a) => a !== agent) : [...new Set([...off, agent])];
      const patch: Record<string, unknown> = { agentsOff: next };
      // The old Kimi and OpenCode switches: turning the agent on here turns them back on too (one switch, one answer).
      if (on && agent === 'kimi' && host.data?.kimiEnabled === false) patch.kimiEnabled = true;
      if (on && agent === 'opencode' && host.data?.opencodeEnabled === false) patch.opencodeEnabled = true;
      if (!on && lastOneOff(profiles, off, agent)) toast({ title: AGENT_PRESENCE.lastOff(nameOf(agent)), tone: 'warning' });
      if (on && agent === 'codex' && codexLabOff) await setLab({ id: CODEX_CLI.labId, state: 'on' });
      await host.patch(patch as never);
      await actions.refreshProfiles();
      setSaving((n) => n + 1);
    };
    return { agents: switchableAgents(profiles), ready: host.ready, isOff: (a) => agentSwitchedOff(host.data, a) || (a === 'codex' && codexLabOff), set: (a, on) => { void save(a, on); } };
  }, [host, actions, profiles, codexLabOff]);
  return <SwitchesContext.Provider value={value}>{children}</SwitchesContext.Provider>;
}

/** Is this agent switched off? False for an agent with no switch. */
export function useAgentOff(id: string): boolean {
  const s = useContext(SwitchesContext);
  return s.agents.some((a) => a === id) && s.isOff(id);
}

/** The switch in a card's header; nothing for an agent with no switch. */
export function AgentSwitch({ id }: { id: string }) {
  const s = useContext(SwitchesContext);
  const agent = s.agents.find((a) => a === id);
  if (!agent) return null;
  const on = !s.isOff(agent);
  return (
    <Tooltip label={AGENT_PRESENCE.switchesHelp}>
      <span data-agent-switch={agent} data-agent-state={on ? 'on' : 'off'} className="inline-flex">
        <Switch aria-label={AGENT_PRESENCE.switchLabel(nameOf(agent))} checked={on} disabled={!s.ready} onChange={(e) => s.set(agent, e.target.checked)} />
      </span>
    </Tooltip>
  );
}
