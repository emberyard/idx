import { spawn } from 'node:child_process';
import { TRUST } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { RpcServer } from '@idx/protocol/rpc/server';
import type { MacPane } from '@idx/protocol/schemas';
import type { ProjectService } from '../projects/project-service.js';
import { fullDiskAccess } from './macos.js';
import { listAllowRules, removeAllowRule, trustClaudeFolder, trustGeminiFolder, type TrustRuntime } from './trust-files.js';

export interface TrustDeps {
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
  server.handle('permissions.macos', () => ({ platform: process.platform, fullDisk: fullDiskAccess() }));
  server.handle('permissions.openPane', (p: { pane: MacPane }) => {
    if (process.platform === 'darwin') open(TRUST.panes[p.pane].url);
    return { ok: true as const };
  });
}
