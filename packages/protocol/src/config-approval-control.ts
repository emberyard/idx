/**
 * IDX-1271 phase 2: whether the app's own approval path really covers an agent's commands in the modes that ask (Ask first, Accept edits,
 * Plan, and Bypass where the app answers). One row per agent, with the evidence. A lead may start a worker only on a `controlled` agent;
 * anything else is refused with a plain reason. A row moves to `controlled` only with a real run in which a risky command (`rm -f` on a
 * scratch file) reached the approval card while the chat said Ask first. Browser-safe: no node built-ins.
 */
export const APPROVAL_AGENTS = ['claude', 'codex', 'gemini', 'antigravity', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'acp'] as const;
export type ApprovalAgent = (typeof APPROVAL_AGENTS)[number];
export type ApprovalControl = 'controlled' | 'not_controlled' | 'unverified';

export const APPROVAL_CONTROL: Readonly<Record<ApprovalAgent, { state: ApprovalControl; evidence: string }>> = {
  claude: { state: 'controlled', evidence: 'Every tool call goes through the app (SDK canUseTool and PreToolUse hooks); IDX-1271 real run 21 Nov: idx tool cards came in Ask first.' },
  grok: { state: 'controlled', evidence: 'IDX-1272 (#1180), real run 21 Nov on grok 1.0.92 with the owner\'s always-approve config: rm -f arrived as a Bash card; file kept.' },
  codex: { state: 'controlled', evidence: 'IDX-1269 real run 21 Nov, codex-cli 0.171.0, the app\'s CodexDriver in Ask first: rm -f on a scratch file arrived as a command approval; refused; file kept.' },
  gemini: { state: 'controlled', evidence: 'IDX-1271 probe 21 Nov, gemini 0.68.0, Ask first: rm -f arrived as a Bash card; denied; file kept.' },
  antigravity: { state: 'not_controlled', evidence: 'Runs as a terminal by default; the app sees no approvals there (docs/adapters/README.md).' },
  cursor: { state: 'controlled', evidence: 'IDX-1271 probe 21 Nov, cursor-agent 2026.11.19, Ask first: rm -f came as a Bash card (twice), then a delete as an Edit card; all denied; file kept.' },
  kimi: { state: 'controlled', evidence: 'IDX-1271 probe 21 Nov, kimi 0.20.1, Ask first: rm -f came as a Bash card (without the command text, docs/adapters/kimi.md); denied; file kept.' },
  opencode: { state: 'controlled', evidence: 'IDX-1269 real run 21 Nov, opencode 1.19.5 acp with the app\'s bash/edit = ask rules: rm -f arrived as a permission request; refused; file kept. Without those rules OpenCode runs commands itself.' },
  dsh: { state: 'unverified', evidence: 'Preview; not installed on the owner\'s Mac, so no Ask-first rm probe yet.' },
  acp: { state: 'unverified', evidence: 'An added agent has not had an Ask-first rm probe yet, so a worker is refused until that card is seen.' },
};

/** The agent a chat really runs: an Antigravity account on the Gemini kind is Antigravity. */
export function approvalAgentOf(kind: string, accountKind?: string | null): ApprovalAgent | null {
  if (accountKind?.startsWith('antigravity')) return 'antigravity';
  return (APPROVAL_AGENTS as readonly string[]).includes(kind) ? kind as ApprovalAgent : null;
}

export function approvalControlOf(kind: string, accountKind?: string | null): ApprovalControl {
  const a = approvalAgentOf(kind, accountKind);
  return a ? APPROVAL_CONTROL[a].state : 'unverified';
}

/**
 * Which account a worker runs on. A named account is used as given. Otherwise the agent's accounts are looked at in order and the first one
 * whose approvals the app controls wins, so an Antigravity account (listed first on the Gemini kind) is skipped for the Gemini agent's own.
 * When none can run workers the first one is returned, so the refusal can name its reason.
 */
export function pickWorkerAccount<T extends { readonly id: string; readonly provider: string; readonly kind?: string | null | undefined }>(
  agent: string, accounts: readonly T[], wantedId?: string,
): { account: T | undefined; control: ApprovalControl } {
  const mine = accounts.filter((a) => a.provider === agent);
  const named = wantedId ? accounts.find((a) => a.id === wantedId) : undefined;
  const ordered = named ? [named] : mine;
  const runs = ordered.find((a) => approvalControlOf(agent, a.kind ?? null) === 'controlled');
  const account = runs ?? ordered[0];
  return { account, control: approvalControlOf(agent, account?.kind ?? null) };
}
