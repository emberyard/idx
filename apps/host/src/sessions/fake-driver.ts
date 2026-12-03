import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { appendFileSync, existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { LIMIT_SIM, LIMIT_SIM_LINES } from '@idx/protocol/config-limit-continue';
import type {
  CommandInfo, DriverEvents, McpServerInfo, DriverPermission, IdxPermissionMode, ModelOption, Part, PermissionAnswer, ResumeOptions, SendInput, SessionDriver,
  SessionStatus, StartOptions, StatusEvent,
} from '@idx/protocol/driver';

export interface FakeDriverOptions {
  kind?: SessionDriver['kind'] | undefined;
  /** Reply to every send with working → assistant echo → done (IDX-101: a "?" is done too; permissionPrefix waits). */
  autoReply?: boolean | undefined;
  /** A prompt starting with this asks a Bash permission instead of echoing (dev runs: live approval checks). */
  permissionPrefix?: string | undefined;
  /** IDX-221: a prompt starting with this does a tool call and keeps running until interrupt() (live/unit checks of Stop and Esc). */
  holdPrefix?: string | undefined;
  /**
   * When set (2 or more), a hold prompt emits that many step rows (Bash, Read, Edit, Thinking) and stays on the last Bash
   * until interrupt. Unset keeps the single sleep. Capture sets it through IDX_FAKE_HOLD_STEPS; live checks leave it unset.
   */
  holdSteps?: number | undefined;
  /** A prompt that contains this text also holds, so a capture can send a plain sentence instead of the hold prefix. */
  holdMatch?: string | undefined;
  now?: (() => number) | undefined;
  /** IDX-227: every sent prompt is a file checkpoint (its id = the message id) and `edit <path>` snapshots the old bytes, so `rewindFiles` really restores them (hidden harness, tests). */
  checkpoints?: boolean | undefined;
  /** IDX-199: whether the fake agent takes a message while a turn runs (default: a Claude-kind fake does, a Gemini-kind one does not). */
  midTurn?: boolean | undefined;
  /** IDX-505: the fake agent queues a message sent mid-turn itself (a Grok-like one): it comes back queued with a `queuePosition` and is read after the turn. */
  queuesMidTurn?: boolean | undefined;
}

/** `IDX_FAKE_DRIVER=1` dev runs: a small synthetic `/` menu so the composer can be exercised without the CLI. */
export const FAKE_DEV_COMMANDS: CommandInfo[] = [
  { name: 'review', description: 'Review the current changes', argumentHint: '[focus]', terminalOnly: false },
  { name: 'compact', description: 'Summarise the conversation to free context', argumentHint: '', terminalOnly: false },
  { name: 'init', description: 'Write a CLAUDE.md for this folder', argumentHint: '', terminalOnly: false },
  { name: 'login', description: 'Sign in to your account', argumentHint: '', terminalOnly: true },
];

/** `IDX_FAKE_DRIVER=1` dev runs: synthetic models (never real ids) so the picker can be exercised without the CLI. */
export const FAKE_DEV_MODELS: ModelOption[] = [
  { value: 'default', displayName: 'Default', description: 'Default', supportsAutoMode: true },
  { value: 'fake-large', displayName: 'Fake Large', description: 'Synthetic model for dev runs', supportsAutoMode: true },
  { value: 'fake-small', displayName: 'Fake Small', description: 'Synthetic model for dev runs', supportsAutoMode: false },
  // IDX-76: enough rows that the picker must cap its height and scroll in a short window (live menu-fit check).
  ...['5', '4', '3'].flatMap((v): ModelOption[] => [
    { value: `fake-pro-${v}`, displayName: `fake-pro-${v}`, description: '', supportsAutoMode: false },
    { value: `fake-flash-${v}`, displayName: `fake-flash-${v}`, description: '', supportsAutoMode: false },
    { value: `fake-flash-lite-${v}`, displayName: `fake-flash-lite-${v}`, description: '', supportsAutoMode: false },
    { value: `fake-pro-${v}-preview`, displayName: `fake-pro-${v}-preview`, description: '', supportsAutoMode: false },
  ]),
];

/**
 * Deterministic in-process implementation of the `@idx/protocol/driver` contract, for tests and
 * `IDX_FAKE_DRIVER=1` dev runs. Mirrors the real Claude driver's observable behaviour: `send` emits
 * the user message itself, status events are de-duplicated, failures use `failure` (never `error`).
 */
/** IDX-1626: the old joined shape (text, a bare `---` line, text). */
const MERGED_SHAPE = '\n\n---\n\n';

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
  private readonly holdPrefix: string | undefined;
  private readonly holdSteps: number | undefined;
  private readonly holdMatch: string | undefined;
  /** IDX-221: a held turn is running; messages sent meanwhile wait here (queued) until it is stopped. */
  private held = false;
  private readonly heldQueue: Array<{ id: string; parts: Part[]; now: boolean }> = [];
  readonly midTurnInput: boolean;
  readonly queuesMidTurn: boolean;
  /** IDX-357: takes `SendInput.context` (a Claude or Gemini ACP driver does). */
  acceptsContext = true;
  private heldToolId = '';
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
  private readonly checkpointsOn: boolean;
  /** Checkpoint ids in order; each holds the first-seen pre-edit content (null = the file did not exist) of every file edited under it. */
  private readonly cpOrder: string[] = [];
  private readonly snapshots = new Map<string, Map<string, string | null>>();
  /** Tests: make `rewindFiles` answer this instead of restoring. */
  rewindOverride: { canRewind: boolean; error?: string } | null = null;
  private provider: string | undefined;

  constructor(sessionId: string, opts: FakeDriverOptions = {}) {
    this.sessionId = sessionId;
    this.kind = opts.kind ?? 'claude';
    this.autoReply = opts.autoReply ?? false;
    this.permissionPrefix = opts.permissionPrefix;
    this.holdPrefix = opts.holdPrefix;
    this.holdMatch = opts.holdMatch !== undefined && opts.holdMatch !== '' ? opts.holdMatch : undefined;
    this.holdSteps = opts.holdSteps !== undefined && Number.isInteger(opts.holdSteps) && opts.holdSteps >= 2 ? opts.holdSteps : undefined;
    this.now = opts.now ?? Date.now;
    this.checkpointsOn = opts.checkpoints === true;
    this.midTurnInput = opts.midTurn ?? this.kind === 'claude';
    this.queuesMidTurn = opts.queuesMidTurn === true;
    if (this.queuesMidTurn) this.takeQueued = () => { this.record('takeQueued'); return this.heldQueue.splice(0).map((q) => q.id); };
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
    // A start is a new process. The crash belonged to the one that exited, and it must not stick.
    this.current = { status: 'idle' };
    this.adopt(`fake-${this.sessionId}`);
  }

  async resume(opts: ResumeOptions): Promise<void> {
    this.record('resume', opts);
    if (this.failResume) throw this.failResume;
    const fork = opts.fork ?? false;
    const { providerSessionId, fork: _fork, ...start } = opts;
    this.started = start;
    this.resumedFrom = { providerSessionId, fork };
    this.current = { status: 'idle' };
    this.adopt(fork ? `fake-fork-${this.sessionId}` : providerSessionId);
  }

  async send(input: SendInput): Promise<{ messageId: string }> {
    this.record('send', input);
    // IDX-1626: two messages of the person are never joined into one text with a bare separator (the shape IDX-665 sent).
    if (input.text.includes(MERGED_SHAPE)) throw new Error('fake agent refuses merged messages: send them separately or as a bundle');
    const id = randomUUID();
    const parts: Part[] = [
      { type: 'text', text: input.text },
      ...(input.imagePaths ?? []).map((path): Part => ({ type: 'image', path })),
    ];
    // IDX-665: a redirect stops the running turn first, as every real driver does.
    if (this.held && input.redirect === true) await this.interrupt();
    if (this.held && input.now === true) {
      // IDX-199 Send now: the fake CLI cuts the held turn (its tool "finishes" cleanly, nothing is killed) and runs this next.
      this.held = false;
      this.events.emit('message', {
        id: `tool:${this.heldToolId}`, sessionId: this.sessionId, role: 'tool', ts: this.now(),
        parts: [{ type: 'tool_result', id: this.heldToolId, output: 'slept', isError: false }],
      });
      this.setStatus({ status: 'idle' });
      const next = [...this.heldQueue.splice(0), { id, parts, now: true }];
      this.setStatus({ status: 'working' });
      for (const q of next) this.events.emit('message', { id: q.id, sessionId: this.sessionId, role: 'user', parts: q.parts, ts: this.now() });
      this.events.emit('message', { id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant', parts: [{ type: 'text', text: `echo: ${input.text}` }], ts: this.now() });
      this.setStatus({ status: 'done', attention: 'done' });
      return { messageId: id };
    }
    // A running turn (held) or an open approval/question: the fake CLI queues the message and reads it after the step.
    if ((this.midTurnInput || this.queuesMidTurn) && (this.held || this.pending.size > 0)) {
      if (input.now === true && this.pending.size > 0) {
        // Send now with an approval open: the CLI dismisses the card (never approves it) and runs the message next.
        for (const pid of [...this.pending]) { this.pending.delete(pid); this.finishOnAnswer.delete(pid); this.events.emit('permissionResolved', { id: pid, resolvedAs: 'cancelled' }); }
        this.setStatus({ status: 'working' });
        this.events.emit('message', { id, sessionId: this.sessionId, role: 'user', parts, ts: this.now() });
        this.events.emit('message', { id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant', parts: [{ type: 'text', text: `echo: ${input.text}` }], ts: this.now() });
        this.setStatus({ status: 'done', attention: 'done' });
        return { messageId: id };
      }
      this.heldQueue.push({ id, parts, now: false });
      this.events.emit('message', { id, sessionId: this.sessionId, role: 'user', parts, ts: this.now(), queued: true, queuedAs: 'next', ...(this.queuesMidTurn ? { queuePosition: this.heldQueue.length - 1 } : {}) });
      return { messageId: id };
    }
    const bundled = input.bundle !== undefined && input.bundle.length > 1 ? input.bundle : undefined;
    if (bundled) {
      // One input for the agent, one row per message in the thread (IDX-1626).
      bundled.forEach((m, i) => this.events.emit('message', {
        id: i === 0 ? id : randomUUID(), sessionId: this.sessionId, role: 'user', ts: this.now(),
        parts: [{ type: 'text', text: m.text }, ...(m.imagePaths ?? []).map((path): Part => ({ type: 'image', path }))],
      }));
    } else this.events.emit('message', { id, sessionId: this.sessionId, role: 'user', parts, ts: this.now() });
    if (this.checkpointsOn) {
      this.cpOrder.push(id);
      this.snapshots.set(id, new Map());
      this.events.emit('checkpoint', { messageId: id, checkpointId: id });
    }
    if ((this.holdPrefix !== undefined && input.text.trim().startsWith(this.holdPrefix)) || (this.holdMatch !== undefined && input.text.includes(this.holdMatch))) {
      this.#beginHold();
      return { messageId: id };
    }
    // A real child turn outlives the delegate call. `!pace` (live orchestration only) stays working, then finishes on its own.
    // A worker's first message is the lead brief, then `Task:` and the task: the marker counts at the start of the task too.
    const paced = pacedTask(input.text);
    if (paced !== null) {
      this.setStatus({ status: 'working' });
      const reply = paced.slice('!pace'.length).trim() || 'paced';
      this.events.emit('message', {
        id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant',
        parts: [{ type: 'text', text: `echo: ${reply}` }], ts: this.now(),
      });
      const timer = setTimeout(() => this.setStatus({ status: 'done', attention: 'done' }), 12000);
      timer.unref?.();
      return { messageId: id };
    }
    if (input.text.trim().startsWith('!crash')) {
      const message = input.text.trim().slice('!crash'.length).trim() || 'The agent stopped.';
      this.crash(message);
      return { messageId: id };
    }
    // A simulated usage limit: the sentence the agent would print, then the turn ends in error. No second echo.
    const trimmed = input.text.trim();
    if (trimmed === LIMIT_SIM.prefix || trimmed.startsWith(`${LIMIT_SIM.prefix} `)) {
      const key = trimmed.slice(LIMIT_SIM.prefix.length).trim().toLowerCase();
      const line = LIMIT_SIM_LINES[key];
      if (!line) {
        this.crash(`Unknown limit fixture: ${key}`);
        return { messageId: id };
      }
      this.setStatus({ status: 'working' });
      this.events.emit('message', {
        id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant', ts: this.now(),
        parts: [{ type: 'text', text: LIMIT_SIM.working }],
      });
      if (line.tool) {
        const toolId = `lim-${randomUUID()}`;
        this.events.emit('message', {
          id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant', ts: this.now(),
          parts: [{ type: 'tool_use', id: toolId, name: 'Bash', input: { command: 'sleep 30' } }],
        });
      }
      this.events.emit('message', {
        id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant', ts: this.now(),
        parts: [{ type: 'text', text: line.text }],
      });
      this.crash(line.text, line.code);
      return { messageId: id };
    }
    if (this.permissionPrefix !== undefined && input.text.trim().startsWith(this.permissionPrefix)) {
      this.setStatus({ status: 'working' });
      const pid = randomUUID();
      this.finishOnAnswer.add(pid);
      this.requestPermission({ id: pid, tool: 'Bash', input: { command: input.text.trim().slice(this.permissionPrefix.length).trim() || 'true' } });
      return { messageId: id };
    }
    if (input.text.trim() === '!ctx' || input.text.trim() === '!ctx2') this.#contextProbe(input.text.trim() === '!ctx2');
    // `!ctx=NN`: one context reading at NN% of a 600k window (live captures of the context meter's steps).
    const ctxAt = /^!ctx=(\d{1,3})$/.exec(input.text.trim());
    if (ctxAt) this.#contextAt(Number(ctxAt[1]));
    if (this.autoReply) {
      this.setStatus({ status: 'working' });
      this.events.emit('message', {
        id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant',
        parts: [{ type: 'text', text: `echo: ${input.text}` }], ts: this.now(),
      });
      this.fakeEdit(input.text);
      this.fakeSendFiles(input.text);
      this.setStatus({ status: 'done', attention: 'done' });
    }
    return { messageId: id };
  }

  /** One running Bash (the default), or `holdSteps` finished rows plus one Bash that stays open. */
  #beginHold(): void {
    this.held = true;
    this.setStatus({ status: 'working' });
    const steps = this.holdSteps;
    if (steps === undefined) {
      this.heldToolId = `hold-${randomUUID()}`;
      this.events.emit('message', {
        id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant', ts: this.now(),
        parts: [{ type: 'text', text: 'Working on it.' }, { type: 'tool_use', id: this.heldToolId, name: 'Bash', input: { command: 'sleep 600' } }],
      });
      return;
    }
    // The last row stays open and is a described Bash. Its description is what an agent writes for a command, never the person's message.
    const task = 'Run the layout checks';
    const cycle = ['Bash', 'Read', 'Edit', 'Thinking'] as const;
    const parts: Part[] = [{ type: 'text', text: 'Starting with the quiet column.' }];
    const done: string[] = [];
    for (let i = 0; i < steps - 1; i++) {
      const kind = cycle[i % cycle.length]!;
      if (kind === 'Thinking') {
        parts.push({ type: 'thinking', text: `Thinking about step ${i + 1}.` });
        continue;
      }
      const toolId = `hold-${i}-${randomUUID()}`;
      done.push(toolId);
      parts.push({ type: 'tool_use', id: toolId, name: kind, input: kind === 'Bash' ? { command: `echo step ${i + 1}` } : { file_path: 'apps/renderer/src/chat/ToolStep.tsx', ...(kind === 'Edit' ? { old_string: 'badge', new_string: 'title' } : {}) } });
    }
    this.heldToolId = `hold-${randomUUID()}`;
    parts.push({ type: 'tool_use', id: this.heldToolId, name: 'Bash', input: { command: 'sleep 600', description: task } });
    const ts = this.now();
    this.events.emit('message', { id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant', ts, parts });
    for (const toolId of done) {
      this.events.emit('message', {
        id: `tool:${toolId}`, sessionId: this.sessionId, role: 'tool', ts,
        parts: [{ type: 'tool_result', id: toolId, output: 'ok', isError: false }],
      });
    }
    // The live line's "600.9k in context · 4.1k written so far" (capture only). Absent on the one-step hold.
    this.events.emit('turnUsage', { inputTokens: 600_900, outputTokens: 4_100 });
  }

  #contextAt(pct: number): void {
    const max = 600_000;
    const used = Math.round((max * pct) / 100);
    this.contextFixture = { sessionId: this.sessionId, cli: 'claude', level: 'breakdown', takenAt: this.now(), usedTokens: used, maxTokens: max,
      slices: [{ key: 'messages', tokens: Math.round(used * 0.6) }, { key: 'rules', tokens: Math.round(used * 0.1) }, { key: 'tools', tokens: used - Math.round(used * 0.6) - Math.round(used * 0.1) }] };
    this.events.emit('message', { id: `context:${randomUUID()}`, sessionId: this.sessionId, role: 'system', ts: this.now(), parts: [{ type: 'context', usedTokens: used, maxTokens: max, percentage: pct }] });
  }

  /** Ticket 757 live check: two readings. The second adds the skill "review" and a compaction whose summary stays off the transcript. */
  #contextProbe(second: boolean): void {
    const file = process.env.IDX_CONTEXT_FILE;
    const rules = file ? [{ name: file, tokens: 500 }] : [{ name: 'CLAUDE.md', tokens: 500 }];
    const skills = second
      ? [{ name: 'explain', tokens: 1000 }, { name: 'review', tokens: 2200 }]
      : [{ name: 'explain', tokens: 1000 }];
    this.contextFixture = {
      sessionId: this.sessionId, cli: 'claude', level: 'breakdown', takenAt: this.now(),
      usedTokens: second ? 46_100 : 40_000, maxTokens: 200_000,
      slices: [
        { key: 'messages', tokens: second ? 16_100 : 10_000 },
        { key: 'skills', tokens: second ? 3200 : 1000, items: skills },
        { key: 'rules', tokens: 500, items: rules },
        { key: 'mcp', tokens: 2000, items: [{ name: 'github', tokens: 2000 }] },
      ],
    };
    this.#compactSummary = second ? 'Kept the skill review. Dropped the earlier turns.' : null;
    if (second) {
      this.events.emit('message', {
        id: `compact-${randomUUID()}`, sessionId: this.sessionId, role: 'system', ts: this.now(),
        parts: [{ type: 'notice', kind: 'compact', title: 'Context compacted', preTokens: 75800, postTokens: 13300 }],
      });
    }
    this.events.emit('message', {
      id: `context:${randomUUID()}`, sessionId: this.sessionId, role: 'system', ts: this.now(),
      parts: [{ type: 'context', usedTokens: second ? 46_100 : 40_000, maxTokens: 200_000, percentage: second ? 80 : 75 }],
    });
  }

  async interrupt(): Promise<void> {
    this.record('interrupt');
    if (!this.held) return;
    this.held = false;
    this.events.emit('message', {
      id: `tool:${this.heldToolId}`, sessionId: this.sessionId, role: 'tool', ts: this.now(),
      parts: [{ type: 'tool_result', id: this.heldToolId, output: '[Request interrupted by user for tool use]', isError: true }],
    });
    if (this.queuesMidTurn && this.heldQueue.length > 0) {
      // IDX-665: like Grok (real events 27 Oct: `turn_ended cancelled` then `turn_started` 10-30 ms later): the cancelled turn ends and the
      // next queued prompt starts at once, the chat never leaving Working. It runs (held) until it is stopped too.
      const q = this.heldQueue.shift()!;
      this.events.emit('message', { id: q.id, sessionId: this.sessionId, role: 'user', parts: q.parts, ts: this.now() });
      this.held = true;
      this.heldToolId = `hold-${randomUUID()}`;
      this.setStatus({ status: 'working' });
      this.events.emit('message', {
        id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant', ts: this.now(),
        parts: [{ type: 'text', text: 'Working on the queued one.' }, { type: 'tool_use', id: this.heldToolId, name: 'Bash', input: { command: 'sleep 600' } }],
      });
      return;
    }
    this.setStatus({ status: 'idle' });
    // Like the claude CLI: what was queued runs as the next turn.
    const next = this.heldQueue.splice(0);
    if (next.length === 0) return;
    this.setStatus({ status: 'working' });
    for (const q of next) this.events.emit('message', { id: q.id, sessionId: this.sessionId, role: 'user', parts: q.parts, ts: this.now() });
    this.events.emit('message', { id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant', parts: [{ type: 'text', text: 'echo: queued' }], ts: this.now() });
    this.setStatus({ status: 'done', attention: 'done' });
  }
  /** IDX-665: a Grok-like fake gives back its whole queue (they never run on their own); others have no such call. */
  takeQueued?: () => string[] = undefined;
  /** IDX-63: what cancelQueued answers (tests). */
  cancelAnswer = false;
  /** IDX-63: the link setRemoteControl reports; `fail` makes it throw (tests). */
  remote: { url?: string | undefined; fail?: string | undefined } = {};
  async cancelQueued(messageId: string): Promise<boolean> {
    this.record('cancelQueued', messageId);
    const at = this.heldQueue.findIndex((q) => q.id === messageId);
    if (at >= 0) { this.heldQueue.splice(at, 1); this.events.emit('messageRemoved', { id: messageId }); return true; }
    if (this.cancelAnswer) this.events.emit('messageRemoved', { id: messageId });
    return this.cancelAnswer;
  }
  /** IDX-689: Send now on a queued message, like the Claude driver: withdrawn, then sent again as Send now under a new id. */
  async promoteQueued(messageId: string): Promise<{ id: string } | 'read' | null> {
    this.record('promoteQueued', messageId);
    if (!this.midTurnInput) return null;
    const at = this.heldQueue.findIndex((q) => q.id === messageId);
    if (at < 0) return this.cancelAnswer ? null : 'read';
    const [q] = this.heldQueue.splice(at, 1);
    this.events.emit('messageRemoved', { id: messageId });
    const text = q!.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');
    const r = await this.send({ text, now: true });
    return { id: r.messageId };
  }
  /** ticket 340: what reorderQueued answers as already read (tests). */
  readOnReorder: string[] = [];
  async reorderQueued(order: readonly string[]): Promise<{ order: string[]; read: string[] }> {
    this.record('reorderQueued', [...order]);
    const have = this.heldQueue.map((q) => q.id);
    const wanted = [...new Set([...order.filter((x) => have.includes(x)), ...have])];
    const taken = new Set(this.readOnReorder);
    const rows = wanted.map((x) => this.heldQueue.find((q) => q.id === x)!);
    this.heldQueue.splice(0);
    for (const q of rows) this.events.emit('messageRemoved', { id: q.id });
    const out: string[] = [];
    for (const q of rows) {
      if (taken.has(q.id)) { this.events.emit('message', { id: q.id, sessionId: this.sessionId, role: 'user', parts: q.parts, ts: this.now() }); continue; }
      const id = `r-${randomUUID()}`;
      this.heldQueue.push({ ...q, id });
      out.push(id);
      this.events.emit('message', { id, sessionId: this.sessionId, role: 'user', parts: q.parts, ts: this.now(), queued: true, queuedAs: 'next' });
    }
    return { order: out, read: [...taken].filter((x) => have.includes(x)) };
  }
  async setRemoteControl(enabled: boolean, name?: string): Promise<{ enabled: boolean; sessionUrl?: string | undefined }> {
    this.record('setRemoteControl', enabled, name);
    if (this.remote.fail !== undefined) throw new Error(this.remote.fail);
    return { enabled, ...(enabled && this.remote.url ? { sessionUrl: this.remote.url } : {}) };
  }

  answerPermission(permissionId: string, answer: PermissionAnswer): void {
    this.record('answerPermission', permissionId, answer);
    if (!this.pending.delete(permissionId)) return;
    this.events.emit('permissionResolved', { id: permissionId, resolvedAs: answer.decision === 'elicitation' ? (answer.action === 'accept' ? 'allow' : answer.action === 'decline' ? 'deny' : 'cancelled') : answer.decision });
    if (this.pending.size === 0) this.setStatus({ status: 'working' });
    if (this.finishOnAnswer.delete(permissionId) && this.pending.size === 0) {
      // What was typed while the card was open is read right after the answer, in the same turn (nothing was approved by typing).
      for (const q of this.heldQueue.splice(0)) this.events.emit('message', { id: q.id, sessionId: this.sessionId, role: 'user', parts: q.parts, ts: this.now() });
      this.events.emit('message', { id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant', parts: [{ type: 'text', text: `permission ${answer.decision}` }], ts: this.now() });
      this.setStatus({ status: 'done', attention: 'done' });
    }
  }

  /** IDX-227: restores the bytes the files had before the edits made under `checkpointId` (and later ones). */
  async rewindFiles(checkpointId: string, opts: { dryRun?: boolean | undefined } = {}): Promise<{ canRewind: boolean; error?: string | undefined; filesChanged: string[]; insertions: number; deletions: number }> {
    this.record('rewindFiles', checkpointId, opts);
    if (this.rewindOverride) return { filesChanged: [], insertions: 0, deletions: 0, ...this.rewindOverride };
    const at = this.cpOrder.indexOf(checkpointId);
    if (at < 0) return { canRewind: false, error: 'No file checkpoint found for this message.', filesChanged: [], insertions: 0, deletions: 0 };
    const target = new Map<string, string | null>();
    for (const cp of this.cpOrder.slice(at)) for (const [path, old] of this.snapshots.get(cp) ?? []) if (!target.has(path)) target.set(path, old);
    const filesChanged: string[] = [];
    let insertions = 0;
    let deletions = 0;
    const lines = (t: string | null): number => (t === null || t === '' ? 0 : t.split('\n').length);
    for (const [path, old] of target) {
      const now = existsSync(path) ? readFileSync(path, 'utf8') : null;
      if (now === old) continue;
      filesChanged.push(path);
      deletions += Math.max(0, lines(now) - lines(old));
      insertions += Math.max(0, lines(old) - lines(now));
      if (opts.dryRun === true) continue;
      if (old === null) rmSync(path, { force: true }); else writeFileSync(path, old);
    }
    return { canRewind: true, filesChanged, insertions, deletions };
  }

  async setModel(model: string | undefined): Promise<void> { this.record('setModel', model); }
  async setMode(mode: IdxPermissionMode): Promise<void> { this.record('setMode', mode); }
  async stop(): Promise<void> { this.record('stop'); }
  async supportedModels(): Promise<ModelOption[]> { return this.models; }
  async supportedCommands(): Promise<CommandInfo[]> { return this.commands; }
  async mcpServers(): Promise<McpServerInfo[]> { return this.mcp; }
  /** ticket 202: what the CLI reports about styles / fast mode, and what was applied. */
  chatInfo: { outputStyle?: string; availableOutputStyles: string[]; fastModeState?: 'off' | 'cooldown' | 'on'; fastModeDisabledReason?: string } = { availableOutputStyles: ['default', 'Explanatory'], outputStyle: 'default' };
  async setChatOptions(o: { effort?: string | null | undefined; fastMode?: boolean | null | undefined; outputStyle?: string | null | undefined }): Promise<void> { this.record('setChatOptions', o); }
  async chatOptionsInfo() { return this.chatInfo; }
  /** IDX-537: what contextMap() answers; null = the CLI gave nothing usable. */
  contextFixture: import('@idx/protocol/schemas').ContextMap | null = null;
  /** Ticket 757: the compaction summary the live check's `!ctx2` prompt stores. Not a transcript row. */
  compactSummaryText(): string | null { return this.#compactSummary; }
  #compactSummary: string | null = null;
  async contextMap(): Promise<import('@idx/protocol/schemas').ContextMap | null> { this.record('contextMap'); return this.contextFixture; }
  /** IDX-239: what cliLoaded() answers; null = the CLI gave nothing. */
  loadedFixture: import('@idx/protocol/schemas').CliLoaded | null = null;
  async cliLoaded(): Promise<import('@idx/protocol/schemas').CliLoaded | null> { this.record('cliLoaded'); return this.loadedFixture; }
  mcpFail: string | null = null;
  async reconnectMcpServer(name: string): Promise<void> {
    this.record('reconnectMcpServer', name);
    if (this.mcpFail) throw new Error(this.mcpFail);
    this.mcp = this.mcp.map((s) => (s.name === name ? { ...s, status: 'connected', error: undefined } : s));
  }
  async toggleMcpServer(name: string, enabled: boolean): Promise<void> {
    this.record('toggleMcpServer', name, enabled);
    if (this.mcpFail) throw new Error(this.mcpFail);
    this.mcp = this.mcp.map((s) => (s.name === name ? { ...s, status: enabled ? 'connected' : 'disabled' } : s));
  }
  async stopTask(taskId: string): Promise<void> { this.record('stopTask', taskId); }
  async moveToBackground(toolUseId?: string): Promise<boolean> { this.record('moveToBackground', toolUseId); return toolUseId !== 'nope'; }

  /**
   * `edit <relative path>` (dev runs and tests): appends a line to that file in the session folder the way a real
   * file tool would (fileWillChange first, then the write, then a turn summary with files_changed), so per-turn
   * diffs can be exercised without the CLI.
   */
  private fakeEdit(text: string): void {
    const m = /^edit\s+(\S+)$/.exec(text.trim());
    if (!m || !this.started) return;
    // Resolve symlinks (folder and file) before the containment check, so a link cannot point the write outside cwd.
    let path: string;
    let root: string;
    try {
      root = realpathSync(this.started.cwd);
      const lexical = resolve(this.started.cwd, m[1]!);
      const dir = realpathSync(dirname(lexical));
      path = join(dir, basename(lexical));
      try { path = realpathSync(path); } catch { /* new file */ }
    } catch {
      return; // missing folder: nothing to edit
    }
    if (!path.startsWith(`${root}/`)) return;
    this.events.emit('fileWillChange', { path, toolUseId: `tu-${randomUUID()}` });
    const cp = this.cpOrder.at(-1);
    const snap = cp === undefined ? undefined : this.snapshots.get(cp);
    if (snap && !snap.has(path)) snap.set(path, existsSync(path) ? readFileSync(path, 'utf8') : null);
    appendFileSync(path, `fake edit ${this.now()}\n`);
    this.events.emit('message', {
      id: `turn:${randomUUID()}`, sessionId: this.sessionId, role: 'system',
      parts: [{ type: 'worked', durationMs: 1, toolCount: 1 }, { type: 'files_changed', files: [{ path, add: 1, del: 0 }] }], ts: this.now(),
    });
  }

  /**
   * IDX-152 `sendfile <path> [path…]` (dev runs and tests): the CLI's SendUserFile tool call and its result, as a real
   * session records them (input `{ files, status, display }`, result "N files delivered to user."), then a turn summary.
   */
  private fakeSendFiles(text: string): void {
    const m = /^sendfile\s+(.+)$/.exec(text.trim());
    if (!m) return;
    const files = m[1]!.split(/\s+/);
    const toolId = `tu-${randomUUID()}`;
    this.events.emit('message', {
      id: `a-${randomUUID()}`, sessionId: this.sessionId, role: 'assistant',
      parts: [{ type: 'tool_use', id: toolId, name: 'SendUserFile', input: { files, status: 'normal', display: 'render', caption: 'Fake sent files' } }], ts: this.now(),
    });
    this.events.emit('message', {
      id: `u-${randomUUID()}`, sessionId: this.sessionId, role: 'user',
      parts: [{ type: 'tool_result', id: toolId, output: `${files.length} files delivered to user.`, isError: false }], ts: this.now(),
    });
    this.events.emit('message', {
      id: `turn:${randomUUID()}`, sessionId: this.sessionId, role: 'system',
      parts: [{ type: 'worked', durationMs: 1, toolCount: 1 }], ts: this.now(),
    });
  }

  // ---- test controls ----

  /** Emits a permission request and the needs_you(permission) status, as the real driver does. */
  requestPermission(p: { id: string; tool: string; input?: Record<string, unknown> | undefined; isQuestion?: boolean | undefined; elicitation?: DriverPermission['elicitation'] }): DriverPermission {
    const permission: DriverPermission = {
      id: p.id, sessionId: this.sessionId, tool: p.tool, input: p.input ?? {}, suggestions: [],
      toolUseId: `tu-${p.id}`, allowAlways: p.elicitation === undefined, defaultToNo: false, isQuestion: p.isQuestion ?? false,
      ...(p.elicitation ? { elicitation: p.elicitation } : {}),
    };
    this.pending.add(p.id);
    this.events.emit('permission', permission);
    if (this.pending.has(p.id)) this.setStatus({ status: 'needs_you', attention: 'permission' }); // ticket 838: not when Bypass answered it inside the emit
    return permission;
  }

  /** Simulates the provider process dying: `failure`, then an error status. */
  crash(message: string, code?: string): void {
    // Like the real driver: messages the CLI had not read die with it.
    for (const q of this.heldQueue.splice(0)) this.events.emit('messageRemoved', { id: q.id });
    this.held = false;
    this.events.emit('failure', { message, ...(code ? { code } : {}) });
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

/** The text from `!pace` on, when it opens the message or the task after a lead brief (`…\n\nTask:\n!pace …`); else null. */
export function pacedTask(text: string): string | null {
  const t = text.trim();
  if (t.startsWith('!pace')) return t;
  const task = /(?:^|\n)Task:\n([\s\S]*)$/.exec(t)?.[1]?.trim();
  return task?.startsWith('!pace') ? task : null;
}
