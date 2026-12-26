import { z } from 'zod';
import { SCHEDULES } from '../config-schedules.js';
import { Id, PermissionMode, ProjectId, SessionKind } from './entities.js';

/**
 * Host-owned schedules. Distinct from `schedule.list`, which only reads jobs a chat created inside itself.
 */

const Clock = { hour: z.number().int().min(0).max(23), minute: z.number().int().min(0).max(59) };

export const ScheduleCadence = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('daily'), ...Clock }).strict(),
  z.object({ kind: z.literal('weekdays'), ...Clock }).strict(),
  z.object({
    kind: z.literal('hours'),
    every: z.number().int().min(SCHEDULES.everyHours.min).max(SCHEDULES.everyHours.max),
    anchor: z.number().int().nonnegative().optional(),
  }).strict(),
  z.object({ kind: z.literal('once'), at: z.number().int() }).strict(),
  z.object({ kind: z.literal('cron'), expr: z.string().min(1).max(80) }).strict(),
]);
export type ScheduleCadence = z.infer<typeof ScheduleCadence>;

export const ScheduleWhere = z.enum(['new', 'same']);
export const ScheduleShape = z.enum(['one', 'try', 'lead']);
export const ScheduleRunState = z.enum(['running', 'done', 'failed', 'skipped', 'stopped', 'needs_you']);
export type ScheduleRunState = z.infer<typeof ScheduleRunState>;

export const ScheduleDraft = z.object({
  id: Id.optional(),
  projectId: ProjectId,
  prompt: z.string().min(1).max(SCHEDULES.promptMax),
  kind: SessionKind,
  profileId: Id.optional(),
  permissionMode: PermissionMode,
  allowWithoutAsking: z.boolean().optional(),
  cadence: ScheduleCadence,
  where: ScheduleWhere,
  skipIfRunning: z.boolean(),
  stopAfterMinutes: z.number().int().min(SCHEDULES.stopAfter.min).max(SCHEDULES.stopAfter.max).nullable(),
  pauseNearLimit: z.boolean(),
  catchUp: z.boolean(),
  shape: ScheduleShape,
  tryCount: z.number().int().min(SCHEDULES.tryCount.min).max(SCHEDULES.tryCount.max).optional(),
  workerCount: z.number().int().min(SCHEDULES.workerCount.min).max(SCHEDULES.workerCount.max).optional(),
}).strict();
export type ScheduleDraft = z.infer<typeof ScheduleDraft>;

export const ScheduleItem = z.object({
  id: Id,
  projectId: ProjectId,
  prompt: z.string(),
  kind: SessionKind,
  profileId: Id,
  permissionMode: PermissionMode,
  allowWithoutAsking: z.boolean(),
  cadence: ScheduleCadence,
  where: ScheduleWhere,
  sessionId: Id.nullable(),
  skipIfRunning: z.boolean(),
  stopAfterMinutes: z.number().int().nullable(),
  pauseNearLimit: z.boolean(),
  catchUp: z.boolean(),
  shape: ScheduleShape,
  tryCount: z.number().int().nullable(),
  workerCount: z.number().int().nullable(),
  paused: z.boolean(),
  pauseReason: z.string().nullable(),
  pausedBy: z.enum(['you', 'limit']).nullable(),
  nextAt: z.number().int().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  needsYou: z.boolean(),
  /** ticket 1919: due, and starting as soon as this Mac has room. */
  waitingRoom: z.boolean().optional(),
  /** ticket 1972: due, and starting when its own chat is free. */
  waitingChat: z.boolean().optional(),
}).strict();
export type ScheduleItem = z.infer<typeof ScheduleItem>;

export const ScheduleRun = z.object({
  id: Id,
  scheduleId: Id,
  startedAt: z.number().int(),
  finishedAt: z.number().int().nullable(),
  state: ScheduleRunState,
  reason: z.string().nullable(),
  sessionIds: z.array(Id),
}).strict();
export type ScheduleRun = z.infer<typeof ScheduleRun>;

export const SchedulesSnapshot = z.object({
  items: z.array(ScheduleItem),
  runs: z.array(ScheduleRun),
  tryN: z.boolean(),
  lead: z.boolean(),
}).strict();
export type SchedulesSnapshot = z.infer<typeof SchedulesSnapshot>;

export const scheduleMethods = {
  'schedules.list': { params: z.object({}), result: SchedulesSnapshot },
  'schedules.save': { params: ScheduleDraft, result: ScheduleItem },
  'schedules.remove': { params: z.object({ id: Id }).strict(), result: z.object({ ok: z.literal(true) }).strict() },
  'schedules.setPaused': { params: z.object({ id: Id, paused: z.boolean() }).strict(), result: ScheduleItem },
  'schedules.runNow': { params: z.object({ id: Id }).strict(), result: z.object({ run: ScheduleRun }).strict() },
} as const;
