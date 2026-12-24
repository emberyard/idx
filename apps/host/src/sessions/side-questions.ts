import type { SideAnswer, SideExchange } from '@idx/protocol/driver';
import type { Session } from '@idx/protocol/schemas';
import { SIDE_QUESTION } from '@idx/protocol/config-side-question';
import { CLI_FEATURES } from '@idx/protocol/config';
import { redactCliOutput } from '@idx/protocol/observability';
import { invalid } from '../errors.js';

export interface SideQuestionDeps {
  session(id: string): Session;
  /** Labs: side questions for this project. */
  allowed(projectId: string): boolean;
  /** Ask the chat's CLI: the running one, or a throwaway fork. Never adds to the chat. */
  answer(session: Session, input: { question: string; history: readonly SideExchange[]; signal: AbortSignal }): Promise<SideAnswer>;
  /** One asked question, for the usage ledger (ids only, never text). */
  record(session: Session): void;
  timeoutMs?: number | undefined;
}

export interface SideQuestionResult extends SideAnswer { cancelled: boolean }

/**
 * ticket 1887: side questions. Nothing is stored and nothing reaches the chat. One question per chat is in flight: a new one cancels
 * the old one, and the window (or closing the chat) can cancel it. No retry and no question of its own: each one uses the plan.
 */
export class SideQuestions {
  readonly #runs = new Map<string, { requestId: string; abort: AbortController }>();
  constructor(private readonly deps: SideQuestionDeps) {}

  async ask(p: { id: string; requestId: string; question: string; history: readonly SideExchange[] }): Promise<SideQuestionResult> {
    const session = this.deps.session(p.id);
    if (session.kind !== 'claude') throw invalid(CLI_FEATURES.claudeOnlyReason.sideQuestion(CLI_FEATURES.names[session.kind as keyof typeof CLI_FEATURES.names] ?? session.kind));
    if (!this.deps.allowed(session.projectId)) throw invalid(SIDE_QUESTION.copy.off);
    if (session.providerSessionId === undefined) throw invalid(SIDE_QUESTION.copy.notStarted);
    this.cancelChat(p.id);
    const abort = new AbortController();
    this.#runs.set(p.id, { requestId: p.requestId, abort });
    const late = new Error(SIDE_QUESTION.copy.timedOut);
    const timer = setTimeout(() => { abort.abort(late); }, this.deps.timeoutMs ?? SIDE_QUESTION.timeoutMs);
    timer.unref?.();
    this.deps.record(session);
    try {
      const r = await this.deps.answer(session, { question: p.question, history: p.history.slice(-SIDE_QUESTION.maxHistory), signal: abort.signal });
      return abort.signal.aborted ? stopped() : { answer: r.answer === null ? null : r.answer.slice(0, SIDE_QUESTION.maxAnswerChars), synthetic: r.synthetic, cancelled: false };
    } catch (err) {
      if (abort.signal.aborted && abort.signal.reason !== late) return stopped();
      throw invalid(abort.signal.reason === late ? late.message : redactCliOutput(err instanceof Error ? err.message : String(err)));
    } finally {
      clearTimeout(timer);
      if (this.#runs.get(p.id)?.abort === abort) this.#runs.delete(p.id);
    }
  }

  cancel(id: string, requestId: string): { ok: true } {
    if (this.#runs.get(id)?.requestId === requestId) this.cancelChat(id);
    return { ok: true };
  }

  cancelChat(id: string): void {
    this.#runs.get(id)?.abort.abort(new Error(SIDE_QUESTION.copy.cancelled));
    this.#runs.delete(id);
  }
}

const stopped = (): SideQuestionResult => ({ answer: null, synthetic: false, cancelled: true });
