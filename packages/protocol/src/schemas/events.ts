import { z } from 'zod';
import { Attention, AttentionKind, Id, Message, Permission, Project, Session, SessionStatus, AppWindow } from './entities.js';

/**
 * Payload of `session.event`. `message` is an upsert keyed by message id (streaming re-sends);
 * `permission` is an upsert keyed by permission id (a resolved one carries `resolvedAs`).
 */
export const SessionEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message'), message: Message }),
  z.object({ type: z.literal('delta'), messageId: Id, kind: z.enum(['text', 'thinking']), text: z.string() }),
  z.object({ type: z.literal('permission'), permission: Permission }),
  z.object({ type: z.literal('status'), status: SessionStatus, attention: AttentionKind.optional(), error: z.string().optional() }),
  z.object({ type: z.literal('session'), session: Session }),
]);
export type SessionEvent = z.infer<typeof SessionEvent>;

export const events = {
  'session.event': z.object({ sessionId: Id, event: SessionEvent }),
  'terminal.data': z.object({ terminalId: Id, data: z.string() }),
  'terminal.exit': z.object({ terminalId: Id, exitCode: z.number().int().nullable() }),
  'attention.changed': z.object({ items: z.array(Attention) }),
  'project.changed': z.object({ project: Project }),
  'files.changed': z.object({ projectId: Id, paths: z.array(z.string()) }),
  /** IDX addition (subsystem D): a window's projects or layout changed. */
  'window.changed': z.object({ window: AppWindow }),
} as const satisfies Record<string, z.ZodType>;

export type EventName = keyof typeof events;
export type EventPayload<E extends EventName> = z.output<(typeof events)[E]>;
