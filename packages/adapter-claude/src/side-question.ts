import type { Options, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { SideAnswer, SideExchange } from '@idx/protocol/driver';
import { CLAUDE_SESSION_ENV } from '@idx/protocol/config';
import { SIDE_QUESTION } from '@idx/protocol/config-side-question';
import type { QueryFn, QueryHandle } from './transport.js';

export interface SideAsk { question: string; history: readonly SideExchange[]; signal: AbortSignal }

/** ticket 1887: ask the running CLI (its `side_question` control request). Sends no message and writes nothing to the chat. */
export async function askSide(q: QueryHandle, ask: SideAsk): Promise<SideAnswer> {
  if (typeof q.askSideQuestion !== 'function') throw new Error(SIDE_QUESTION.copy.notSupported);
  ask.signal.throwIfAborted();
  const r = await q.askSideQuestion(ask.question, { signal: ask.signal, ...(ask.history.length > 0 ? { history: ask.history.map((h) => ({ question: h.question, response: h.response })) } : {}) });
  return r === null ? { answer: null, synthetic: false } : { answer: r.response, synthetic: r.synthetic };
}

/**
 * The options of a stopped chat's throwaway fork, from the options its own launch would use (same model, tools and system prompt, so
 * the start of the request matches what the chat sends). Nothing is saved and no hook runs: the CLI would otherwise run the person's
 * session hooks and write the fork's transcript.
 */
export function sideForkOptions(launch: Options, resume: string): Options {
  const env = { ...launch.env };
  delete env[CLAUDE_SESSION_ENV.forcePersistence]; // every chat launch sets it; it would save the fork
  const { sessionId: _id, resumeSessionAt: _at, hooks: _hooks, onElicitation: _elicit, ...rest } = launch;
  return {
    ...rest, env, resume, forkSession: true, persistSession: false, enableFileCheckpointing: false, includeHookEvents: false,
    settings: { ...(typeof launch.settings === 'object' ? launch.settings : {}), disableAllHooks: true },
    canUseTool: async () => ({ behavior: 'deny', message: SIDE_QUESTION.copy.title }),
  };
}

/** Start the throwaway fork, ask it, close it. The prompt stream never yields: no turn is ever started. */
export async function askSideOnFork(query: QueryFn, options: Options, ask: SideAsk): Promise<SideAnswer> {
  ask.signal.throwIfAborted();
  let release = (): void => undefined;
  const idle = new Promise<void>((resolve) => { release = resolve; });
  const nothing = async function* (): AsyncGenerator<SDKUserMessage> { await idle; };
  const q = query({ prompt: nothing(), options });
  const drained = (async () => { for await (const _ of q) { /* progress frames only */ } })().catch(() => undefined);
  let onAbort = (): void => undefined;
  const aborted = new Promise<never>((_, reject) => { onAbort = () => { reject(ask.signal.reason ?? new Error(SIDE_QUESTION.copy.cancelled)); }; });
  ask.signal.addEventListener('abort', onAbort, { once: true });
  const answered = (async () => { await q.initializationResult(); return askSide(q, ask); })();
  void answered.catch(() => undefined);
  try {
    return await Promise.race([answered, aborted]);
  } finally {
    ask.signal.removeEventListener('abort', onAbort);
    release();
    q.close();
    await drained;
  }
}
