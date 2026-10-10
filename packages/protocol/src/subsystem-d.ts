/**
 * Subsystem D (renderer) additions to the protocol. The lead folds `methodsD` / `eventsD` into
 * subsystem A's `methods` / `events` maps and `RENDERER` into `config.ts` at merge.
 * Self-contained on purpose: this worktree does not have A's entity schemas yet, so payloads that
 * carry A's entities are typed loosely here (see the MERGE notes).
 */
import { z } from 'zod';

/** Renderer behaviour constants (subsystem D). Visual values live in @idx/tokens. */
export const RENDERER = {
  settleAfterMs: 24 * 60 * 60 * 1000,
  toastDurationMs: 5000,
  tooltipDelayMs: 500,
  clockTickMs: 1000,
  historyLimit: 200,
  filePickerLimit: 50,
  paletteLimit: 40,
  terminalInitial: { cols: 80, rows: 24 },
  terminalOnlyCommands: ['login', 'logout', 'plugin', 'hooks', 'memory', 'voice', 'vim', 'theme', 'config', 'doctor'],
  fileUrlScheme: 'idx-file',
  storage: { theme: 'idx.theme', prefs: 'idx.prefs' },
  reconnect: { baseMs: 500, maxMs: 5000 },
} as const;

const Id = z.string().min(1);

/** `/` menu entry, fed by the SDK's `supportedCommands()`. */
export const SlashCommand = z.object({ name: z.string().min(1), description: z.string(), argumentHint: z.string().optional() });
export type SlashCommand = z.infer<typeof SlashCommand>;
/** Model picker entry, fed by the SDK's `supportedModels()` (never hardcoded). */
export const ModelInfo = z.object({ value: z.string().min(1), displayName: z.string(), description: z.string().optional() });
export type ModelInfo = z.infer<typeof ModelInfo>;
/** One file's unified patch for a single assistant turn. */
export const FileDiff = z.object({
  path: z.string().min(1),
  patch: z.string(),
  add: z.number().int().nonnegative(),
  del: z.number().int().nonnegative(),
});
export type FileDiff = z.infer<typeof FileDiff>;

/** Attention gains an optional one-line summary for the needs-you rail. MERGE: `Attention.extend(AttentionSummary.shape)`. */
export const AttentionSummary = z.object({ summary: z.string().optional() });

/** `terminal.open` gains `launch` (subsystem E's handoff shape). MERGE: add `launch: TerminalLaunch.optional()` to its params. */
export const TerminalLaunch = z.object({
  type: z.literal('claude-handoff'),
  sessionId: Id,
  remoteControl: z.boolean(),
});
export type TerminalLaunch = z.infer<typeof TerminalLaunch>;

export const methodsD = {
  'session.commands': {
    params: z.object({ projectId: Id, sessionId: Id.optional() }),
    result: z.array(SlashCommand),
  },
  'session.models': { params: z.object({ profileId: Id }), result: z.array(ModelInfo) },
  'session.diff': { params: z.object({ sessionId: Id, messageId: Id }), result: z.array(FileDiff) },
} as const;

export const eventsD = {
  /** MERGE: `window: Window` (A's entity). */
  'window.changed': z.object({ window: z.looseObject({ id: Id }) }),
} as const;
