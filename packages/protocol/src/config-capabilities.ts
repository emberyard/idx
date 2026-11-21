import { CLI_FEATURES, LIMIT_CARD, REWIND, SEND_MODE, USAGE_READERS, sendingCopy } from './config.js';

/**
 * IDX-1269: what works with each agent, in one table the app can show (Settings > Accounts, "What works with each agent").
 * Every cell is read from the tables the app itself runs on (CLI_FEATURES, LIMIT_CARD, SEND_MODE, REWIND, USAGE_READERS) plus the
 * plan-usage readers listed below, so the table cannot drift from what the chat actually does. A test fails when any agent lacks a
 * capability without a plain reason. `app` = the agent has no such feature of its own and the app supplies an equivalent.
 */
export type AgentFeatureState = 'yes' | 'app' | 'no';
export interface AgentFeatureCell { state: AgentFeatureState; note: string }
export type AgentFeatureAgent = (typeof CLI_FEATURES.clis)[number];
export type AgentFeatureId = 'askFirst' | 'effort' | 'context' | 'fork' | 'rewind' | 'limitCard' | 'planLimits' | 'whileWorking';

/** The agents that have a plan-usage reader today (apps/host/src/start-host.ts, `usageMonitor` read). The others say why. */
const PLAN_READERS: readonly AgentFeatureAgent[] = ['claude', 'codex', 'grok', 'cursor', 'antigravity'];
const NO_PLAN_READER: Readonly<Partial<Record<AgentFeatureAgent, string>>> = {
  gemini: 'Gemini does not report a plan window, and the app does not ask Google for your quota with a saved sign-in.',
  kimi: USAGE_READERS.notRead,
  opencode: USAGE_READERS.notRead,
  dsh: USAGE_READERS.notRead,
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
    effortYes: 'Set in Chat options; the levels are the ones the agent lists.',
    contextYes: 'Shown in the chat header after the first reply.',
    forkYes: 'Copies the chat into a new one with its full history.',
    forkApp: (name: string): string => `${name} cannot copy a chat itself, so Fork opens a new ${name} chat with a summary of this one in the message box.`,
    rewindYes: 'Puts files and the conversation back to that message.',
    rewindApp: (name: string, extra: string): string => `${name} cannot go back in a conversation. Reply snapshots put the project files back to any reply.${extra ? ` ${extra}` : ''}`,
    limitYes: 'When the agent stops at a limit, the chat offers Switch agent or Continue when it resets.',
    limitNo: (name: string): string => `${name} does not report a limit the app can recognise, so a limit stop shows as a plain error.`,
    planYes: 'Shown on Activity and in the usage bar.',
    whileSteer: (name: string): string => `${name} reads it at its next step.`,
    whileQueue: (name: string): string => `${name} keeps it in its own queue and runs it next.`,
  },
} as const;

/**
 * IDX-1272: does Ask first really ask before a command that writes? Real probe, 21 Nov 2026, on the owner's Mac with his own settings: a
 * scratch folder, the agent started as the app starts it in Ask first, "printf 'ok' > file" (and `rm -f` for Grok), every request refused.
 * `yes` = a request reached the app and nothing was written. `no` = it ran without asking; the note says so in plain words. Unprobed agents
 * say "not checked" and count as `no` until a probe says otherwise (never assumed safe).
 */
export const ASK_FIRST_PROBE: Readonly<Record<AgentFeatureAgent, { asks: boolean; note: string }>> = {
  claude: { asks: false, note: 'Asks, except for commands your own Claude Code allow rules already permit (Settings in ~/.claude); those run without a card, as in the Claude terminal.' },
  codex: { asks: true, note: 'Asked: the write came as an approval card (codex 0.171.0).' },
  gemini: { asks: true, note: 'Asked: the write came as an approval card (gemini 0.68.0).' },
  grok: { asks: true, note: 'Asked once the app sends the mode itself (grok 1.0.92). Before that, an always-approve setting in your Grok config ran rm with no card.' },
  cursor: { asks: true, note: 'Asked: the write came as an approval card (cursor-agent 2026.10.22).' },
  kimi: { asks: true, note: 'Asked: the write came as an approval card (kimi 0.20.1).' },
  opencode: { asks: true, note: 'Asked, because the app starts OpenCode with its own ask rules for commands and edits (opencode 1.19.5).' },
  dsh: { asks: false, note: 'Not checked on a real DeepSeek Harness yet (not installed here), so the app does not promise it asks.' },
  antigravity: { asks: false, note: 'Not checked in the chat view yet, and a terminal Antigravity chat never asks through the app.' },
};

function cell(agent: AgentFeatureAgent, id: AgentFeatureId): AgentFeatureCell {
  const name = CLI_FEATURES.names[agent];
  const C = AGENT_FEATURES.copy;
  switch (id) {
    case 'askFirst': {
      const p = ASK_FIRST_PROBE[agent];
      return { state: p.asks ? 'yes' : 'no', note: p.note };
    }
    case 'effort':
      return (CLI_FEATURES.effortFrom as readonly string[]).includes(agent) ? { state: 'yes', note: C.effortYes } : { state: 'no', note: CLI_FEATURES.effort[agent] ?? '' };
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
