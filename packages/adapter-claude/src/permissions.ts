import type { CanUseTool, PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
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

export class UnknownPermissionError extends Error { name = 'UnknownPermissionError'; }

export interface BrokerHooks {
  onRequest(permission: DriverPermission): void;
  onResolved(id: string, resolvedAs: PermissionResolution): void;
}

interface Pending {
  permission: DriverPermission;
  input: Record<string, unknown>;
  suggestions: PermissionUpdate[];
  resolve: (result: PermissionResult) => void;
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
      const permission: DriverPermission = {
        id: options.requestId, sessionId: this.#sessionId, tool: toolName, input, suggestions, toolUseId: options.toolUseID,
        title: options.title, description: options.description, displayName: options.displayName,
        blockedPath: options.blockedPath, decisionReason: options.decisionReason,
        allowAlways: options.suppressAlwaysAllowRule !== true && !isQuestion,
        defaultToNo: options.defaultToNo === true, isQuestion,
      };
      this.#pending.set(permission.id, { permission, input, suggestions, resolve });
      options.signal.addEventListener('abort', () => this.#cancel(permission.id, 'Request cancelled'), { once: true });
      this.#hooks.onRequest(permission);
    });
    this.#inflight.set(options.requestId, promise);
    void promise.finally(() => this.#inflight.delete(options.requestId));
    return promise;
  };

  answer(id: string, answer: PermissionAnswer): void {
    const entry = this.#pending.get(id);
    if (!entry) throw new UnknownPermissionError(`No pending permission ${id}`);
    this.#pending.delete(id);
    const { result, resolvedAs } = this.#toResult(entry, answer);
    entry.resolve(result);
    this.#hooks.onResolved(id, resolvedAs);
  }

  cancelAll(reason: string): void {
    for (const id of [...this.#pending.keys()]) this.#cancel(id, reason);
  }

  #cancel(id: string, reason: string): void {
    const entry = this.#pending.get(id);
    if (!entry) return;
    this.#pending.delete(id);
    entry.resolve({ behavior: 'deny', message: reason, interrupt: true });
    this.#hooks.onResolved(id, 'cancelled');
  }

  #toResult(entry: Pending, answer: PermissionAnswer): { result: PermissionResult; resolvedAs: 'allow' | 'deny' | 'always' } {
    switch (answer.decision) {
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
