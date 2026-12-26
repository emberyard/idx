import { ACP_USAGE } from './config-acp-agents.js';
import { APPROVAL_CONTROL } from './config-approval-control.js';
import { CLI_FEATURES, LIMIT_CARD, REWIND, SEND_MODE, USAGE_READERS, sendingCopy } from './config.js';

/**
 * IDX-1269: what works with each agent, in one table the app can show (Settings > Agents and accounts, "What works with each agent").
 * Every cell is read from the tables the app itself runs on (CLI_FEATURES, LIMIT_CARD, SEND_MODE, REWIND, USAGE_READERS) plus the
 * plan-usage readers listed below, so the table cannot drift from what the chat actually does. A test fails when any agent lacks a
 * capability without a plain reason. `app` = the agent has no such feature of its own and the app supplies an equivalent.
 */
/** The agents the app can set a thinking effort on (each lists its own levels). Read by the composer and by this table. */
export const EFFORT_CLIS: readonly AgentFeatureAgent[] = ['claude', 'grok', 'antigravity', 'codex', 'opencode', 'dsh'];

export type AgentFeatureState = 'yes' | 'app' | 'no';
export interface AgentFeatureCell { state: AgentFeatureState; note: string }
export type AgentFeatureAgent = (typeof CLI_FEATURES.clis)[number];
export type AgentFeatureId = 'askFirst' | 'effort' | 'context' | 'fork' | 'rewind' | 'limitCard' | 'planLimits' | 'whileWorking';

/** The agents that have a plan-usage reader today (apps/host/src/start-host.ts, `usageMonitor` read). The others say why. */
const PLAN_READERS: readonly AgentFeatureAgent[] = ['claude', 'codex', 'grok', 'cursor', 'antigravity', 'kimi'];
const NO_PLAN_READER: Readonly<Partial<Record<AgentFeatureAgent, string>>> = {
  gemini: ACP_USAGE.gemini,
  opencode: ACP_USAGE.opencode,
  dsh: ACP_USAGE.dsh,
};

/** Antigravity's chat view is a Gemini-kind chat: it shares Gemini's limit codes and message handling. */
const chatKind = (a: AgentFeatureAgent): keyof typeof SEND_MODE => (a === 'antigravity' ? 'gemini' : a);

export const AGENT_FEATURES = {
  title: 'What works with each agent',
  intro: 'The same chat works with every agent. Where an agent has no feature of its own, the app fills in where it can, and says so.',
  agentColumn: 'Agent',
  states: { yes: 'Yes', app: 'By the app', no: 'No' } as Readonly<Record<AgentFeatureState, string>>,
  rows: [
    { id: 'askFirst', label: 'Ask first asks' },
    { id: 'effort', label: 'Thinking effort' },
    { id: 'context', label: 'Context meter' },
    { id: 'fork', label: 'Fork' },
    { id: 'rewind', label: 'Go back' },
    { id: 'limitCard', label: 'Limit card' },
    { id: 'planLimits', label: 'Plan limits' },
    { id: 'whileWorking', label: 'Messages while working' },
  ] as ReadonlyArray<{ id: AgentFeatureId; label: string }>,
  copy: {
    askYes: 'A risky command came to you as an approval card in a real check.',
    /** The mode menu's line in a Claude chat that asks (never the rules themselves, only how many). */
    // IDX-1406: one quiet line, only in Ask first and Edits only.
    claudeAllowRules: (n: number): string => `${n} Claude allow ${n === 1 ? 'rule runs' : 'rules run'} without asking`,
    /** IDX-1406: the same fact in Settings ▸ Safety ▸ Advanced. */
    claudeAllowRulesHelp: 'From your Claude settings. Those commands never show a card, in any mode.',
    askClaude: 'Asks, except for commands your own Claude allow rules already permit; those run without a card, as in the Claude terminal.',
    askUnchecked: (name: string): string => `Not checked yet that ${name} asks before every command, so the app does not promise it.`,
    askNot: (name: string): string => `${name} runs commands without asking the app in this setup.`,
    effortYes: 'Set at the foot of the model list; the agent lists the levels.',
    contextYes: 'Shown in the chat header after the first reply.',
    forkYes: 'Copies the chat into a new one with its full history.',
    forkApp: (name: string): string => `${name} cannot copy a chat itself, so Fork opens a new ${name} chat with a summary of this one in the message box.`,
    rewindYes: 'Puts files and the conversation back to that message.',
    rewindApp: (name: string, extra: string): string => `${name} cannot go back in a conversation. Reply snapshots put the project files back to any reply.${extra ? ` ${extra}` : ''}`,
    limitYes: 'When the agent stops at a limit, the chat offers another account or agent, or Continue when it resets.',
    limitNo: (name: string): string => `${name} does not report a limit the app can recognise, so a limit stop shows as a plain error.`,
    planYes: 'Shown on the Usage page and in the usage bar.',
    whileSteer: (name: string): string => `${name} reads it at its next step.`,
    whileQueue: (name: string): string => `${name} keeps it in its own queue and runs it next.`,
  },
} as const;

function cell(agent: AgentFeatureAgent, id: AgentFeatureId): AgentFeatureCell {
  const name = CLI_FEATURES.names[agent];
  const C = AGENT_FEATURES.copy;
  switch (id) {
    case 'askFirst': {
      // One source: APPROVAL_CONTROL (config-approval-control.ts), set only from real Ask-first runs.
      const a = APPROVAL_CONTROL[agent];
      if (agent === 'claude') return { state: 'yes', note: C.askClaude };
      return a.state === 'controlled' ? { state: 'yes', note: C.askYes } : { state: 'no', note: a.state === 'unverified' ? C.askUnchecked(name) : C.askNot(name) };
    }
    case 'effort':
      return EFFORT_CLIS.includes(agent) ? { state: 'yes', note: C.effortYes } : { state: 'no', note: CLI_FEATURES.effort[agent] ?? '' };
    case 'context':
      return (CLI_FEATURES.contextFrom as readonly string[]).includes(agent) ? { state: 'yes', note: C.contextYes } : { state: 'no', note: CLI_FEATURES.contextNotReportedHelp(name) };
    case 'fork':
      return agent === 'claude' || (agent === 'codex' && (CLI_FEATURES.codexAlso as readonly string[]).includes('fork')) ? { state: 'yes', note: C.forkYes } : { state: 'app', note: C.forkApp(name) };
    case 'rewind':
      if (agent === 'claude') return { state: 'yes', note: C.rewindYes };
      return { state: 'app', note: C.rewindApp(name, agent === 'gemini' ? REWIND.copy.geminiUnavailable : '') };
    case 'limitCard':
      if (agent === 'claude' || (LIMIT_CARD.codes[chatKind(agent)]?.length ?? 0) > 0) return { state: 'yes', note: C.limitYes };
      return { state: 'no', note: C.limitNo(name) };
    case 'planLimits':
      return PLAN_READERS.includes(agent) ? { state: 'yes', note: C.planYes } : { state: 'no', note: NO_PLAN_READER[agent] ?? USAGE_READERS.notRead };
    case 'whileWorking': {
      const k = chatKind(agent);
      const mode = SEND_MODE[k];
      if (mode === 'steer') return { state: 'yes', note: C.whileSteer(name) };
      if (mode === 'native-queue') return { state: 'yes', note: C.whileQueue(name) };
      return { state: 'app', note: sendingCopy(k).whyQueued.replace(CLI_FEATURES.names[k], name) };
    }
  }
}

/** The whole table: one row per capability, one cell per agent, in `CLI_FEATURES.clis` order. */
export function agentFeatureMatrix(): Array<{ id: AgentFeatureId; label: string; cells: Record<AgentFeatureAgent, AgentFeatureCell> }> {
  return AGENT_FEATURES.rows.map((r) => ({
    ...r,
    cells: Object.fromEntries(CLI_FEATURES.clis.map((a) => [a, cell(a, r.id)])) as Record<AgentFeatureAgent, AgentFeatureCell>,
  }));
}
