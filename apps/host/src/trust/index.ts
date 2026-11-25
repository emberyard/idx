import { spawn } from 'node:child_process';
import { TRUST } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { RpcServer } from '@idx/protocol/rpc/server';
import type { BypassNoticeLogEntry, HostSettings, MacPane } from '@idx/protocol/schemas';
import { ApprovalService } from '../approvals/approval-service.js';
import type { ProjectService } from '../projects/project-service.js';
import { fullDiskAccess } from './macos.js';
import { join } from 'node:path';
import { QUIET_FILES } from '@idx/protocol/config';
import { QuietFiles } from './quiet-files.js';
import { listAllowRules, removeAllowRule, type TrustRuntime } from './trust-files.js';

export interface ApprovalsRpc {
  setFocus(windowId: string, focused: boolean, sessionId: string | null): void;
  entries(): import('../approvals/approval-service.js').ApprovalEntry[];
  settings: { get(): HostSettings; set(p: { approvalAlwaysAsk: string[] }): HostSettings };
  /** IDX-739: the answer to a "Stop asking for <kind> here?" row (the session service updates the row and the setting). */
  answerBypassOffer?: ((sessionId: string, messageId: string, accept: boolean) => boolean) | undefined;
  /** IDX-916: what Bypass ran without asking (Diagnostics ▸ What Bypass did). */
  bypassLog?: (() => BypassNoticeLogEntry[]) | undefined;
}

export interface TrustDeps {
  approvals?: ApprovalsRpc | undefined;
  projects: Pick<ProjectService, 'get' | 'list'>;
  log: (message: string) => void;
  runtime?: TrustRuntime | undefined;
  /** IDX-703: shared context pointers are written for this project (then the CLAUDE.md import is offered). */
  sharing?: ((projectId: string) => boolean) | undefined;
  /** IDX-851: setting `quietFilesAskFirst` (absent = QUIET_FILES.askFirstDefault). */
  askFirst?: (() => boolean) | undefined;
  /** IDX's own data folder: the only place the change list and backups are written (IDX-623). */
  dataDir: string;
  now?: (() => number) | undefined;
  /** Opens a URL with macOS `open`; injected in tests (never opens System Settings there). */
  open?: ((url: string) => void) | undefined;
}

/**
 * IDX-169/170 handlers. Only folders the user added as projects are ever trusted, and (IDX-623) only after the user said yes to the
 * exact change, except that with `quietFilesAskFirst` off (the default, IDX-851) `otherFiles.ask` itself applies the trust change quietly (backup + listed with Undo, no question).
 */
export function registerTrust(server: Pick<RpcServer, 'handle'>, d: TrustDeps): QuietFiles {
  const open = d.open ?? ((url: string) => { spawn('open', [url], { stdio: 'ignore', detached: true }).unref(); });
  const now = d.now ?? Date.now;
  const quiet = new QuietFiles({ dataDir: d.dataDir, projects: d.projects, runtime: d.runtime, sharing: d.sharing, now, log: d.log, askFirst: d.askFirst });
  // First run of this version: list what an earlier IDX wrote (read only). Never fatal to the host.
  try { quiet.scanEarlier(); } catch (e) { d.log(`files: could not list earlier changes: ${(e as Error).message}`); }
  server.handle('otherFiles.ask', (p) => ({ asks: quiet.ask(p.projectId) }));
  server.handle('otherFiles.decide', (p) => ({ outcome: quiet.decide(p.projectId, p.cli, p.choice, p.kind) }));
  server.handle('otherFiles.list', () => ({ entries: quiet.list() }));
  server.handle('otherFiles.undo', (p) => {
    try { return { entries: quiet.undo(p.id) }; } catch (e) { throw new RpcError(RpcErrorCode.InvalidParams, (e as Error).message); }
  });
  server.handle('trust.rules', () => ({
    rules: d.projects.list().flatMap((pr) => listAllowRules(pr.path).map((rule) => ({ projectId: pr.id, projectName: pr.name, rule }))),
  }));
  server.handle('trust.removeRule', (p) => {
    const project = d.projects.get(p.projectId);
    const backup = join(quiet.dir, QUIET_FILES.backupsDir, `${now()}-settings.local.json`);
    try { return { removed: removeAllowRule(project.path, p.rule, backup) }; } catch (e) {
      throw new RpcError(RpcErrorCode.InvalidParams, `Could not edit this project's Claude settings: ${(e as Error).message}`);
    }
  });
  const ap = d.approvals;
  server.handle('approvals.focus', (p) => { ap?.setFocus(p.windowId, p.focused, p.sessionId); return { ok: true as const }; });
  server.handle('approvals.log', () => ({ entries: ap?.entries() ?? [], alwaysAsk: ap?.settings.get().approvalAlwaysAsk ?? [] }));
  server.handle('approvals.alwaysAsk', (p) => {
    if (!ap) return { alwaysAsk: [] };
    const next = ApprovalService.toggleAlwaysAsk(ap.settings.get().approvalAlwaysAsk ?? [], p.ruleId, p.on);
    return { alwaysAsk: ap.settings.set({ approvalAlwaysAsk: next }).approvalAlwaysAsk ?? [] };
  });
  server.handle('approvals.bypassLog', () => ({ entries: ap?.bypassLog?.() ?? [] }));
  server.handle('approvals.bypassOffer', (p) => ({ ok: ap?.answerBypassOffer?.(p.sessionId, p.messageId, p.accept) ?? false }));
  server.handle('permissions.macos', () => ({ platform: process.platform, fullDisk: fullDiskAccess() }));
  server.handle('permissions.openPane', (p: { pane: MacPane }) => {
    if (process.platform === 'darwin') open(TRUST.panes[p.pane].url);
    return { ok: true as const };
  });
  return quiet;
}
