import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import type {
  CommandInfo, DriverEvents, McpServerInfo, DriverPermission, IdxPermissionMode, ModelOption, Part, PermissionAnswer, ResumeOptions, SendInput, SessionDriver,
  SessionStatus, StartOptions, StatusEvent,
} from '@idx/protocol/driver';

export interface FakeDriverOptions {
  kind?: SessionDriver['kind'] | undefined;
  /** Reply to every send with working → assistant echo → done / needs_you(question). */
  autoReply?: boolean | undefined;
  /** A prompt starting with this asks a Bash permission instead of echoing (dev runs: live approval checks). */
  permissionPrefix?: string | undefined;
  now?: (() => number) | undefined;
}

/** `IDX_FAKE_DRIVER=1` dev runs: a small synthetic `/` menu so the composer can be exercised without the CLI. */
export const FAKE_DEV_COMMANDS: CommandInfo[] = [
  { name: 'review', description: 'Review the current changes', argumentHint: '[focus]', terminalOnly: false },
  { name: 'compact', description: 'Summarise the conversation to free context', argumentHint: '', terminalOnly: false },
  { name: 'init', description: 'Write a CLAUDE.md for this folder', argumentHint: '', terminalOnly: false },
  { name: 'login', description: 'Sign in to your account', argumentHint: '', terminalOnly: true },
];

/**
 * Deterministic in-process implementation of the `@idx/protocol/driver` contract, for tests and
 * `IDX_FAKE_DRIVER=1` dev runs. Mirrors the real Claude driver's observable behaviour: `send` emits
 * the user message itself, status events are de-duplicated, failures use `failure` (never `error`).
 */
export class FakeDriver implements SessionDriver {
  readonly kind: SessionDriver['kind'];
  readonly sessionId: string;
  readonly events = new EventEmitter<DriverEvents>();
  readonly calls: Array<{ method: string; args: unknown[] }> = [];
  started: StartOptions | null = null;
  resumedFrom: { providerSessionId: string; fork: boolean } | null = null;
  failStart: Error | null = null;
  failResume: Error | null = null;
  autoReply: boolean;
  private readonly permissionPrefix: string | undefined;
  /** Permissions asked by a permission-prefix prompt: answering one finishes that turn (like a real tool run). */
  private readonly finishOnAnswer = new Set<string>();
  /** What `supportedModels()` reports (tests set synthetic ids; never real model names). */
  models: ModelOption[] = [];
  commands: CommandInfo[] = [];
  /** What `mcpServers()` reports. */
  mcp: McpServerInfo[] = [];
  private readonly now: () => number;
  private readonly pending = new Set<string>();
  private current: StatusEvent = { status: 'idle' };
  private provider: string | undefined;

  constructor(sessionId: string, opts: FakeDriverOptions = {}) {
    this.sessionId = sessionId;
    this.kind = opts.kind ?? 'claude';
    this.autoReply = opts.autoReply ?? false;
    this.permissionPrefix = opts.permissionPrefix;
    this.now = opts.now ?? Date.now;
  }

  get status(): SessionStatus {
    return this.current.status;
  }

  get providerSessionId(): string | undefined {
    return this.provider;
  }

  async start(opts: StartOptions): Promise<void> {
    this.record('start', opts);
    if (this.failStart) throw this.failStart;
    this.started = opts;
    this.adopt(`fake-${this.sessionId}`);
  }

  async resume(opts: ResumeOptions): Promise<void> {
    this.record('resume', opts);
    if (this.failResume) throw this.failResume;
    const fork = opts.fork ?? false;
    const { providerSessionId, fork: _fork, ...start } = opts;
    this.started = start;
    this.resumedFrom = { providerSessionId, fork };
    this.adopt(fork ? `fake-fork-${this.sessionId}` : providerSessionId);
  }

  async send(input: SendInput): Promise<{ messageId: string }> {
    this.record('send', input);
    const id = randomUUID();
    const parts: Part[] = [
      { type: 'text', text: input.text },
      ...(input.imagePaths ?? []).map((path): Part => ({ type: 'image', path })),
    ];
    this.events.emit('message', { id, sessionId: this.sessionId, role: 'user', parts, ts: this.now() });
    if (this.permissionPrefix !== undefined && input.text.trim().startsWith(this.permissionPrefix)) {
      this.setStatus({ status: 'working' });
      const pid = randomUUID();
      this.finishOnAnswer.add(pid);
      this.requestPermission({ id: pid, tool: 'Bash', input: { command: input.text.trim().slice(this.permissionPrefix.length).trim() || 'true' } });
      return { messageId: id };
    }
    if (this.autoReply) {
      this.setStatus({ status: 'working' });
      this.events.emit('message', {
        id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant',
        parts: [{ type: 'text', text: `echo: ${input.text}` }], ts: this.now(),
      });
      this.setStatus(input.text.trim().endsWith('?')
        ? { status: 'needs_you', attention: 'question' }
        : { status: 'done', attention: 'done' });
    }
    return { messageId: id };
  }

  async interrupt(): Promise<void> { this.record('interrupt'); }

  answerPermission(permissionId: string, answer: PermissionAnswer): void {
    this.record('answerPermission', permissionId, answer);
    if (!this.pending.delete(permissionId)) return;
    this.events.emit('permissionResolved', { id: permissionId, resolvedAs: answer.decision });
    if (this.pending.size === 0) this.setStatus({ status: 'working' });
    if (this.finishOnAnswer.delete(permissionId) && this.pending.size === 0) {
      this.events.emit('message', { id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant', parts: [{ type: 'text', text: `permission ${answer.decision}` }], ts: this.now() });
      this.setStatus({ status: 'done', attention: 'done' });
    }
  }

  async setModel(model: string | undefined): Promise<void> { this.record('setModel', model); }
  async setMode(mode: IdxPermissionMode): Promise<void> { this.record('setMode', mode); }
  async stop(): Promise<void> { this.record('stop'); }
  async supportedModels(): Promise<ModelOption[]> { return this.models; }
  async supportedCommands(): Promise<CommandInfo[]> { return this.commands; }
  async mcpServers(): Promise<McpServerInfo[]> { return this.mcp; }

  // ---- test controls ----

  /** Emits a permission request and the needs_you(permission) status, as the real driver does. */
  requestPermission(p: { id: string; tool: string; input?: Record<string, unknown> | undefined; isQuestion?: boolean | undefined }): DriverPermission {
    const permission: DriverPermission = {
      id: p.id, sessionId: this.sessionId, tool: p.tool, input: p.input ?? {}, suggestions: [],
      toolUseId: `tu-${p.id}`, allowAlways: true, defaultToNo: false, isQuestion: p.isQuestion ?? false,
    };
    this.pending.add(p.id);
    this.events.emit('permission', permission);
    this.setStatus({ status: 'needs_you', attention: 'permission' });
    return permission;
  }

  /** Simulates the provider process dying: `failure`, then an error status. */
  crash(message: string): void {
    this.events.emit('failure', { message });
    this.setStatus({ status: 'error', attention: 'error', detail: message });
  }

  setStatus(next: StatusEvent): void {
    if (next.status === this.current.status && next.attention === this.current.attention) return;
    this.current = next;
    this.events.emit('status', next);
  }

  private adopt(providerSessionId: string): void {
    this.provider = providerSessionId;
    this.events.emit('providerSession', { providerSessionId });
  }

  private record(method: string, ...args: unknown[]): void {
    this.calls.push({ method, args });
  }
}
