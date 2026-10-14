/** IDX-169/170 Trust & permissions: wire types. Spread into `methods` from one line. */
import { z } from 'zod';
import { ProjectId } from './entities.js';

const Outcome = z.enum(['trusted', 'already', 'skipped', 'error']);
export type TrustOutcomeWire = z.infer<typeof Outcome>;
export const AllowRule = z.object({ projectId: ProjectId, projectName: z.string(), rule: z.string() });
export type AllowRule = z.infer<typeof AllowRule>;
export const MacPane = z.enum(['fullDisk', 'files', 'notifications', 'privacy']);
export type MacPane = z.infer<typeof MacPane>;

export const ApprovalEntry = z.object({
  id: z.string(), ts: z.number(), sessionId: z.string(), tool: z.string(), summary: z.string(),
  level: z.enum(['safe', 'caution', 'serious']), ruleId: z.string(), reason: z.string(),
  outcome: z.enum(['asked', 'held', 'allowed-away', 'allowed-timeout', 'you-allowed', 'you-denied']),
});
export type ApprovalEntry = z.infer<typeof ApprovalEntry>;

export const trustMethods = {
  /** ticket 190: a window reports whether it is focused and which chat it shows (the judge answers SAFE requests when nobody is looking). */
  'approvals.focus': { params: z.object({ windowId: z.string().min(1), focused: z.boolean(), sessionId: z.string().nullable() }), result: z.object({ ok: z.literal(true) }) },
  /** ticket 190: the judge's recent decisions (Diagnostics ▸ Approvals), newest first, with the rule ids set to always ask. */
  'approvals.log': { params: z.object({}), result: z.object({ entries: z.array(ApprovalEntry), alwaysAsk: z.array(z.string()) }) },
  /** ticket 190: "Always ask for this kind": the judge never answers this rule id. */
  'approvals.alwaysAsk': { params: z.object({ ruleId: z.string().min(1).max(64), on: z.boolean() }), result: z.object({ alwaysAsk: z.array(z.string()) }) },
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
