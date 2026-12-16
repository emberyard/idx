import type { CanUseTool, McpServerStatus, ModelInfo, Options, PermissionResult, RewindFilesResult, SDKMessage, SDKUserMessage, SlashCommand } from '@anthropic-ai/claude-agent-sdk';
import type { QueryFn, QueryHandle } from '../src/transport.js';

export type FakePermissionOptions = Omit<Parameters<CanUseTool>[2], 'signal'>;
export type FixtureStep =
  | { kind: 'awaitInput' }
  | { kind: 'emit'; message: SDKMessage }
  | { kind: 'permission'; toolName: string; input: Record<string, unknown>; options: FakePermissionOptions }
  | { kind: 'awaitInterrupt' }
  /** IDX-63: replay the Nth consumed input with ITS uuid (what the CLI does with --replay-user-messages). */
  | { kind: 'replayInput'; index: number }
  /** IDX-63: wait until the host calls cancelAsyncMessage. */
  | { kind: 'awaitCancel' }
  /** Pauses until the test calls `openGate()` (CLI-initiated output with no input, e.g. a background task finishing). */
  | { kind: 'awaitGate' }
  | { kind: 'end' }
  | { kind: 'crash'; error: string };
export interface Fixture {
  name: string;
  sdkVersion: '0.3.296';
  models?: ModelInfo[];
  commands?: SlashCommand[];
  mcp?: McpServerStatus[];
  rewind?: RewindFilesResult;
  /** IDX-63: what cancelAsyncMessage answers (default true). */
  cancelResult?: boolean;
  /** IDX-63: what enableRemoteControl answers; 'missing' removes the method (older SDK). */
  remoteControl?: { session_url?: string } | 'missing';
  /** IDX-78: accountInfo() answer; absent = a fixed Max login. */
  account?: { email?: string; subscriptionType?: string; apiProvider?: 'firstParty' };
  /** getContextUsage() answer (only the fields IDX reads); absent = the call rejects. */
  context?: { totalTokens: number; maxTokens: number; percentage: number };
  /** IDX-537: the answer to getContextUsage({ detail: 'full' }); the fake refuses a category without a `kind` (the SDK always sends one). Absent = the summary `context`. */
  contextFull?: { categories: { name: string; tokens: number; kind?: string }[] } & Record<string, unknown>;
  /** IDX-239: supportedAgents() answer. The fake refuses an agent without name and description (the SDK type requires both). */
  agents?: { name: string; description: string; model?: string }[];
  /** IDX-239: the get_hooks_listing answer; 'missing' removes the method (a CLI/SDK without it). The fake refuses a hook row without event, source and type. */
  hooksListing?: { events?: unknown[]; hooks: Record<string, unknown>[] } | 'missing';
  initError?: string;
  steps: FixtureStep[];
}
type InitResponse = Awaited<ReturnType<QueryHandle['initializationResult']>>;

export class FakeQuery implements QueryHandle {
  readonly inputs: SDKUserMessage[] = [];
  readonly permissionResults: Array<PermissionResult | null> = [];
  readonly calls: Array<{ method: string; args: unknown[] }> = [];
  /** IDX-78: accountInfo() reads (kept out of `calls`, which tests compare exactly). */
  accountInfoCalls = 0;
  /** Each setPermissionMode with the number of user inputs the CLI had consumed at that moment. */
  readonly modeChanges: Array<{ mode: Parameters<QueryHandle['setPermissionMode']>[0]; inputsBefore: number }> = [];
  readonly options: Options;
  closed = false;
  readonly #fixture: Fixture;
  readonly #prompt: AsyncIterable<SDKUserMessage>;
  readonly #abort = new AbortController();
  #wake: () => void = () => {};
  #gate: () => void = () => {};
  readonly #gateOpen = new Promise<void>((resolve) => { this.#gate = resolve; });
  openGate(): void { this.#gate(); }
  readonly #interrupted: Promise<void>;
  #cancelWake: () => void = () => {};
  readonly #cancelled: Promise<void>;

  constructor(fixture: Fixture, prompt: AsyncIterable<SDKUserMessage>, options: Options) {
    this.#fixture = fixture;
    this.#prompt = prompt;
    this.options = options;
    this.#interrupted = new Promise((resolve) => { this.#wake = resolve; });
    this.#cancelled = new Promise((resolve) => { this.#cancelWake = resolve; });
    if (fixture.remoteControl === 'missing') this.enableRemoteControl = undefined;
  }

  cancelAsyncMessage = (uuid: string): Promise<boolean> => {
    this.calls.push({ method: 'cancelAsyncMessage', args: [uuid] });
    this.#cancelWake();
    return Promise.resolve(this.#fixture.cancelResult ?? true);
  };

  enableRemoteControl: ((enabled: boolean, name?: string) => Promise<{ session_url?: string } | undefined>) | undefined = (enabled, name) => {
    this.calls.push({ method: 'enableRemoteControl', args: [enabled, name] });
    const r = this.#fixture.remoteControl;
    return Promise.resolve(enabled && r !== undefined && r !== 'missing' ? r : undefined);
  };

  async *[Symbol.asyncIterator](): AsyncGenerator<SDKMessage, void> {
    const input = this.#prompt[Symbol.asyncIterator]();
    for (const step of this.#fixture.steps) {
      if (this.closed) return;
      switch (step.kind) {
        case 'awaitInput': {
          const next = await input.next();
          if (next.done === true) return;
          this.inputs.push(next.value);
          break;
        }
        case 'emit':
          // The real CLI sends prompt_suggestion only when the query asked for promptSuggestions (SDK 0.3.302 sdk.d.ts).
          if (step.message.type === 'prompt_suggestion' && this.options.promptSuggestions !== true) break;
          yield step.message;
          break;
        case 'permission': {
          const canUseTool = this.options.canUseTool;
          if (!canUseTool) throw new Error(`fixture ${this.#fixture.name} expects canUseTool`);
          this.permissionResults.push(await canUseTool(step.toolName, step.input, { ...step.options, signal: this.#abort.signal }));
          break;
        }
        case 'awaitInterrupt':
          await this.#interrupted;
          break;
        case 'replayInput': {
          const sent = this.inputs[step.index];
          if (!sent) throw new Error(`fixture ${this.#fixture.name}: no input #${step.index} to replay`);
          yield { ...sent, isReplay: true, session_id: 'fake' } as unknown as SDKMessage;
          break;
        }
        case 'awaitCancel':
          await this.#cancelled;
          break;
        case 'awaitGate':
          await Promise.race([this.#gateOpen, this.#interrupted]);
          break;
        case 'end':
          return;
        case 'crash':
          throw new Error(step.error);
      }
    }
  }

  interrupt(): Promise<undefined> { this.calls.push({ method: 'interrupt', args: [] }); this.#wake(); return Promise.resolve(undefined); }
  // SDK 0.3.332: resolves with `{ mode }`, the mode now in effect (or undefined).
  setPermissionMode(...args: Parameters<QueryHandle['setPermissionMode']>): ReturnType<QueryHandle['setPermissionMode']> {
    this.calls.push({ method: 'setPermissionMode', args });
    this.modeChanges.push({ mode: args[0], inputsBefore: this.inputs.length });
    return Promise.resolve({ mode: args[0] });
  }
  setModel(...args: Parameters<QueryHandle['setModel']>): Promise<void> { this.calls.push({ method: 'setModel', args }); return Promise.resolve(); }
  supportedModels(): Promise<ModelInfo[]> { return Promise.resolve(this.#fixture.models ?? []); }
  supportedCommands(): Promise<SlashCommand[]> { return Promise.resolve(this.#fixture.commands ?? []); }
  supportedAgents(): Promise<NonNullable<Fixture['agents']>> {
    this.calls.push({ method: 'supportedAgents', args: [] });
    for (const a of this.#fixture.agents ?? []) if (typeof a.name !== 'string' || typeof a.description !== 'string') return Promise.reject(new Error('supportedAgents: an agent needs name and description'));
    return Promise.resolve(this.#fixture.agents ?? []);
  }
  /** IDX-239: a runtime-only control request in the real SDK; absent when the fixture says 'missing'. */
  get getHooksListing(): (() => Promise<unknown>) | undefined {
    const l = this.#fixture.hooksListing;
    if (l === 'missing') return undefined;
    return () => {
      this.calls.push({ method: 'getHooksListing', args: [] });
      for (const h of l?.hooks ?? []) if (typeof h.event !== 'string' || typeof h.source !== 'string' || typeof h.type !== 'string') return Promise.reject(new Error('get_hooks_listing: a hook row needs event, source and type'));
      return Promise.resolve({ events: l?.events ?? [], hooks: l?.hooks ?? [], eventCatalog: [] });
    };
  }
  mcpServerStatus(): Promise<McpServerStatus[]> { return Promise.resolve(this.#fixture.mcp ?? []); }
  rewindFiles(...args: Parameters<QueryHandle['rewindFiles']>): Promise<RewindFilesResult> {
    this.calls.push({ method: 'rewindFiles', args });
    return Promise.resolve(this.#fixture.rewind ?? { canRewind: false, error: 'no rewind fixture' });
  }
  initializationResult(): Promise<InitResponse> {
    if (this.#fixture.initError !== undefined) return Promise.reject(new Error(this.#fixture.initError));
    return Promise.resolve({
      commands: this.#fixture.commands ?? [], agents: [], output_style: 'default', available_output_styles: [],
      models: this.#fixture.models ?? [], account: {},
    } as unknown as InitResponse);
  }
  /** IDX-78: the SDK's accountInfo() (a local control request); the fixture's `account`, or a fixed Max login. */
  accountInfo(): Promise<{ email?: string; subscriptionType?: string; apiProvider?: 'firstParty' }> {
    this.accountInfoCalls++;
    return Promise.resolve(this.#fixture.account ?? { email: 'me@example.com', subscriptionType: 'Claude Max', apiProvider: 'firstParty' });
  }
  reconnectMcpServer(name: string): Promise<void> { this.calls.push({ method: 'reconnectMcpServer', args: [name] }); return Promise.resolve(); }
  toggleMcpServer(name: string, enabled: boolean): Promise<void> { this.calls.push({ method: 'toggleMcpServer', args: [name, enabled] }); return Promise.resolve(); }
  applyFlagSettings(...args: Parameters<QueryHandle['applyFlagSettings']>): Promise<void> { this.calls.push({ method: 'applyFlagSettings', args }); return Promise.resolve(); }
  backgroundTasks(toolUseId?: string): Promise<boolean> { this.calls.push({ method: 'backgroundTasks', args: [toolUseId] }); return Promise.resolve(toolUseId !== 'nope'); }
  stopTask(taskId: string): Promise<void> { this.calls.push({ method: 'stopTask', args: [taskId] }); return Promise.resolve(); }
  getContextUsage(...args: Parameters<QueryHandle['getContextUsage']>): ReturnType<QueryHandle['getContextUsage']> {
    this.calls.push({ method: 'getContextUsage', args });
    // IDX-537: the real SDK takes only these two details; a typo is a bug in the caller, not something to answer.
    const detail = args[0]?.detail;
    if (detail !== undefined && detail !== 'summary' && detail !== 'full') return Promise.reject(new Error(`getContextUsage: unknown detail ${String(detail)}`));
    if (detail === 'full' && this.#fixture.contextFull) {
      for (const cat of this.#fixture.contextFull.categories) if (!['used', 'free', 'buffer', 'deferred'].includes(String(cat.kind))) return Promise.reject(new Error(`getContextUsage: category "${cat.name}" has no valid kind`));
      return Promise.resolve(this.#fixture.contextFull as unknown as Awaited<ReturnType<QueryHandle['getContextUsage']>>);
    }
    const c = this.#fixture.context;
    if (c === undefined) return Promise.reject(new Error('no context fixture'));
    return Promise.resolve(c as unknown as Awaited<ReturnType<QueryHandle['getContextUsage']>>);
  }
  close(): void { this.closed = true; this.#abort.abort(); this.#wake(); this.#cancelWake(); }
}

export class FakeTransport {
  readonly queries: FakeQuery[] = [];
  readonly #fixtures: Fixture[];
  constructor(...fixtures: Fixture[]) { this.#fixtures = fixtures; }
  readonly query: QueryFn = ({ prompt, options }) => {
    const fixture = this.#fixtures.shift();
    if (!fixture) throw new Error('FakeTransport: no fixture left for query()');
    const q = new FakeQuery(fixture, prompt, options);
    this.queries.push(q);
    return q;
  };
  get last(): FakeQuery {
    const q = this.queries.at(-1);
    if (!q) throw new Error('FakeTransport: no query yet');
    return q;
  }
}

export const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
export async function until(predicate: () => boolean, label = 'condition'): Promise<void> {
  for (let i = 0; i < 200; i += 1) { if (predicate()) return; await tick(); }
  throw new Error(`timed out waiting for ${label}`);
}
