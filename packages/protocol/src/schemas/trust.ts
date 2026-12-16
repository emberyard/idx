/** IDX-169/170 Trust & permissions: wire types. Spread into `methods` from one line. */
import { z } from 'zod';
import { BypassNoticeLogEntry, ProjectId } from './entities.js';

const Outcome = z.enum(['trusted', 'already', 'skipped', 'error']);
export type TrustOutcomeWire = z.infer<typeof Outcome>;
export const AllowRule = z.object({ projectId: ProjectId, projectName: z.string(), rule: z.string() });
export type AllowRule = z.infer<typeof AllowRule>;
const QuietCli = z.enum(['claude', 'gemini']);
/** IDX-736: a change can also be a shared-instructions file for Gemini CLI or Cursor. */
const ChangeCli = z.enum(['claude', 'gemini', 'cursor', 'codex']);
/** IDX-623: one change IDX would make in another program's own file, shown before it is made. */
export const OtherFileAsk = z.object({
  projectId: ProjectId, cli: QuietCli, file: z.string(), before: z.array(z.string()), after: z.array(z.string()),
  /** IDX-703: `claude-md-import` = the one `@AGENTS.md` line in the project's CLAUDE.md. Absent = the trust question. */
  kind: z.enum(['trust', 'claude-md-import']).optional(),
});
export type OtherFileAsk = z.infer<typeof OtherFileAsk>;
/** IDX-623: one line of Settings > Files IDX changed. `source: 'earlier'` = found on first run of this version (not recorded then). */
export const OtherFileChange = z.object({
  id: z.string(), at: z.number(), cli: ChangeCli, kind: z.enum(['trust', 'old-backup', 'claude-md-import', 'shared-instructions', 'toolbox']), projectId: z.string().nullable(), projectName: z.string().nullable(),
  file: z.string(), backup: z.string().nullable(), source: z.enum(['idx', 'earlier']), choice: z.enum(['once', 'always']).nullable(),
  undoneAt: z.number().nullable(),
});
export type OtherFileChange = z.infer<typeof OtherFileChange>;
export const MacPane = z.enum(['fullDisk', 'files', 'notifications', 'privacy']);
export type MacPane = z.infer<typeof MacPane>;

export const ApprovalEntry = z.object({
  id: z.string(), ts: z.number(), sessionId: z.string(), tool: z.string(), summary: z.string(),
  level: z.enum(['safe', 'caution', 'serious']), ruleId: z.string(), reason: z.string(),
  outcome: z.enum(['asked', 'held', 'allowed-away', 'allowed-timeout', 'allowed-bypass', 'you-allowed', 'you-denied', 'away-chose']),
  /** IDX-624: answered from a paired phone (`always` = Always allow from the phone). */
  via: z.enum(['phone', 'sidebar']).optional(),
  always: z.boolean().optional(),
  /** IDX-739: held by the Bypass held list (learn key) and the project it was asked in. */
  bypassKey: z.string().optional(),
  projectId: z.string().optional(),
  /** IDX-916: the risky kinds it did in Bypass without a card (it ran and the person was told). */
  notices: z.array(z.object({ category: z.string(), key: z.string(), reason: z.string(), ruleId: z.string() })).optional(),
});
export type ApprovalEntry = z.infer<typeof ApprovalEntry>;

export const trustMethods = {
  /** ticket 190: a window reports whether it is focused and which chat it shows (the judge answers SAFE requests when nobody is looking). */
  'approvals.focus': { params: z.object({ windowId: z.string().min(1), focused: z.boolean(), sessionId: z.string().nullable() }), result: z.object({ ok: z.literal(true) }) },
  /** ticket 190: the judge's recent decisions (Diagnostics ▸ Approvals), newest first, with the rule ids set to always ask. */
  'approvals.log': { params: z.object({}), result: z.object({ entries: z.array(ApprovalEntry), alwaysAsk: z.array(z.string()) }) },
  /** ticket 190: "Always ask for this kind": the judge never answers this rule id. */
  'approvals.alwaysAsk': { params: z.object({ ruleId: z.string().min(1).max(64), on: z.boolean() }), result: z.object({ alwaysAsk: z.array(z.string()) }) },
  /** IDX-916: Settings ▸ Diagnostics ▸ What Bypass did: the risky requests Bypass ran without asking, newest first, and how the person was told. */
  'approvals.bypassLog': { params: z.object({}), result: z.object({ entries: z.array(BypassNoticeLogEntry) }) },
  /** IDX-739: the answer to "Stop asking for <kind> in this project?" (the notice row in the chat). */
  'approvals.bypassOffer': { params: z.object({ sessionId: z.string().min(1), messageId: z.string().min(1), accept: z.boolean() }), result: z.object({ ok: z.boolean() }) },
  /**
   * IDX-623: what IDX would change in Claude Code's / Gemini CLI's own trust file for this project, nothing written. A CLI the
   * user answered "Always" for is kept trusted here (that is the standing yes); "Don't" and already-trusted ask nothing.
   */
  'otherFiles.ask': { params: z.object({ projectId: ProjectId }), result: z.object({ asks: z.array(OtherFileAsk) }) },
  /** IDX-623: the user's answer to one ask. once/always: back up the file into IDX's folder, change the one key, list it. */
  'otherFiles.decide': { params: z.object({ projectId: ProjectId, cli: QuietCli, choice: z.enum(['once', 'always', 'never']), kind: z.enum(['trust', 'claude-md-import']).optional() }), result: z.object({ outcome: Outcome }) },
  /** IDX-623: Settings > Files IDX changed, newest first. */
  'otherFiles.list': { params: z.object({}), result: z.object({ entries: z.array(OtherFileChange) }) },
  /** IDX-623: puts back what was there before (only the one key IDX changed; the file is backed up again first). */
  'otherFiles.undo': { params: z.object({ id: z.string().min(1) }), result: z.object({ entries: z.array(OtherFileChange) }) },
  /** Every "Always allow" rule Claude Code keeps in a project's `.claude/settings.local.json`. */
  'trust.rules': { params: z.object({}), result: z.object({ rules: z.array(AllowRule) }) },
  'trust.removeRule': { params: z.object({ projectId: ProjectId, rule: z.string().min(1) }), result: z.object({ removed: z.boolean() }) },
  /** What IDX can see of its macOS grants, without any prompt. */
  'permissions.macos': { params: z.object({}), result: z.object({ platform: z.string(), fullDisk: z.enum(['granted', 'denied', 'unknown']) }) },
  /** Opens one fixed Privacy & Security pane in System Settings. */
  'permissions.openPane': { params: z.object({ pane: MacPane }), result: z.object({ ok: z.literal(true) }) },
} as const;
