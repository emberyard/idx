import { judgeContextFromWire, type JudgeContext } from '@idx/protocol/approvals';
import { heldShellSteps } from '@idx/protocol/bypass-policy';
import { commandTitle } from '@idx/protocol/command-title';
import { AGENT_CHOICE_LABEL, ELICITATION } from '@idx/protocol/config';
import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import type { Permission, Session } from '@idx/protocol/schemas';
import { questionsOf } from '../steps';

const T = APPROVAL_CARD.copy.titles;

/** The shell command a request runs, when it is one. */
export function commandOf(p: Pick<Permission, 'tool' | 'input'>): string | null {
  const c = (p.input as { command?: unknown } | null)?.command;
  return p.tool === 'Bash' && typeof c === 'string' && c.trim() ? c : null;
}

/** The Mac's working folder for a request, from the wire (the same context the desktop card judges with). */
export function contextOf(p: Pick<Permission, 'judgeCwd' | 'judgeHome'>): JudgeContext | null {
  return p.judgeCwd && p.judgeHome ? judgeContextFromWire(p.judgeCwd, p.judgeHome) : null;
}

/**
 * IDX-1256 (desktop #1140): one plain title per request, from the shared helpers. A command says what it does ("Run tests",
 * "Push commits"); a question, a plan and a form use the shared plain titles; anything else keeps the agent's own title.
 */
export function requestTitle(p: Permission, ctx: JudgeContext | null = contextOf(p)): string {
  if (p.isQuestion) return T.question(Math.max(1, questionsOf(p.input).length));
  if (p.tool === 'ExitPlanMode') return T.plan;
  if (p.elicitation) return ELICITATION.copy.cardTitle;
  const command = commandOf(p);
  if (command) {
    const held = p.held ? heldShellSteps(command, { cwd: '/', home: '/' }).map((h) => h.text) : [];
    return commandTitle(command, ctx, held);
  }
  return p.title ?? p.displayName ?? p.tool;
}

/** The name of the agent that asks, for the small line above a card's title. */
export function askerOf(session: Pick<Session, 'kind'> | undefined): string {
  const k = session?.kind as keyof typeof AGENT_CHOICE_LABEL | undefined;
  return (k && AGENT_CHOICE_LABEL[k]) || AGENT_CHOICE_LABEL.claude;
}
