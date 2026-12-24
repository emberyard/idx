import { randomUUID } from 'node:crypto';
import { ACCOUNT_KIND_INFO, CLI_MARK, type AccountKindId } from '@idx/protocol/config';
import {
  LIMIT_CONTINUE, LIMIT_CONTINUE_COPY, LIMIT_SIM, detectLimitMessage, limitWhenLabel, modelLimitOfNotice, resolveLimitAction,
  type LimitAccount, type LimitDecision, type LimitStep,
} from '@idx/protocol/config-limit-continue';
import type { Message, PermissionMode, Session, SessionKind } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

/** What the host already knows about one account. Metered and Antigravity are never chosen on their own. */
export interface LimitProfile {
  id: string;
  label: string;
  provider: string;
  kind?: string | undefined;
  metered?: boolean | undefined;
  unusable?: boolean | undefined;
  atLimit?: boolean | undefined;
}

export interface LimitContinueDeps {
  db: Db;
  now: () => number;
  log: (message: string) => void;
  settings: () => {
    limitContinueMode?: 'ask' | 'auto' | undefined;
    limitOnHitByProject?: Record<string, 'ask' | 'auto'> | undefined;
    limitFallbackByProject?: Record<string, LimitStep[]> | undefined;
  };
  session: (id: string) => (Pick<Session, 'id' | 'projectId' | 'profileId' | 'kind' | 'status' | 'archived'> & { permissionMode?: PermissionMode | undefined }) | undefined;
  messages: (id: string) => Message[];
  profiles: () => readonly LimitProfile[];
  setAccount: (id: string, profileId: string, meteredConsent?: boolean) => Promise<Session>;
  /** The chat's last turn was refused for a plan limit on its account. */
  stoppedAtLimit: (id: string) => boolean;
  /** The reset time the account's usage report gives, when the notice had none. */
  resetFor?: ((profileId: string) => number | undefined) | undefined;
  send: (id: string, text: string) => Promise<unknown>;
  create: (input: { projectId: string; kind: SessionKind; profileId?: string | undefined; title?: string | undefined; permissionMode?: PermissionMode | undefined }) => Promise<{ id: string }>;
  addRow: (id: string, message: Message) => void;
  /**
   * Hands the hit to the wait. `arm` = the policy chose to wait; false only re-arms a continue the person ticked that hit the limit again.
   * Returns the time of the chat's wait, or undefined when none is armed.
   */
  limitHit: (id: string, hit: { resetsAt?: number | undefined; ts: number; text?: string | undefined }, arm: boolean) => number | undefined;
  /** IDX-1497: the new chat continues `parentId` (both chats show the link). A failure never stops the hand-off. */
  linkChats?: ((parentId: string, childId: string) => void) | undefined;
  /** A worker chat's parent. Absent, or undefined, means this chat is not a worker. The parent account is never changed. */
  parentOf?: ((id: string) => { mainId: string; task?: string | undefined } | undefined) | undefined;
}

const UNATTENDED: readonly PermissionMode[] = ['bypass', 'auto'];

function agentOf(kind: string | undefined, provider: string): string {
  if (kind && Object.prototype.hasOwnProperty.call(ACCOUNT_KIND_INFO, kind)) return ACCOUNT_KIND_INFO[kind as AccountKindId].agent;
  return provider;
}

function accountsOf(list: readonly LimitProfile[]): LimitAccount[] {
  return list.map((p) => {
    const agent = agentOf(p.kind, p.provider);
    return { id: p.id, label: p.label, agent, metered: p.metered === true, antigravity: agent === 'antigravity', unusable: p.unusable, atLimit: p.atLimit };
  });
}

export function toolStillOpen(messages: readonly Message[]): boolean {
  const used = new Set<string>();
  const done = new Set<string>();
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === 'tool_use') used.add(p.id);
      if (p.type === 'tool_result') done.add(p.id);
    }
  }
  for (const id of used) if (!done.has(id)) return true;
  return false;
}

export function lineToSend(kind: string, messages: readonly Message[], open: boolean): string {
  let text: string = LIMIT_CONTINUE_COPY.continueLine;
  if (kind !== 'claude') {
    const tail = messages.filter((m) => m.parentToolUseId === undefined && m.queued !== true);
    const lastUser = [...tail].reverse().find((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text'));
    const answered = lastUser ? tail.some((m) => m.ts >= lastUser.ts && m.id !== lastUser.id && (m.role === 'assistant' || m.role === 'tool')) : true;
    if (lastUser && !answered) {
      const prompt = lastUser.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
      if (prompt) text = prompt;
    }
  }
  if (text.trimStart().startsWith(LIMIT_SIM.prefix)) text = LIMIT_CONTINUE_COPY.continueLine;
  if (open) text = `${text}\n\n${LIMIT_CONTINUE_COPY.toolStill}`;
  return text;
}

function handoffBody(messages: readonly Message[], now: number): string {
  const turns = messages.filter((m) => (m.role === 'user' || m.role === 'assistant') && m.parentToolUseId === undefined);
  const lines: string[] = [];
  for (const m of turns.slice(-8)) {
    const raw = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
    if (!raw || raw.trimStart().startsWith(LIMIT_SIM.prefix)) continue;
    const kept = raw.split('\n').filter((line) => detectLimitMessage(line, now) === null).join('\n').trim();
    if (!kept) continue;
    lines.push(`${m.role === 'user' ? 'Person' : 'Agent'}: ${kept.slice(0, 400)}`);
  }
  const body = `${LIMIT_CONTINUE_COPY.handoffLead}${lines.length > 0 ? `\n\n${lines.join('\n')}` : ''}`;
  return body.length > 6000 ? body.slice(0, 6000) : body;
}

function modeOf(settings: LimitContinueDeps['settings'] extends () => infer R ? R : never, projectId: string): 'ask' | 'auto' {
  const project = settings.limitOnHitByProject?.[projectId];
  if (project === 'ask' || project === 'auto') return project;
  const mode = settings.limitContinueMode;
  return mode === 'ask' || mode === 'auto' ? mode : LIMIT_CONTINUE.defaultMode;
}

const limitNotice = (messages: readonly Message[]): Message | undefined =>
  messages.findLast((m) => m.parts.some((p) => p.type === 'notice' && p.kind === 'limit' && p.limitStatus === 'rejected' && !/extra usage|overage/i.test(p.title)));

/**
 * When a chat hits a usage limit: ask, wait for the reset, continue on another account of the same agent,
 * or hand the work to another agent. Automatic (wait for the reset) is the default; a stored Ask stays. A pay per use account is never chosen here,
 * nor one that is at its limit or signed out. Run without asking and Auto chats only wait.
 */
export class LimitContinueService {
  private tail: Promise<void> = Promise.resolve();
  private readonly seen = new Set<string>();

  constructor(private readonly d: LimitContinueDeps) {}

  /**
   * The person moved the chat to another account by hand. A chat that stood at a limit goes on there, the same way as an automatic move:
   * the line, then what the limit had paused. Read before the move, so asking twice sends once.
   */
  async move(sessionId: string, profileId: string, meteredConsent?: boolean): Promise<Session> {
    const before = this.d.session(sessionId);
    const messages = before ? this.d.messages(sessionId) : [];
    const stopped = before !== undefined && before.profileId !== profileId && before.status !== 'working' && before.status !== 'needs_you'
      && limitNotice(messages) !== undefined && this.d.stoppedAtLimit(sessionId);
    const moved = await this.d.setAccount(sessionId, profileId, meteredConsent);
    if (!stopped || moved.handoff) return moved;
    const label = this.d.profiles().find((p) => p.id === profileId)?.label ?? profileId;
    const text = lineToSend(before.kind, messages, toolStillOpen(messages));
    this.tail = this.tail.then(async () => {
      this.say(sessionId, LIMIT_CONTINUE_COPY.continued(label));
      await this.d.send(sessionId, text);
    }).catch((e: unknown) => {
      this.d.log(`limit continue ${sessionId}: send after the move failed: ${e instanceof Error ? e.message : String(e)}`);
      this.say(sessionId, LIMIT_CONTINUE_COPY.sendFailed);
    });
    return moved;
  }

  /** Run after the limit notice is stored. Never inside the emit that wrote it. */
  onNotice(sessionId: string): void {
    this.tail = this.tail.then(() => this.apply(sessionId)).catch((e: unknown) => {
      this.d.log(`limit continue ${sessionId}: ${e instanceof Error ? e.message : String(e)}`);
    });
  }

  /** Wait until every queued decision, including ones a decision itself queued, has finished. */
  async flush(): Promise<void> {
    for (let i = 0; i < 12; i++) {
      const current = this.tail;
      await current;
      if (this.tail === current) return;
    }
    await this.tail;
  }

  private say(sessionId: string, title: string, link?: string): void {
    const message: Message = {
      id: randomUUID(), sessionId, role: 'system', ts: this.d.now(),
      parts: [{ type: 'notice', kind: 'info', title, ...(link ? { linkSessionId: link } : {}) }],
    };
    this.d.addRow(sessionId, message);
  }

  private async apply(sessionId: string): Promise<void> {
    const session = this.d.session(sessionId);
    if (!session || session.archived) return;
    const messages = this.d.messages(sessionId);
    const notice = limitNotice(messages);
    const part = notice?.parts.find((p) => p.type === 'notice' && p.kind === 'limit' && p.limitStatus === 'rejected');
    if (!notice || !part || part.type !== 'notice') return;
    // ticket 1648: a notice written for another account than the chat's own is not this chat's limit.
    if (part.accountId !== undefined && part.accountId !== session.profileId) return;
    // ticket 1865: one hit can write two limit rows (the event and the reply's words): one pair of notes per chat, account and turn.
    const turn = messages.slice(0, messages.indexOf(notice)).reverse().find((m) => m.role === 'user' && m.parentToolUseId === undefined && m.queued !== true)?.id ?? notice.id;
    const hit = `${sessionId}|${session.profileId}|${turn}`;
    if (this.seen.has(hit)) return;
    this.seen.add(hit);
    const settings = this.d.settings();
    const accounts = accountsOf(this.d.profiles());
    // ticket 1661: a cap on ONE model never moves the chat to another account or agent by itself (the same account's other models work):
    // only the wait is automatic; the person picks "Continue on <model>" on the card.
    const modelOnly = modelLimitOfNotice(part.title, part.detail) !== undefined;
    const order = modelOnly ? [] : (settings.limitFallbackByProject?.[session.projectId] ?? []).slice(0, LIMIT_CONTINUE.maxSteps);
    const now = this.d.now();
    let decision: LimitDecision = resolveLimitAction({
      mode: modeOf(settings, session.projectId),
      unattended: session.permissionMode !== undefined && UNATTENDED.includes(session.permissionMode),
      order, resetsAt: part.resetsAt ?? this.d.resetFor?.(session.profileId), now, currentProfileId: session.profileId, currentAgent: session.kind,
      accounts,
    });
    const open = toolStillOpen(messages);
    const text = lineToSend(session.kind, messages, open);
    const notes = [...decision.notes];
    if (open && !notes.includes(LIMIT_CONTINUE_COPY.toolStill)) notes.push(LIMIT_CONTINUE_COPY.toolStill);
    let outcome: string = LIMIT_CONTINUE_COPY.waitingForYou;
    // What is really armed decides what is said: the wait may be refused (tries used up), or be the person's own tick hitting the limit again.
    const armed = decision.action === 'wait' || decision.action === 'ask'
      ? this.d.limitHit(sessionId, { resetsAt: decision.resetsAt ?? part.resetsAt, ts: notice.ts, text }, decision.action === 'wait')
      : undefined;
    if (armed !== undefined) {
      outcome = LIMIT_CONTINUE_COPY.waiting(limitWhenLabel(armed));
      for (const title of notes) if (title !== LIMIT_CONTINUE_COPY.waitingForYou) this.say(sessionId, title);
      this.say(sessionId, outcome);
    } else if (decision.action === 'account' && decision.profileId) {
      const label = accounts.find((a) => a.id === decision.profileId)?.label ?? decision.profileId;
      try {
        await this.d.setAccount(sessionId, decision.profileId);
        outcome = LIMIT_CONTINUE_COPY.continued(label);
        for (const title of notes) this.say(sessionId, title);
        this.say(sessionId, outcome);
        await this.d.send(sessionId, text);
      } catch (e) {
        this.d.log(`limit continue ${sessionId}: account switch failed: ${e instanceof Error ? e.message : String(e)}`);
        outcome = LIMIT_CONTINUE_COPY.sendFailed;
        for (const title of [...notes, outcome, LIMIT_CONTINUE_COPY.waitingForYou]) this.say(sessionId, title);
      }
    } else if (decision.action === 'agent' && decision.profileId && decision.agent && LIMIT_CONTINUE.agents.includes(decision.agent as (typeof LIMIT_CONTINUE.agents)[number])) {
      const agentName = CLI_MARK.names[decision.agent as keyof typeof CLI_MARK.names] ?? decision.agent;
      try {
        const created = await this.d.create({
          projectId: session.projectId, kind: decision.agent as SessionKind, profileId: decision.profileId,
          title: LIMIT_CONTINUE_COPY.handoffTitle, permissionMode: 'ask',
        });
        try { this.d.linkChats?.(sessionId, created.id); } catch (e) { this.d.log(`limit continue ${sessionId}: link failed: ${e instanceof Error ? e.message : String(e)}`); }
        await this.d.send(created.id, handoffBody(messages, now));
        outcome = LIMIT_CONTINUE_COPY.handed(agentName);
        for (const title of notes) this.say(sessionId, title);
        this.say(sessionId, outcome, created.id);
      } catch (e) {
        this.d.log(`limit continue ${sessionId}: handoff failed: ${e instanceof Error ? e.message : String(e)}`);
        outcome = LIMIT_CONTINUE_COPY.noAgent;
        for (const title of [...notes, outcome, LIMIT_CONTINUE_COPY.waitingForYou]) this.say(sessionId, title);
      }
    } else {
      if (!notes.includes(LIMIT_CONTINUE_COPY.waitingForYou)) notes.push(LIMIT_CONTINUE_COPY.waitingForYou);
      outcome = notes.at(-1) ?? LIMIT_CONTINUE_COPY.waitingForYou;
      for (const title of notes) this.say(sessionId, title);
    }
    const parent = this.d.parentOf?.(sessionId);
    if (parent && parent.mainId !== sessionId) {
      try { this.say(parent.mainId, LIMIT_CONTINUE_COPY.worker(outcome)); } catch (e) {
        this.d.log(`limit continue ${sessionId}: parent note failed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
}
