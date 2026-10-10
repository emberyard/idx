import type { CanUseTool, PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk';
import type { DriverPermission, PermissionAnswer, PermissionResolution } from '@idx/protocol/driver';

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

  constructor(sessionId: string, hooks: BrokerHooks) {
    this.#sessionId = sessionId;
    this.#hooks = hooks;
  }

  get pendingCount(): number { return this.#pending.size; }

  readonly canUseTool: CanUseTool = (toolName, input, options) => {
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
      case 'allow':
        return { result: { behavior: 'allow', updatedInput: answer.updatedInput ?? entry.input }, resolvedAs: 'allow' };
      case 'always':
        return { result: { behavior: 'allow', updatedInput: entry.input }, resolvedAs: 'allow' };
    }
  }
}
