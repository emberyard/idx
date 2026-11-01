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
  /** The chat a message / command / file came from: the link back. Older lessons have none. */
  sessionId: Id.optional(),
  /** The message in that chat to scroll to (for a message it is also `ref`; for a file or command, the step that touched it). */
  messageId: Id.optional(),
  /** When that message was sent (ms): lets the chat load just far enough back to find it. */
  at: z.number().int().nonnegative().optional(),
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
  /** A few short words the person gave it; searched like the title. */
  tags: z.array(z.string()),
  /** The chat it was saved from, if any. */
  sessionId: z.string().nullable(),
  /** The newer lesson that contradicts (status disputed) or replaces (status superseded) this one. */
  byId: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
}).strict();
export type Lesson = z.infer<typeof Lesson>;

const text = (max: number) => z.string().trim().min(1).max(max);
const Tags = z.array(z.string().trim().min(1).max(LESSONS.tags.chars)).max(LESSONS.tags.max);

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
  /** Older lessons this one replaces: each active or disputed one becomes superseded (and points here). Nothing is deleted. */
  supersedes: z.array(Id).max(LESSONS.limits.contradicts).optional(),
  tags: Tags.optional(),
}).strict();
export type LessonAddParams = z.infer<typeof LessonAddParams>;

export const LessonUpdateParams = z.object({
  id: Id,
  title: text(LESSONS.limits.title).optional(),
  symptom: text(LESSONS.limits.symptom).optional(),
  fix: text(LESSONS.limits.fix).optional(),
  evidence: z.array(LessonEvidence).max(LESSONS.limits.evidence).optional(),
  tags: Tags.optional(),
}).strict();

export const LessonSetStatusParams = z.object({
  id: Id,
  status: LessonStatus,
  /** For superseded: the lesson that replaces it. */
  byId: Id.optional(),
}).strict();

export const LessonSearchParams = z.object({
  /** Words, ranked best first (BM25 over title, text and tags, newer and active lessons a little higher). Empty = active first, newest first. */
  query: z.string().max(LESSONS.limits.queryChars).optional(),
  projectId: ProjectId.optional(),
  cli: z.string().max(40).optional(),
  /** Default: every status, active first. */
  status: LessonStatus.optional(),
  limit: z.number().int().min(1).max(LESSONS.limits.listMax).optional(),
}).strict();
export type LessonSearchParams = z.infer<typeof LessonSearchParams>;

/** IDX-522: older lessons that look like the same subject but say the opposite of a lesson about to be saved. Read-only. */
export const LessonCheckParams = z.object({
  title: text(LESSONS.limits.title),
  symptom: text(LESSONS.limits.symptom),
  fix: text(LESSONS.limits.fix),
  projectId: ProjectId.nullable().optional(),
  tags: Tags.optional(),
}).strict();
export type LessonCheckParams = z.infer<typeof LessonCheckParams>;

export const LessonConflict = z.object({
  lesson: Lesson,
  score: z.number(),
  kind: z.enum(['words', 'negation']),
  /** For `words`: the stems that are opposite (the new lesson's first). */
  words: z.tuple([z.string(), z.string()]).optional(),
}).strict();
export type LessonConflict = z.infer<typeof LessonConflict>;

/** IDX-522: "Copy as context": the text of the best active lessons for this project and these words. Read-only; the window puts it in the message box. */
export const LessonContextParams = z.object({
  query: z.string().max(LESSONS.limits.queryChars).optional(),
  projectId: ProjectId.nullable().optional(),
  limit: z.number().int().min(1).max(LESSONS.limits.listMax).optional(),
}).strict();
export type LessonContextParams = z.infer<typeof LessonContextParams>;

export const LessonContextResult = z.object({ text: z.string(), ids: z.array(Id) }).strict();
export type LessonContextResult = z.infer<typeof LessonContextResult>;
