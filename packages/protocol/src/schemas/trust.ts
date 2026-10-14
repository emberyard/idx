/** IDX-169/170 Trust & permissions: wire types. Spread into `methods` from one line. */
import { z } from 'zod';
import { ProjectId } from './entities.js';

const Outcome = z.enum(['trusted', 'already', 'skipped', 'error']);
export type TrustOutcomeWire = z.infer<typeof Outcome>;
export const AllowRule = z.object({ projectId: ProjectId, projectName: z.string(), rule: z.string() });
export type AllowRule = z.infer<typeof AllowRule>;
export const MacPane = z.enum(['fullDisk', 'files', 'notifications', 'privacy']);
export type MacPane = z.infer<typeof MacPane>;

export const trustMethods = {
  /** Marks a project's folder trusted for Claude Code and Gemini CLI (their folder-trust dialogs never appear). Idempotent. */
  'trust.folder': { params: z.object({ projectId: ProjectId }), result: z.object({ claude: Outcome, gemini: Outcome }) },
  /** Every "Always allow" rule Claude Code keeps in a project's `.claude/settings.local.json`. */
  'trust.rules': { params: z.object({}), result: z.object({ rules: z.array(AllowRule) }) },
  'trust.removeRule': { params: z.object({ projectId: ProjectId, rule: z.string().min(1) }), result: z.object({ removed: z.boolean() }) },
  /** What IDX can see of its macOS grants, without any prompt. */
  'permissions.macos': { params: z.object({}), result: z.object({ platform: z.string(), fullDisk: z.enum(['granted', 'denied', 'unknown']) }) },
  /** Opens one fixed Privacy & Security pane in System Settings. */
  'permissions.openPane': { params: z.object({ pane: MacPane }), result: z.object({ ok: z.literal(true) }) },
} as const;
