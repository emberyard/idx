import { PROTOCOL_VERSION } from '@idx/protocol/config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { RpcServer } from '@idx/protocol/rpc/server';
import type { AttentionService } from './attention/attention-service.js';
import type { ProfileService } from './profiles/profile-service.js';
import type { ProjectService } from './projects/project-service.js';
import type { SessionService } from './sessions/session-service.js';
import type { SettingsService } from './settings/settings-service.js';
import type { WindowService } from './windows/window-service.js';

export interface HostServices {
  profiles: ProfileService;
  projects: ProjectService;
  windows: WindowService;
  attention: AttentionService;
  sessions: SessionService;
  settings: SettingsService;
}

const ok = { ok: true as const };

export function registerCoreHandlers(
  server: Pick<RpcServer, 'handle'>,
  s: HostServices,
  info: { version: string; now: () => number },
): void {
  server.handle('host.ping', () => ({ pong: true as const, ts: info.now() }));
  server.handle('host.version', () => ({ version: info.version, protocol: PROTOCOL_VERSION }));
  server.handle('profile.list', () => s.profiles.listPublic());

  server.handle('project.list', (p) => s.projects.list(p));
  server.handle('project.create', (p) => s.projects.create(p));
  server.handle('project.createSandbox', (p) => s.projects.createSandbox(p));
  server.handle('project.promote', async (p) => {
    await s.sessions.stopProject(p.id);
    return s.projects.promote(p);
  });
  server.handle('project.archive', (p) => s.projects.archive(p.id));
  server.handle('project.open', (p) => s.projects.open(p.id));
  server.handle('project.rename', (p) => s.projects.rename(p.id, p.name));

  server.handle('session.list', (p) => s.sessions.list(p));
  server.handle('session.create', (p) => s.sessions.create(p));
  server.handle('session.quickStart', (p) => s.sessions.quickStart(p));
  server.handle('session.resume', (p) => s.sessions.resume(p.id));
  server.handle('session.fork', (p) => s.sessions.fork(p.id));
  server.handle('session.send', (p) => s.sessions.send(p.id, p.input));
  server.handle('session.interrupt', async (p) => {
    await s.sessions.interrupt(p.id);
    return ok;
  });
  server.handle('session.answerPermission', (p) => s.sessions.answerPermission(p.id, p.permissionId, p.decision));
  server.handle('session.setModel', (p) => s.sessions.setModel(p.id, p.model));
  server.handle('session.setMode', (p) => s.sessions.setMode(p.id, p.mode));
  server.handle('session.rename', (p) => s.sessions.rename(p.id, p.title));
  server.handle('session.archive', (p) => s.sessions.archive(p.id));
  server.handle('session.commands', (p) => s.sessions.commands(p.sessionId));
  server.handle('session.models', (p) => s.sessions.models(p.sessionId));
  // Per-turn diffs need checkpoint-to-checkpoint file snapshots; not built yet. An explicit error
  // (not an empty list) so the Diff view shows "couldn't load" instead of "no changes".
  server.handle('session.diff', () => {
    throw new RpcError(RpcErrorCode.InternalError, 'Per-turn diffs are not available yet');
  });
  server.handle('session.messages', (p) => s.sessions.messages(p.id, { beforeTs: p.beforeTs, limit: p.limit }));

  server.handle('attention.list', () => s.attention.list());
  server.handle('attention.dismiss', (p) => {
    s.attention.dismiss(p.sessionId);
    return ok;
  });

  server.handle('window.register', (p) => s.windows.register(p));
  server.handle('window.saveLayout', (p) => s.windows.saveLayout(p));
  server.handle('window.unregister', (p) => {
    s.windows.unregister(p.id);
    return ok;
  });
  server.handle('window.list', () => s.windows.list());

  server.handle('settings.get', () => s.settings.get());
  server.handle('settings.set', (p) => s.settings.set(p));
}
