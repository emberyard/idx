import { z } from 'zod';
import { LESSONS } from '../config.js';
import { Id, ProjectId } from './entities.js';

/* IDX-522: the lessons ledger. Local, CLI-independent; entries are never deleted. */

export const LessonStatus = z.enum(LESSONS.statuses);

export const LessonEvidence = z.object({
  kind: z.enum(LESSONS.evidenceKinds),
  label: z.string().min(1).max(LESSONS.limits.evidenceLabel),
  /** A message id, a path, a URL or a commit; free text for a note. */
  ref: z.string().min(1).max(LESSONS.limits.evidenceRef),
}).strict();
export type LessonEvidence = z.infer<typeof LessonEvidence>;

export const Lesson = z.object({
  id: Id,
  title: z.string(),
  symptom: z.string(),
  fix: z.string(),
  projectId: ProjectId.nullable(),
  /** The CLI the lesson came from (claude, gemini, ...); null = not tied to one. */
  cli: z.string().nullable(),
  status: LessonStatus,
  evidence: z.array(LessonEvidence),
  /** The chat it was saved from, if any. */
  sessionId: z.string().nullable(),
  /** The newer lesson that contradicts (status disputed) or replaces (status superseded) this one. */
  byId: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
}).strict();
export type Lesson = z.infer<typeof Lesson>;

const text = (max: number) => z.string().trim().min(1).max(max);

export const LessonAddParams = z.object({
  title: text(LESSONS.limits.title),
  symptom: text(LESSONS.limits.symptom),
  fix: text(LESSONS.limits.fix),
  projectId: ProjectId.nullable().optional(),
  cli: z.string().trim().min(1).max(40).nullable().optional(),
  sessionId: Id.optional(),
  evidence: z.array(LessonEvidence).max(LESSONS.limits.evidence).optional(),
  /** Older lessons this one contradicts: each active one becomes disputed (and points here). */
  contradicts: z.array(Id).max(LESSONS.limits.contradicts).optional(),
}).strict();
export type LessonAddParams = z.infer<typeof LessonAddParams>;

export const LessonUpdateParams = z.object({
  id: Id,
  title: text(LESSONS.limits.title).optional(),
  symptom: text(LESSONS.limits.symptom).optional(),
  fix: text(LESSONS.limits.fix).optional(),
  evidence: z.array(LessonEvidence).max(LESSONS.limits.evidence).optional(),
}).strict();

export const LessonSetStatusParams = z.object({
  id: Id,
  status: LessonStatus,
  /** For superseded: the lesson that replaces it. */
  byId: Id.optional(),
}).strict();

export const LessonSearchParams = z.object({
  /** Words; every word must appear in the title, symptom or fix (case-insensitive). Empty = newest first. */
  query: z.string().max(LESSONS.limits.queryChars).optional(),
  projectId: ProjectId.optional(),
  cli: z.string().max(40).optional(),
  /** Default: every status, active first. */
  status: LessonStatus.optional(),
  limit: z.number().int().min(1).max(LESSONS.limits.listMax).optional(),
}).strict();
export type LessonSearchParams = z.infer<typeof LessonSearchParams>;
