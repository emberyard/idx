import { spawn } from 'node:child_process';
import { TRUST } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { RpcServer } from '@idx/protocol/rpc/server';
import type { HostSettings, MacPane } from '@idx/protocol/schemas';
import { ApprovalService } from '../approvals/approval-service.js';
import type { ProjectService } from '../projects/project-service.js';
import { fullDiskAccess } from './macos.js';
import { listAllowRules, removeAllowRule, trustClaudeFolder, trustGeminiFolder, type TrustRuntime } from './trust-files.js';

export interface ApprovalsRpc {
  setFocus(windowId: string, focused: boolean, sessionId: string | null): void;
  entries(): import('../approvals/approval-service.js').ApprovalEntry[];
  settings: { get(): HostSettings; set(p: { approvalAlwaysAsk: string[] }): HostSettings };
}

export interface TrustDeps {
  approvals?: ApprovalsRpc | undefined;
  projects: Pick<ProjectService, 'get' | 'list'>;
  log: (message: string) => void;
  runtime?: TrustRuntime | undefined;
  /** Opens a URL with macOS `open`; injected in tests (never opens System Settings there). */
  open?: ((url: string) => void) | undefined;
}

/** IDX-169/170 handlers. Only folders the user added as projects are ever trusted. */
export function registerTrust(server: Pick<RpcServer, 'handle'>, d: TrustDeps): void {
  const open = d.open ?? ((url: string) => { spawn('open', [url], { stdio: 'ignore', detached: true }).unref(); });
  server.handle('trust.folder', (p) => {
    const project = d.projects.get(p.projectId);
    const claude = trustClaudeFolder(project.path, d.runtime);
    const gemini = trustGeminiFolder(project.path, d.runtime);
    if (claude === 'trusted' || gemini === 'trusted') d.log(`trust: ${project.path} claude=${claude} gemini=${gemini}`);
    return { claude, gemini };
  });
  server.handle('trust.rules', () => ({
    rules: d.projects.list().flatMap((pr) => listAllowRules(pr.path).map((rule) => ({ projectId: pr.id, projectName: pr.name, rule }))),
  }));
  server.handle('trust.removeRule', (p) => {
    const project = d.projects.get(p.projectId);
    try { return { removed: removeAllowRule(project.path, p.rule) }; } catch (e) {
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
  server.handle('permissions.macos', () => ({ platform: process.platform, fullDisk: fullDiskAccess() }));
  server.handle('permissions.openPane', (p: { pane: MacPane }) => {
    if (process.platform === 'darwin') open(TRUST.panes[p.pane].url);
    return { ok: true as const };
  });
}
