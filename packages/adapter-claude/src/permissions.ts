import type { CanUseTool, ElicitationRequest, ElicitationResult, OnElicitation, PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import { CLAUDE_PARITY, ELICITATION } from '@idx/protocol/config';
import type { DriverPermission, PermissionAnswer, PermissionResolution } from '@idx/protocol/driver';
import { toSdkMode } from './options.js';

export function alwaysRules(suggestions: PermissionUpdate[]): PermissionUpdate[] | undefined {
  if (suggestions.length === 0) return undefined;
  const local = suggestions.filter((s) => s.destination === 'localSettings');
  if (local.length > 0) return local;
  return suggestions.map((s): PermissionUpdate => (s.type === 'addRules' ? { ...s, destination: 'localSettings' } : s));
}

/** sdk-tools.d.ts types AskUserQuestion answers as strings; the docs join multi-select labels with ", ". */
export function normalizeAnswers(answers: Record<string, string | string[]> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [question, value] of Object.entries(answers ?? {})) out[question] = Array.isArray(value) ? value.join(', ') : value;
  return out;
}

const rememberKey = (tool: string, input: Record<string, unknown>): string => `${tool}\u0000${JSON.stringify(input)}`;

const PERMISSION_DENIED = 'The user denied this action.';
export class UnknownPermissionError extends Error { name = 'UnknownPermissionError'; }

export interface BrokerHooks {
  /** ticket 1921: what the helper with this id is doing, if known. */
  workerName?(agentId: string): string | undefined;
  onRequest(permission: DriverPermission): void;
  onResolved(id: string, resolvedAs: PermissionResolution): void;
}

interface Pending {
  permission: DriverPermission;
  input: Record<string, unknown>;
  suggestions: PermissionUpdate[];
  resolve: (result: PermissionResult) => void;
  /** IDX-234: set for an MCP elicitation; its answer is an ElicitationResult, not a PermissionResult. */
  resolveElicitation?: ((result: ElicitationResult) => void) | undefined;
  /** Removes the abort listener once the card is answered or cancelled. */
  disarm?: (() => void) | undefined;
}

export class PermissionBroker {
  readonly #sessionId: string;
  readonly #hooks: BrokerHooks;
  readonly #pending = new Map<string, Pending>();
  readonly #inflight = new Map<string, Promise<PermissionResult>>();
  readonly #remembered = new Set<string>();

  constructor(sessionId: string, hooks: BrokerHooks) {
    this.#sessionId = sessionId;
    this.#hooks = hooks;
  }

  get pendingCount(): number { return this.#pending.size; }

  readonly canUseTool: CanUseTool = (toolName, input, options) => {
    if (this.#remembered.has(rememberKey(toolName, input))) return Promise.resolve({ behavior: 'allow', updatedInput: input });
    const existing = this.#inflight.get(options.requestId);
    if (existing) return existing;
    const promise = new Promise<PermissionResult>((resolve) => {
      const suggestions = options.suggestions ?? [];
      const isQuestion = toolName === 'AskUserQuestion';
      // IDX-1736: Auto mode's check did not run (askWhenAutoModeCannotCheck). The SDK: "an allow covers this call only", so no "always".
      const unchecked = options.autoModeUnchecked === true;
      const permission: DriverPermission = {
        id: options.requestId, sessionId: this.#sessionId, tool: toolName, input, suggestions, toolUseId: options.toolUseID,
        title: options.title, description: options.description, displayName: options.displayName,
        blockedPath: options.blockedPath, decisionReason: options.decisionReason ?? (unchecked ? CLAUDE_PARITY.autoModeUnchecked.reason : undefined),
        allowAlways: options.suppressAlwaysAllowRule !== true && !isQuestion && !unchecked,
        defaultToNo: options.defaultToNo === true, isQuestion,
        ...(unchecked ? { autoModeUnchecked: true } : {}),
      };
      const worker = options.agentID === undefined ? undefined : this.#hooks.workerName?.(options.agentID);
      if (worker) permission.worker = worker;
      this.#pending.set(permission.id, { permission, input, suggestions, resolve });
      // An already-aborted signal never fires its listener, so the card would sit forever.
      if (options.signal.aborted) { this.#cancel(permission.id, 'Request cancelled'); return; }
      try { this.#hooks.onRequest(permission); }
      catch (err) { this.#pending.delete(permission.id); throw err; }
      const entry = this.#pending.get(permission.id);
      if (entry) entry.disarm = this.#listenAbort(options.signal, permission.id);
    });
    this.#inflight.set(options.requestId, promise);
    // finally() is a second promise. A rejection (the host threw while showing the card) must not escape from it.
    void promise.finally(() => this.#inflight.delete(options.requestId)).catch(() => undefined);
    return promise;
  };

  /**
   * IDX-234: the SDK's `onElicitation` (sdk.d.ts 0.3.299 `OnElicitation`). The request waits as a pending permission until the
   * user answers (accept with the fields / decline / cancel); it is never answered by a rule, a timer or the judge. An abort
   * (the CLI withdrew it) or the session ending resolves it as cancel.
   */
  readonly onElicitation: OnElicitation = (request: ElicitationRequest, options) => {
    const id = options.requestId;
    return new Promise<ElicitationResult>((resolve) => {
      const permission: DriverPermission = {
        id, sessionId: this.#sessionId, tool: ELICITATION.tool, input: {}, suggestions: [], toolUseId: request.elicitationId ?? id,
        title: request.title, description: request.description, displayName: request.displayName ?? request.serverName,
        allowAlways: false, defaultToNo: false, isQuestion: false,
        elicitation: {
          serverName: request.serverName, message: request.message, mode: request.mode === 'url' ? 'url' : 'form',
          url: request.url, elicitationId: request.elicitationId, requestedSchema: request.requestedSchema,
          propertyOrder: Object.keys((request.requestedSchema?.properties as Record<string, unknown> | undefined) ?? {}),
        },
      };
      this.#pending.set(id, { permission, input: {}, suggestions: [], resolve: () => undefined, resolveElicitation: resolve });
      if (options.signal.aborted) { this.#cancel(id, 'Request cancelled'); return; }
      try { this.#hooks.onRequest(permission); }
      catch (err) { this.#pending.delete(id); throw err; }
      const entry = this.#pending.get(id);
      if (entry) entry.disarm = this.#listenAbort(options.signal, id);
    });
  };

  answer(id: string, answer: PermissionAnswer): void {
    const entry = this.#pending.get(id);
    if (!entry) throw new UnknownPermissionError(`No pending permission ${id}`);
    entry.disarm?.();
    this.#pending.delete(id);
    if (entry.resolveElicitation) {
      if (answer.decision !== 'elicitation') { entry.resolveElicitation({ action: 'cancel' }); this.#hooks.onResolved(id, 'cancelled'); return; }
      entry.resolveElicitation(answer.action === 'accept' ? { action: 'accept', content: answer.content ?? {} } : { action: answer.action });
      this.#hooks.onResolved(id, answer.action === 'accept' ? 'allow' : answer.action === 'decline' ? 'deny' : 'cancelled');
      return;
    }
    const { result, resolvedAs } = this.#toResult(entry, answer);
    entry.resolve(result);
    this.#hooks.onResolved(id, resolvedAs);
  }

  cancelAll(reason: string): void {
    for (const id of [...this.#pending.keys()]) this.#cancel(id, reason);
  }

  /** `abort` does not fire for a signal that is already aborted, so that case is handled by the caller. */
  #listenAbort(signal: AbortSignal, id: string): () => void {
    const cancel = (): void => this.#cancel(id, 'Request cancelled');
    signal.addEventListener('abort', cancel, { once: true });
    return () => signal.removeEventListener('abort', cancel);
  }

  #cancel(id: string, reason: string): void {
    const entry = this.#pending.get(id);
    if (!entry) return;
    entry.disarm?.();
    this.#pending.delete(id);
    if (entry.resolveElicitation) entry.resolveElicitation({ action: 'cancel' });
    else entry.resolve({ behavior: 'deny', message: reason, interrupt: true });
    this.#hooks.onResolved(id, 'cancelled');
  }

  #toResult(entry: Pending, answer: PermissionAnswer): { result: PermissionResult; resolvedAs: 'allow' | 'deny' | 'always' } {
    switch (answer.decision) {
      case 'elicitation': // an elicitation answer on a tool request is a mistake of the caller: nothing is allowed
        return { result: { behavior: 'deny', message: PERMISSION_DENIED }, resolvedAs: 'deny' };
      case 'deny':
        return { result: { behavior: 'deny', message: answer.message ?? 'The user denied this action.' }, resolvedAs: 'deny' };
      case 'allow': {
        const updatedInput = entry.permission.isQuestion
          ? { ...entry.input, answers: normalizeAnswers(answer.answers), ...(answer.response !== undefined ? { response: answer.response } : {}) }
          : (answer.updatedInput ?? entry.input);
        // Plan approval (IDX-64): the terminal's "Yes, and …" choices leave plan mode for the chosen mode. The SDK
        // applies a `setMode` update with the allow, before the tool runs, so Claude starts the next step in it.
        const updatedPermissions: PermissionUpdate[] | undefined = answer.mode !== undefined
          ? [{ type: 'setMode', mode: toSdkMode(answer.mode), destination: 'session' }]
          : undefined;
        return { result: { behavior: 'allow', updatedInput, ...(updatedPermissions ? { updatedPermissions } : {}) }, resolvedAs: 'allow' };
      }
      case 'always': {
        if (!entry.permission.allowAlways) return { result: { behavior: 'allow', updatedInput: entry.input }, resolvedAs: 'allow' };
        const rules = alwaysRules(entry.suggestions);
        if (rules === undefined) {
          this.#remembered.add(rememberKey(entry.permission.tool, entry.input));
          return { result: { behavior: 'allow', updatedInput: entry.input }, resolvedAs: 'always' };
        }
        return { result: { behavior: 'allow', updatedInput: entry.input, updatedPermissions: rules }, resolvedAs: 'always' };
      }
    }
  }
}
