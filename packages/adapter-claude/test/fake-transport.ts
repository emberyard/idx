import type { CanUseTool, McpServerStatus, ModelInfo, Options, PermissionResult, RewindFilesResult, SDKMessage, SDKUserMessage, SlashCommand } from '@anthropic-ai/claude-agent-sdk';
import type { QueryFn, QueryHandle } from '../src/transport.js';

export type FakePermissionOptions = Omit<Parameters<CanUseTool>[2], 'signal'>;
export type FixtureStep =
  | { kind: 'awaitInput' }
  | { kind: 'emit'; message: SDKMessage }
  | { kind: 'permission'; toolName: string; input: Record<string, unknown>; options: FakePermissionOptions }
  | { kind: 'awaitInterrupt' }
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
  /** getContextUsage() answer (only the fields IDX reads); absent = the call rejects. */
  context?: { totalTokens: number; maxTokens: number; percentage: number };
  initError?: string;
  steps: FixtureStep[];
}
type InitResponse = Awaited<ReturnType<QueryHandle['initializationResult']>>;

export class FakeQuery implements QueryHandle {
  readonly inputs: SDKUserMessage[] = [];
  readonly permissionResults: Array<PermissionResult | null> = [];
  readonly calls: Array<{ method: string; args: unknown[] }> = [];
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

  constructor(fixture: Fixture, prompt: AsyncIterable<SDKUserMessage>, options: Options) {
    this.#fixture = fixture;
    this.#prompt = prompt;
    this.options = options;
    this.#interrupted = new Promise((resolve) => { this.#wake = resolve; });
  }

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
  setPermissionMode(...args: Parameters<QueryHandle['setPermissionMode']>): Promise<void> {
    this.calls.push({ method: 'setPermissionMode', args });
    this.modeChanges.push({ mode: args[0], inputsBefore: this.inputs.length });
    return Promise.resolve();
  }
  setModel(...args: Parameters<QueryHandle['setModel']>): Promise<void> { this.calls.push({ method: 'setModel', args }); return Promise.resolve(); }
  supportedModels(): Promise<ModelInfo[]> { return Promise.resolve(this.#fixture.models ?? []); }
  supportedCommands(): Promise<SlashCommand[]> { return Promise.resolve(this.#fixture.commands ?? []); }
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
  stopTask(taskId: string): Promise<void> { this.calls.push({ method: 'stopTask', args: [taskId] }); return Promise.resolve(); }
  getContextUsage(...args: Parameters<QueryHandle['getContextUsage']>): ReturnType<QueryHandle['getContextUsage']> {
    this.calls.push({ method: 'getContextUsage', args });
    const c = this.#fixture.context;
    if (c === undefined) return Promise.reject(new Error('no context fixture'));
    return Promise.resolve(c as unknown as Awaited<ReturnType<QueryHandle['getContextUsage']>>);
  }
  close(): void { this.closed = true; this.#abort.abort(); this.#wake(); }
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
