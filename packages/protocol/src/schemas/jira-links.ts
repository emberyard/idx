import { z } from 'zod';

/** IDX-726 / IDX-627. What the window may know about the Jira connection: never the token, only that one is sealed. */
export const JiraStatus = z.object({
  /** The Labs switch allows it (Off never talks to Jira). */
  enabled: z.boolean(),
  configured: z.boolean(),
  site: z.string().nullable(),
  email: z.string().nullable(),
  /** The masked copy recorded when the token was sealed (e.g. `••••a1b2`); null when none. */
  tokenHint: z.string().nullable(),
});
export type JiraStatus = z.infer<typeof JiraStatus>;

export const JiraIssue = z.object({
  key: z.string().min(1),
  summary: z.string(),
  description: z.string(),
  url: z.string().min(1),
});
export type JiraIssue = z.infer<typeof JiraIssue>;

/** A chat's ticket tag; `summary` is only known when the ticket was loaded in this host run. */
export const ChatTicket = z.object({ key: z.string().min(1), url: z.string().nullable(), summary: z.string().nullable() });
export type ChatTicket = z.infer<typeof ChatTicket>;

export const PrInfo = z.object({
  number: z.number().int().positive(),
  state: z.enum(['OPEN', 'MERGED', 'CLOSED']),
  checks: z.enum(['passing', 'failing', 'pending', 'none']),
  draft: z.boolean(),
  url: z.string().nullable(),
});
export type PrInfo = z.infer<typeof PrInfo>;

/** IDX-1166: one check of a pull request (`gh pr checks --json name,state,bucket,link,workflow,startedAt,completedAt`). */
export const PrCheck = z.object({
  name: z.string(),
  /** GitHub Actions workflow name; empty for a check that is not from Actions. */
  workflow: z.string(),
  /** gh's own state word (`SUCCESS`, `FAILURE`, `IN_PROGRESS`, …). */
  state: z.string(),
  bucket: z.enum(['pass', 'fail', 'pending', 'skipping', 'cancel']),
  link: z.string(),
  /** ISO times; null when gh gives none. */
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
});
export type PrCheck = z.infer<typeof PrCheck>;
