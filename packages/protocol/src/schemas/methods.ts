import { z } from 'zod';
import {
  Attention, Bounds, FileDiff, FileEntry, ModelInfo, SlashCommand, Id, Message, PanelLayout, Permission, PermissionDecision, PermissionMode,
  Profile, Project, Session, SessionKind, Timestamp, UserInput, AppWindow,
} from './entities.js';

export interface MethodSpec {
  readonly params: z.ZodType;
  readonly result: z.ZodType;
}

const Empty = z.object({});
const ById = z.object({ id: Id });
export const Ok = z.object({ ok: z.literal(true) });
const Cols = z.number().int().positive();
const Rows = z.number().int().positive();

export const methods = {
  'host.ping': { params: Empty, result: z.object({ pong: z.literal(true), ts: Timestamp }) },
  'host.version': { params: Empty, result: z.object({ version: z.string(), protocol: z.number().int() }) },
  'profile.list': { params: Empty, result: z.array(Profile) },

  'project.list': { params: z.object({ includeArchived: z.boolean().optional() }), result: z.array(Project) },
  'project.create': { params: z.object({ path: z.string().min(1), name: z.string().min(1).optional() }), result: Project },
  'project.createSandbox': { params: z.object({ name: z.string().optional() }), result: Project },
  'project.promote': { params: z.object({ id: Id, destDir: z.string().min(1) }), result: Project },
  'project.archive': { params: ById, result: Project },
  'project.open': { params: ById, result: Project },

  'session.list': {
    params: z.object({ projectId: Id.optional(), includeArchived: z.boolean().optional() }),
    result: z.array(Session),
  },
  'session.create': {
    params: z.object({
      projectId: Id,
      kind: SessionKind,
      profileId: Id.optional(),
      title: z.string().optional(),
      model: z.string().min(1).optional(),
      permissionMode: PermissionMode.optional(),
    }),
    result: Session,
  },
  'session.resume': { params: ById, result: Session },
  'session.fork': { params: ById, result: Session },
  'session.send': { params: z.object({ id: Id, input: UserInput }), result: z.object({ messageId: Id }) },
  'session.interrupt': { params: ById, result: Ok },
  /** Maps to the driver contract's `PermissionAnswer` `{ decision }`. */
  'session.answerPermission': {
    params: z.object({ id: Id, permissionId: Id, decision: PermissionDecision }),
    result: Permission,
  },
  'session.setModel': { params: z.object({ id: Id, model: z.string().min(1) }), result: Session },
  'session.setMode': { params: z.object({ id: Id, mode: PermissionMode }), result: Session },
  'session.rename': { params: z.object({ id: Id, title: z.string().min(1) }), result: Session },
  'session.archive': { params: ById, result: Session },
  /** IDX addition: history page (ascending) + unresolved permissions. */
  'session.messages': {
    params: z.object({ id: Id, beforeTs: Timestamp.optional(), limit: z.number().int().positive().max(1000).optional() }),
    result: z.object({ messages: z.array(Message), pendingPermissions: z.array(Permission) }),
  },

  /** IDX additions (subsystem D): `/` menu, model picker, per-turn diff. */
  'session.commands': {
    params: z.object({ projectId: Id, sessionId: Id.optional() }),
    result: z.array(SlashCommand),
  },
  'session.models': {
    params: z.object({ profileId: Id.optional(), sessionId: Id.optional() }),
    result: z.array(ModelInfo),
  },
  'session.diff': { params: z.object({ sessionId: Id, messageId: Id }), result: z.array(FileDiff) },

  'terminal.open': {
    params: z.object({
      projectId: Id,
      sessionId: Id.optional(),
      command: z.string().min(1).optional(),
      args: z.array(z.string()).optional(),
      cols: Cols,
      rows: Rows,
    }),
    result: z.object({ terminalId: Id }),
  },
  'terminal.write': { params: z.object({ terminalId: Id, data: z.string() }), result: Ok },
  'terminal.resize': { params: z.object({ terminalId: Id, cols: Cols, rows: Rows }), result: Ok },
  'terminal.close': { params: z.object({ terminalId: Id }), result: Ok },

  'files.tree': { params: z.object({ projectId: Id, dir: z.string().optional() }), result: z.array(FileEntry) },
  'files.read': {
    params: z.object({ projectId: Id, path: z.string().min(1) }),
    result: z.object({
      path: z.string(),
      encoding: z.enum(['utf8', 'base64']),
      content: z.string(),
      size: z.number().int().nonnegative(),
    }),
  },
  'files.watch': { params: z.object({ projectId: Id, watch: z.boolean() }), result: Ok },

  'attention.list': { params: Empty, result: z.array(Attention) },
  'attention.dismiss': { params: z.object({ sessionId: Id }), result: Ok },

  'window.register': {
    params: z.object({
      id: Id.optional(),
      bounds: Bounds,
      projectIds: z.array(Id).default([]),
      activeProjectId: Id.nullable().default(null),
      layout: PanelLayout.default({}),
    }),
    result: AppWindow,
  },
  'window.saveLayout': {
    params: z.object({
      id: Id,
      bounds: Bounds.optional(),
      projectIds: z.array(Id).optional(),
      activeProjectId: Id.nullable().optional(),
      layout: PanelLayout.optional(),
    }),
    result: AppWindow,
  },
  /** IDX addition: a closed window leaves the restore set. */
  'window.unregister': { params: ById, result: Ok },
  'window.list': { params: Empty, result: z.array(AppWindow) },
} as const satisfies Record<string, MethodSpec>;

export type MethodName = keyof typeof methods;
/** What callers send (defaults optional). */
export type MethodParams<M extends MethodName> = z.input<(typeof methods)[M]['params']>;
/** What handlers receive (defaults applied). */
export type MethodParamsParsed<M extends MethodName> = z.output<(typeof methods)[M]['params']>;
export type MethodResult<M extends MethodName> = z.output<(typeof methods)[M]['result']>;
