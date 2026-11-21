/**
 * IDX-1271 phase 2: whether the app's own approval path really covers an agent's commands in the modes that ask (Ask first, Accept edits,
 * Plan, and Bypass where the app answers). One row per agent, with the evidence. A lead may start a worker only on a `controlled` agent;
 * anything else is refused with a plain reason. A row moves to `controlled` only with a real run in which a risky command (`rm -f` on a
 * scratch file) reached the approval card while the chat said Ask first. Browser-safe: no node built-ins.
 */
export const APPROVAL_AGENTS = ['claude', 'codex', 'gemini', 'antigravity', 'grok', 'cursor', 'kimi', 'opencode', 'dsh'] as const;
export type ApprovalAgent = (typeof APPROVAL_AGENTS)[number];
export type ApprovalControl = 'controlled' | 'not_controlled' | 'unverified';

export const APPROVAL_CONTROL: Readonly<Record<ApprovalAgent, { state: ApprovalControl; evidence: string }>> = {
  claude: { state: 'controlled', evidence: 'Every tool call goes through the app (SDK canUseTool and PreToolUse hooks); IDX-1271 real run 21 Nov: idx tool cards came in Ask first.' },
  grok: { state: 'controlled', evidence: 'IDX-1272 (#1180), real run 21 Nov on grok 1.0.92 with the owner\'s always-approve config: rm -f arrived as a Bash card; file kept.' },
  codex: { state: 'controlled', evidence: 'IDX-1269 real run 21 Nov, codex-cli 0.171.0, the app\'s CodexDriver in Ask first: rm -f on a scratch file arrived as a command approval; refused; file kept.' },
  gemini: { state: 'controlled', evidence: 'IDX-1269 real run 21 Nov, gemini 0.68.0 --acp in Ask first: rm -f on a scratch file arrived as session/request_permission; refused; file kept.' },
  antigravity: { state: 'not_controlled', evidence: 'Runs as a terminal by default; the app sees no approvals there (docs/adapters/README.md).' },
  cursor: { state: 'controlled', evidence: 'IDX-1269 real run 21 Nov, cursor-agent 2026.11.19 acp in Ask first: rm -f on a scratch file arrived as session/request_permission; refused; file kept.' },
  kimi: { state: 'controlled', evidence: 'IDX-1269 real run 21 Nov, kimi 0.20.1 acp in Ask first: rm -f arrived as session/request_permission (command only in its text, which the card now reads); refused; file kept.' },
  opencode: { state: 'controlled', evidence: 'IDX-1269 real run 21 Nov, opencode 1.19.5 acp with the app\'s bash/edit = ask rules: rm -f arrived as session/request_permission; refused; file kept. Without those rules OpenCode runs commands itself.' },
  dsh: { state: 'unverified', evidence: 'Preview; no Ask-first rm probe yet.' },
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
