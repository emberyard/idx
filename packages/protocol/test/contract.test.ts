import { describe, expect, expectTypeOf, it } from 'vitest';
import { PERMISSION_MODE_IDS, PERMISSION_MODES, PHONE_REMOTE, TAB_MODE_MARK, TRUST_LEVELS } from '../src/config.js';
import { AWAY_ANSWER } from '../src/config-away.js';
import { PanelLayout, PermissionMode, type Project } from '../src/schemas/entities.js';
import { methods, type MethodParams, type MethodResult } from '../src/schemas/methods.js';
import { SessionEvent, events } from '../src/schemas/events.js';

const SPEC_METHODS = [
  'project.list', 'project.create', 'project.createSandbox', 'project.promote', 'project.archive', 'project.open',
  'session.list', 'session.create', 'session.resume', 'session.fork', 'session.rewindPlan', 'session.rewind', 'session.snapshotPlan', 'session.snapshotRestore', 'session.snapshotUndo', 'session.snapshotFileDiff', 'session.lineWhy', 'session.find', 'session.send', 'session.interrupt',
  'session.cancelQueued', 'session.promoteQueued', 'session.takeQueued', 'session.reorderQueued', 'session.restorePaused', 'session.returnToChat', 'session.transcript', 'session.keepChatBranch', 'session.startOver', 'session.continueOnSignIn', 'session.startInFolder', 'session.setPhoneAccess', 'session.phoneState', 'session.measured', 'session.terminalChats', 'session.importTerminal', 'session.terminalConversations', 'session.useConversation', 'claude.defaults', 'codex.check',
  'diagnostics.info', 'db.status', 'db.backupNow', 'db.setBackupKeep', /* IDX-549 */ 'hideStored.status', 'hideStored.count', 'hideStored.apply', 'hideStored.stop', /* ticket 1909 */ 'metrics.week', 'metrics.record', 'usage.status', 'smoke.last', 'usage.daily', 'usage.spend', 'usage.costBar', 'usage.event', /* ticket 1583 */ 'signals.feature', 'signals.pending', 'usage.reset', 'usage.export', /* ticket 1937 */ 'usage.helpers', /* IDX-747 */ 'usage.recheck', 'usage.samples', 'usage.eaters', /* IDX-1595 */ 'usage.messages.totals', 'usage.messages.activity', 'usage.resets', 'usage.ledgerHealth', /* IDX-972 */ 'usage.activity', 'usage.activityExport', 'usage.macStatus' /* ticket 1526 */, /* ticket 1165 */ 'schedule.list', /* ticket 506 */ 'supervisor.list', /* ticket 1923 */ 'supervisor.wait', /* IDX-1604 */ 'running.list', 'running.resources', 'running.stop', 'running.clear', /* IDX-1765 */ 'restart.cutOff', 'restart.cutOffDismiss', /* ticket 1926 */ 'restart.preview', /* ticket 540 */ 'usage.timeline', /* IDX-732 */ 'time.status', 'time.summary', 'time.session', 'time.insights', 'release.event', 'time.presence', 'time.reset', 'time.export',
  'session.answerPermission', 'session.setModel', 'session.setMode', 'session.rename', 'session.archive',
  'terminal.open', 'terminal.write', 'terminal.resize', 'terminal.close',
  'files.tree', 'files.read', 'files.watch', 'files.watchDirs', 'files.gitStatus', 'files.convertImage', 'attention.list', 'attention.dismiss', 'attention.markUnread', 'attention.seen', 'ui.openChatResult',
  'window.register', 'window.saveLayout', 'window.list', 'profile.list', 'host.ping', 'host.version', 'host.hello',
];
const ADDED_METHODS = ['modelPicks.get', 'modelPicks.setStar', 'modelPicks.setMark', 'modelPicks.import', 'incidents.list', 'incidents.record', 'account.create', 'account.update', 'account.delete', 'account.status', 'account.consent', 'account.usage', 'account.details', 'account.lastStatus', 'account.diagnose', 'account.repair', 'account.info', 'account.setNote', 'account.validateFolder', 'account.claudeSignIns', 'account.validateSlot', 'account.sharing', 'account.setSharing', 'account.relinkShare', 'account.revealFolder', 'account.folderState', 'account.retiredFolders', 'account.revealRetired', 'account.deleteFolder', 'account.dismissFolder', 'account.models', 'account.checkEndpoint', 'account.checkGateway', 'account.localOffer', 'session.setAccount', 'session.messages', 'window.unregister', 'files.reveal', 'session.commands', 'session.models', 'session.diff',
  'session.quickStart', 'project.rename', 'settings.get', 'settings.set', 'settings.reset', 'rules.get', 'rules.forChat', 'defaults.get', 'defaults.set', 'defaults.texts', 'intel.preview', 'intel.apply', 'intel.remove', 'session.setPinned', 'session.sideAsk', 'session.sideCancel', 'session.toolOutput',
  'session.unarchive', 'project.unarchive', 'archive.takeNotice', 'project.saveAsProject', 'project.delete', 'project.setPinned', 'project.reorderPinned', 'profile.setEnv', 'session.search', 'search.status', 'search.setEnabled', 'search.rebuild', 'prompt.history', 'session.revert', 'mcp.status', 'session.contextMap', 'session.contextChanges', 'session.cliLoaded', 'mcp.reconnect', 'mcp.toggle', 'mcp.call', 'mcp.state', 'mcp.undo', 'mcp.memory.decide', 'connections.overview', 'session.setChatOptions', 'session.moveToBackground', 'session.chatOptionsInfo', 'session.smartSummarise', 'session.smartModels', // IDX-1132, IDX-1553
  'secrets.status', 'secrets.provide', 'secrets.reset', 'host.info', 'host.previewPorts', 'project.clone', 'claude.check', 'gemini.check', 'gemini.adoptShellKey', 'grok.check', 'cursor.check', 'codex.safety', 'codex.verify', 'kimi.check', 'opencode.check', 'opencode.providers', 'opencode.saveProvider', 'dsh.check', 'shellEnv.status', 'shellEnv.refresh',
  'view.list', 'view.open', 'view.move', 'view.close', 'view.locate',
  'session.continueAfterRestart', 'session.dismissRestart', 'runstate.snapshot', // IDX-422
  'session.restartCarriedOn', // ticket 1382
  'session.stopTask', 'session.jobTail', 'session.runShell', 'session.stopShell', 'draft.editCreate', 'draft.editRead', 'draft.editDiscard', 'terminal.rerun', 'terminal.foreground', 'terminal.clear',
  // IDX-114 (temporary): Pick projects from Yantra.
  'yantra.detect', 'yantra.projects', 'yantra.add',
  'safety.get', 'safety.set', 'safety.import', // IDX-412
  'labs.get', 'labs.set', 'rollback.losses', // IDX-708
  'power.keepAwake', // IDX-699
  'power.chatAwake', // IDX-1265: keep the Mac awake for one chat
  'project.cards', // IDX-706
  'instructions.status', 'instructions.preview', 'instructions.apply', // IDX-736
  'syncCheck.run', // IDX-520
  'compare.canCopy', 'compare.list', 'compare.start', 'compare.get', 'compare.runTests', 'compare.keep', 'compare.discard', 'compare.steer', 'compare.stop', 'compare.note', 'compare.pick', 'compare.archive', 'compare.keepRun', 'compare.cleanup', // IDX-597
  'bgAgents.list', 'bgAgents.stop', 'bgAgents.peek', // IDX-236
  'found.list', 'found.scan', 'found.ignore', 'found.restore', 'found.config', 'found.setConfig', // IDX-725
  'jira.status', 'jira.save', 'jira.clear', 'jira.issue', 'jira.tag', 'jira.chat', 'pr.status', // IDX-726 / IDX-627
  'voice.status', 'voice.transcribe', 'voice.config', 'voice.save', 'voice.clearKey', 'voice.test', // IDX-1247 voice notes
  'phone.attachment.put', 'session.image', // IDX-1113 pictures from a phone
  'phone.find.answer', 'phone.find.clear', 'phone.find.later', // IDX-1356 the owner's click on the find prompt, and clearing a turned-away phone (desktop only)
  'session.changes', 'session.revertUndo', 'review.get', 'review.accept', 'review.comment', 'review.sendComments', 'git.status', 'git.commitPlan', 'git.commit', 'git.undoCommit', 'git.renameBranch', 'pr.plan', 'pr.create', 'pr.checks', 'pr.failureReport', 'pr.sendFailure', 'pr.rerunFailed', 'pr.shipHold', // IDX-1166
  'otherFiles.ask', 'otherFiles.decide', 'otherFiles.list', 'otherFiles.undo', 'trust.rules', 'trust.removeRule', 'permissions.macos', 'permissions.openPane',
  'approvals.focus', 'approvals.log', 'approvals.alwaysAsk', 'approvals.bypassLog', 'approvals.bypassOffer',
  // IDX-157: chat process lifecycle.
  'processes.list', 'processes.stop', 'session.release', 'session.liveIds', 'session.runningVersion', 'project.releaseIdle',
  // IDX-624: the phone remote.
  'phone.status', 'phone.configure', 'phone.startPairing', 'phone.cancelPairing', 'phone.revoke', 'phone.unpairAll', 'phone.folders', 'phone.usage',
  // IDX-624 S2: phone alerts.
  'phone.forgetSelf', // ticket 1819: a phone removes only itself
  'phone.stepUp.start', // IDX-1335: Run without asking from a phone needs a signed single-use challenge
  'phone.alerts.get', 'phone.alerts.set', 'phone.alerts.subscribe', 'phone.alerts.unsubscribe', 'phone.alerts.test',
  'phone.alerts.fcm.get', 'phone.alerts.fcm.subscribe', 'phone.alerts.fcm.unsubscribe',
  'health.summary', 'session.timeline' /* IDX-521 */, 'orchestration.board', 'orchestration.delegate', 'orchestration.stop', 'orchestration.collect' /* IDX-729 */, 'orchestration.bringIn', 'orchestration.note', 'orchestration.stopAll', 'orchestration.rerun', 'orchestration.setLead' /* IDX-1286 */, 'orchestration.waiting', 'orchestration.links' /* IDX-1329 */, 'limitResume.list', 'limitResume.arm', 'limitResume.clear' /* IDX-800 */, 'passingRetry.list', 'passingRetry.cancel' /* IDX-1899 */, 'agentUpdates.get', 'agentUpdates.run', 'agentUpdates.inventory' /* IDX-1113 */, 'agentUpdates.undo' /* IDX-1706 */, 'acpAgents.list', 'acpAgents.catalog', 'acpAgents.add', 'acpAgents.remove', 'snooze.list', 'snooze.set', 'snooze.wake' /* IDX-698 */, 'chatAgents.list', 'chatAgents.stop' /* IDX-1399 */, 'chatAgents.readLog' /* IDX-1421 */, 'frecency.record', 'frecency.scores', 'frecency.forget' /* IDX-539 */, 'annotate.list', 'annotate.add', 'annotate.resolve', 'annotate.remove' /* IDX-516 */, 'session.recap', 'session.suggest', 'session.mergedPrs' /* IDX-705 */, 'session.result', 'session.results' /* IDX-674 */,
  'outside.list', 'outside.preview', 'outside.open', 'outside.hide' /* IDX-716 */, 'recall.search', 'recall.read', 'recall.status', 'recall.rebuild' /* IDX-920 */, 'recall.recent' /* IDX-1165 */, 'recall.folders' /* IDX-1405 */, 'recall.counts' /* IDX-1555 */,

  'context.read', 'context.append', 'context.update', 'context.remove', 'context.refresh' /* IDX-460 */,
  'context.pack', 'context.linkFork', 'context.forks' /* IDX-460 A3 */, 'session.handover',
  'session.contextReview' /* IDX-757 slice 2 */,
  'context.layers' /* IDX-757 slice 3 */,
  'lesson.search', 'lesson.add', 'lesson.update', 'lesson.setStatus', 'lesson.check', 'lesson.context' /* IDX-522 */,
  'branch.badges', 'worktree.setupGet', 'worktree.setupSet', 'worktree.preview', 'worktree.remove', 'worktree.undo' /* IDX-625 */,
  'worktree.conflicts', 'worktree.copies', 'worktree.reclaim' /* IDX-804 */,
  'output.list', 'output.preview', 'output.reveal', 'output.open', 'output.continue',
  'worktree.includeGet', 'worktree.includeSet', 'worktree.bringIn', 'worktree.choiceGet', 'worktree.choiceSet', 'worktree.keepSet',
  'memory.page', 'memory.save', 'memory.update', 'memory.remove', 'memory.setEnabled', 'memory.given', 'memory.pending', 'memory.decide', 'memory.importCopy',
  'schedules.list', 'schedules.save', 'schedules.remove', 'schedules.setPaused', 'schedules.runNow' /* IDX-738 */,
  'toolbox.status', 'toolbox.scan', 'toolbox.import', 'toolbox.add', 'toolbox.set', 'toolbox.remove', 'toolbox.probe', 'toolbox.trust', 'toolbox.trustImported', 'toolbox.secretDecide', 'toolbox.preview', 'toolbox.apply', 'toolbox.bridge',
  'work.list', 'work.get', 'work.counts', 'work.countsByProject', 'work.create', 'work.update', 'work.link', 'work.unlink', 'work.find', 'work.updates', 'master.get', 'master.ensure', 'master.list', 'asks.list', 'asks.note', 'asks.update', 'asks.restore', 'decisions.list', 'decisions.note', 'decisions.remove', 'master.fresh', 'master.rename', // IDX-1587
  'browser.driveResult'];
const SPEC_EVENTS = ['session.event', 'terminal.data', 'attention.changed', 'project.changed', 'files.changed'];

describe('rpc contract', () => {
  it('covers every RPC method in spec §5 plus documented additions', () => {
    for (const m of [...SPEC_METHODS, ...ADDED_METHODS]) expect(methods).toHaveProperty([m]);
    expect(Object.keys(methods).sort()).toEqual([...SPEC_METHODS, ...ADDED_METHODS].sort());
  });

  it('IDX-624: a phone may call only real methods, never its own settings, pairing or anything that writes files', () => {
    for (const m of PHONE_REMOTE.methods) expect(methods).toHaveProperty([m]);
    for (const e of PHONE_REMOTE.events) expect(events).toHaveProperty([e]);
    const phone = new Set<string>(PHONE_REMOTE.methods);
    for (const m of ['phone.status', 'phone.configure', 'phone.startPairing', 'phone.cancelPairing', 'phone.revoke', 'phone.unpairAll', 'settings.set', 'settings.reset', 'safety.set', 'labs.set', 'secrets.provide', 'terminal.open', 'terminal.write', 'files.read', 'session.runShell', 'account.delete', 'profile.setEnv', 'project.delete']) {
      expect(phone.has(m)).toBe(false);
    }
    // IDX-679: Bypass is allowed from a phone (with its confirmation); Don't ask and Auto stay on the Mac, and so does writing safety prefs.
    expect(PHONE_REMOTE.modes).toContain('bypass');
    expect(PHONE_REMOTE.modes).not.toContain('dont-ask');
    expect(PHONE_REMOTE.modes).not.toContain('auto');
    expect(phone.has('session.setMode')).toBe(true);
    expect(phone.has('safety.get')).toBe(true);
    // IDX-1689: a started chat may change its model from a phone; moving it to another account, and every other chat setting, stays on the Mac.
    expect(phone.has('session.setModel')).toBe(true);
    for (const m of ['session.setAccount', 'session.setEffort', 'session.setChatOptions', 'session.fork', 'session.delete']) expect(phone.has(m), m).toBe(false);
    // IDX-624 S2: every method about the phone itself is device-scoped (the gateway sets its deviceId), and only those.
    for (const m of PHONE_REMOTE.deviceScoped) expect(phone.has(m)).toBe(true);
    expect([...phone].filter((m) => m.startsWith('phone.alerts.') || m === 'phone.attachment.put' || m === 'phone.stepUp.start' || m === 'phone.forgetSelf')).toEqual([...PHONE_REMOTE.deviceScoped]); // IDX-1113: one picture per call, for the calling phone only
  });

  it('covers every event in spec §5', () => {
    for (const e of SPEC_EVENTS) expect(events).toHaveProperty([e]);
  });

  it('applies defaults when registering a window', () => {
    const parsed = methods['window.register'].params.parse({ bounds: { x: 0, y: 0, width: 800, height: 600 } });
    expect(parsed).toEqual({ bounds: { x: 0, y: 0, width: 800, height: 600 }, projectIds: [], activeProjectId: null, layout: {} });
  });

  it('session.search: trimmed query of 2–200 characters, bounded limit, hits with a match range', () => {
    const p = methods['session.search'].params;
    expect(p.parse({ query: '  retry  ' })).toEqual({ query: 'retry' });
    expect(p.safeParse({ query: ' a ' }).success).toBe(false);
    expect(p.safeParse({ query: 'x'.repeat(201) }).success).toBe(false);
    expect(p.safeParse({ query: 'ok', limit: 101 }).success).toBe(false);
    const hit = { sessionId: 's', projectId: '11111111-1111-4111-8111-111111111111', messageId: 'm', role: 'assistant', ts: 1, snippet: '…a retry b…', matchStart: 3, matchLength: 5, matches: [[3, 5]], cli: 'grok' };
    expect(methods['session.search'].result.parse([hit])).toEqual([hit]);
    // IDX-700: an older host's hit (no matches, no cli) still parses, with the defaults.
    const { matches: _m, cli: _c, ...old } = hit;
    expect(methods['session.search'].result.parse([old])).toEqual([{ ...old, matches: [], cli: 'claude' }]);
    expect(methods['session.search'].result.safeParse([{ ...hit, matchLength: 0 }]).success).toBe(false);
  });

  it('session.revert: a file of a reply, optionally one hunk by index', () => {
    const p = methods['session.revert'].params;
    expect(p.parse({ sessionId: 's', messageId: 'turn:1', path: 'a.ts' })).toEqual({ sessionId: 's', messageId: 'turn:1', path: 'a.ts' });
    expect(p.safeParse({ sessionId: 's', messageId: 'turn:1', path: 'a.ts', hunk: -1 }).success).toBe(false);
    expect(p.safeParse({ sessionId: 's', messageId: 'turn:1', path: '' }).success).toBe(false);
    expect(methods['session.revert'].result.safeParse({ path: 'a.ts', reverted: 'line' }).success).toBe(false);
  });

  it('mcp.status: servers of a running Claude session, or none', () => {
    const r = methods['mcp.status'].result;
    expect(r.parse({ sessionId: null, servers: [] })).toEqual({ sessionId: null, servers: [] });
    const gh = { name: 'github', status: 'connected', scope: 'user', toolCount: 3 };
    expect(r.parse({ sessionId: 's', servers: [gh] }).servers).toEqual([gh]);
    expect(r.safeParse({ sessionId: 's', servers: [{ ...gh, toolCount: -1 }] }).success).toBe(false);
  });

  it('rejects malformed params', () => {
    expect(methods['session.send'].params.safeParse({ id: 's1' }).success).toBe(false);
    expect(methods['session.answerPermission'].params.safeParse({ id: 's', permissionId: 'p', decision: 'maybe' }).success).toBe(false);
    expect(methods['session.answerPermission'].params.safeParse({ id: 's', permissionId: 'p', decision: 'cancelled' }).success).toBe(false);
  });

  it('validates the quick-chat, rename and settings additions', () => {
    expect(methods['session.quickStart'].params.parse({})).toEqual({});
    expect(methods['session.quickStart'].params.safeParse({ permissionMode: 'yolo' }).success).toBe(false);
    expect(methods['project.rename'].params.safeParse({ id: '11111111-1111-4111-8111-111111111111', name: '   ' }).success).toBe(false);
    expect(methods['project.rename'].params.parse({ id: '11111111-1111-4111-8111-111111111111', name: ' Fix bug ' })).toEqual({ id: '11111111-1111-4111-8111-111111111111', name: 'Fix bug' });
    expect(methods['settings.set'].params.parse({})).toEqual({});
    expect(methods['settings.set'].params.safeParse({ sandboxCleanupDays: -1 }).success).toBe(false);
    expect(methods['settings.get'].result.parse({ sandboxCleanupDays: 14 })).toEqual({ sandboxCleanupDays: 14 });
    expect(methods['settings.set'].params.parse({ claudePath: '/opt/homebrew/bin/claude' })).toEqual({ claudePath: '/opt/homebrew/bin/claude' });
    expect(methods['settings.set'].params.safeParse({ claudePath: 'x'.repeat(5000) }).success).toBe(false);
  });

  it('validates grok.check (IDX-458), the GrokNotFound code, the grokPath setting and the grok kinds', async () => {
    expect(methods['grok.check'].params.parse({ ignoreSetting: true })).toEqual({ ignoreSetting: true });
    const ok = { found: true, path: '/h/.grok/bin/grok', source: 'common', version: '0.2.99', auth: 'login', tried: [] };
    expect(methods['grok.check'].result.parse(ok)).toEqual(ok);
    expect(methods['grok.check'].result.safeParse({ ...ok, auth: 'oauth' }).success).toBe(false);
    const { RpcErrorCode } = await import('../src/rpc/wire.js');
    expect(RpcErrorCode.GrokNotFound).toBe(-32022);
    expect(methods['settings.set'].params.safeParse({ grokPath: 'x'.repeat(5000) }).success).toBe(false);
    const { SessionKind, Provider } = await import('../src/schemas/entities.js');
    expect(SessionKind.safeParse('grok').success && Provider.safeParse('grok').success).toBe(true);
  });

  it('validates gemini.check (IDX-38), the GeminiNotFound code and the geminiPath setting', async () => {
    expect(methods['gemini.check'].params.parse({ profileId: 'gemini' })).toEqual({ profileId: 'gemini' });
    const ok = { found: true, path: '/n/bin/gemini', source: 'login-shell', version: '0.63.0', auth: 'api-key', authDetail: 'x', agyFound: false, tried: [] };
    expect(methods['gemini.check'].result.parse(ok)).toEqual(ok);
    expect(methods['gemini.check'].result.safeParse({ ...ok, auth: 'oauth' }).success).toBe(false);
    const { RpcErrorCode } = await import('../src/rpc/wire.js');
    expect(RpcErrorCode.GeminiNotFound).toBe(-32021);
    expect(methods['settings.set'].params.safeParse({ geminiPath: 'x'.repeat(5000) }).success).toBe(false);
  });

  it('validates cursor.check (IDX-459), the CursorNotFound code and the cursorPath setting', async () => {
    expect(methods['cursor.check'].params.parse({ profileId: 'cursor' })).toEqual({ profileId: 'cursor' });
    const ok = { found: true, path: '/h/.local/bin/cursor-agent', binary: 'cursor-agent', version: '2026.01.23-916f423', signedIn: false, signInHint: 'x', tried: [] };
    expect(methods['cursor.check'].result.parse(ok)).toEqual(ok);
    expect(methods['cursor.check'].result.safeParse({ ...ok, signedIn: 'maybe' }).success).toBe(false);
    const { RpcErrorCode } = await import('../src/rpc/wire.js');
    expect(RpcErrorCode.CursorNotFound).toBe(-32023);
    expect(methods['settings.set'].params.safeParse({ cursorPath: 'x'.repeat(5000) }).success).toBe(false);
  });

  it('validates claude.check (IDX-47) and the ClaudeNotFound error code (IDX-46)', async () => {
    expect(methods['claude.check'].params.parse({})).toEqual({});
    expect(methods['claude.check'].params.parse({ ignoreSetting: true })).toEqual({ ignoreSetting: true });
    const ok = { found: true, path: '/Users/me/.local/bin/claude', source: 'common', version: '2.1.295', signedIn: true, authMethod: 'claude.ai', tried: ['/a'] };
    expect(methods['claude.check'].result.parse(ok)).toEqual(ok);
    expect(methods['claude.check'].result.parse({ found: false, signedIn: null, tried: [] })).toMatchObject({ found: false });
    expect(methods['claude.check'].result.safeParse({ found: true, signedIn: true, tried: [], source: 'guess' }).success).toBe(false);
    const { RpcErrorCode } = await import('../src/rpc/wire.js');
    expect(new Set(Object.values(RpcErrorCode)).size).toBe(Object.values(RpcErrorCode).length);
    expect(RpcErrorCode.ClaudeNotFound).toBe(-32020);
  });

  it('validates the IDX-34 secrets methods and event', () => {
    const key = Buffer.alloc(32, 9).toString('base64');
    const providerToken = 'p'.repeat(64);
    expect(methods['secrets.provide'].params.parse({ providerToken, key })).toEqual({ providerToken, key });
    expect(methods['secrets.provide'].params.parse({ providerToken, key, fresh: true })).toEqual({ providerToken, key, fresh: true });
    expect(methods['secrets.provide'].params.parse({ providerToken, unavailable: 'why' })).toEqual({ providerToken, unavailable: 'why' });
    expect(methods['secrets.provide'].params.safeParse({ key }).success).toBe(false); // no provider token
    expect(methods['secrets.provide'].params.safeParse({ providerToken, key: 'not base64!' }).success).toBe(false);
    expect(methods['secrets.provide'].params.safeParse({ providerToken }).success).toBe(false);
    expect(methods['secrets.reset'].params.parse({ providerToken })).toEqual({ providerToken });
    expect(methods['secrets.reset'].params.safeParse({}).success).toBe(false);
    const status = { state: 'keychain', sealed: true, keyRequested: false };
    expect(methods['secrets.status'].result.parse(status)).toEqual(status);
    expect(methods['secrets.reset'].result.parse(status)).toEqual(status);
    expect(methods['secrets.status'].result.safeParse({ ...status, state: 'plaintext' }).success).toBe(false);
    expect(events['secrets.changed'].parse({ state: 'locked', message: 'm', sealed: false, keyRequested: true })).toEqual({ state: 'locked', message: 'm', sealed: false, keyRequested: true });
  });

  it('validates the IDX-30 restore methods (Settings ▸ Archive)', () => {
    expect(methods['session.unarchive'].params.parse({ id: 's1' })).toEqual({ id: 's1' });
    expect(methods['session.unarchive'].params.safeParse({}).success).toBe(false);
    expect(methods['project.unarchive'].params.safeParse({ id: '' }).success).toBe(false);
    expect(methods['session.list'].params.parse({ includeArchived: true })).toEqual({ includeArchived: true });
  });

  it('profile.setEnv: env-style names only, a value or null to clear', () => {
    const p = methods['profile.setEnv'].params;
    expect(p.parse({ id: 'gemini', name: 'GEMINI_API_KEY', value: ' k ' })).toEqual({ id: 'gemini', name: 'GEMINI_API_KEY', value: 'k' });
    expect(p.parse({ id: 'gemini', name: 'GEMINI_API_KEY', value: null })).toMatchObject({ value: null });
    expect(p.safeParse({ id: 'gemini', name: 'lower', value: 'x' }).success).toBe(false);
    expect(p.safeParse({ id: 'gemini', name: 'A=B', value: 'x' }).success).toBe(false);
    expect(p.safeParse({ id: 'gemini', name: 'GEMINI_API_KEY', value: '  ' }).success).toBe(false);
  });

  it('IDX-30: a reply summary may carry a usage part; negative numbers are rejected', () => {
    const u = { type: 'usage', inputTokens: 7000, outputTokens: 300, durationMs: 43000, costUsd: 0.05, totalCostUsd: 0.08, totalTokens: 15700 };
    const msg = methods['session.messages'].result.parse({ messages: [{ id: 'turn:r', sessionId: 's', role: 'system', ts: 1, parts: [u] }], pendingPermissions: [] });
    expect(msg.messages[0]?.parts[0]).toEqual(u);
    expect(methods['session.messages'].result.safeParse({ messages: [{ id: 't', sessionId: 's', role: 'system', ts: 1, parts: [{ ...u, costUsd: -1 }] }], pendingPermissions: [] }).success).toBe(false);
  });

  it('IDX-155: a usage part may name its model and account; older replies without them still parse', () => {
    const u = { type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: 0, totalCostUsd: 0, totalTokens: 2, model: 'model-x-1', profileId: 'p1' };
    const parse = (parts: unknown[]) => methods['session.messages'].result.safeParse({ messages: [{ id: 'turn:r', sessionId: 's', role: 'system', ts: 1, parts }], pendingPermissions: [] });
    expect(parse([u]).success).toBe(true);
    expect(parse([u]).data?.messages[0]?.parts[0]).toEqual(u);
    expect(parse([{ ...u, model: '' }]).success).toBe(false);
  });

  it('accepts every IDX-12 permission mode on create, quickStart and setMode; rejects unknown ones', () => {
    for (const mode of PERMISSION_MODE_IDS) {
      expect(methods['session.setMode'].params.parse({ id: 's', mode })).toEqual({ id: 's', mode });
      expect(methods['session.quickStart'].params.parse({ permissionMode: mode })).toEqual({ permissionMode: mode });
    }
    expect(PermissionMode.options).toEqual(['ask', 'accept-edits', 'plan', 'auto', 'dont-ask', 'bypass']);
    expect(methods['session.setMode'].params.safeParse({ id: 's', mode: 'bypassPermissions' }).success).toBe(false);
    expect(PERMISSION_MODES.map((m) => m.label)).toEqual(['Ask first', 'Allow edits', 'Auto', "Don't ask", 'Plan only', 'Run without asking']);
    // ticket 755: trust tabs use those same words. Bypass is not also named on the row or the project tab.
    expect([TRUST_LEVELS.careful.label, TRUST_LEVELS.balanced.label, TRUST_LEVELS.full.label]).toEqual(['Ask first', 'Allow edits', 'Run without asking']);
    expect(AWAY_ANSWER.copy.autonomousLabel).toBe('Run without asking');
    expect(AWAY_ANSWER.copy.offerTitle).toBe('Start new chats in Run without asking?');
    expect(AWAY_ANSWER.copy.offerBody.startsWith('Run without asking ')).toBe(true);
    expect(PERMISSION_MODES.filter((m) => m.dangerous).map((m) => m.id)).toEqual(['bypass']);
    expect([...PERMISSION_MODES.map((m) => m.id)].sort()).toEqual([...PERMISSION_MODE_IDS].sort());
  });

  it('PanelLayout carries IDX-13 sizes and stays loose', () => {
    const layout = { sidebarWidth: 240, rightPanelWidth: 600, composerMaxHeight: 200, sidebarCollapsed: false, extra: 1 };
    expect(PanelLayout.parse(layout)).toEqual(layout);
    expect(PanelLayout.safeParse({ composerMaxHeight: 0 }).success).toBe(false);
    expect(PanelLayout.safeParse({ sidebarWidth: -5 }).success).toBe(false);
    const save = { id: 'w', bounds: { x: 0, y: 0, width: 800, height: 600 }, projectIds: [], activeProjectId: null, layout };
    expect(methods['window.saveLayout'].params.parse(save).layout).toEqual(layout);
  });

  it('types params and results from the schemas', () => {
    expectTypeOf<MethodResult<'project.list'>>().toEqualTypeOf<Project[]>();
    expectTypeOf<MethodParams<'session.send'>>().toHaveProperty('input');
  });

  it('discriminates session events, including streaming deltas', () => {
    expect(SessionEvent.parse({ type: 'status', status: 'error', error: 'boom' })).toEqual({ type: 'status', status: 'error', error: 'boom' });
    expect(SessionEvent.parse({ type: 'status', status: 'needs_you', attention: 'question' })).toMatchObject({ attention: 'question' });
    const delta = { type: 'delta', messageId: 'm1', kind: 'text', text: 'Hel' };
    expect(SessionEvent.parse(delta)).toEqual(delta);
    expect(SessionEvent.safeParse({ type: 'nope' }).success).toBe(false);
  });
  it('session.models: catalogue rows carry the resolved id and the default marker (all optional)', () => {
    const r = methods['session.models'].result;
    expect(r.parse([{ value: 'default', displayName: 'Default', resolvedModel: 'fam-a-5-5', isDefault: true }, { value: 'fam-b', displayName: 'Fam B' }]))
      .toEqual([{ value: 'default', displayName: 'Default', resolvedModel: 'fam-a-5-5', isDefault: true }, { value: 'fam-b', displayName: 'Fam B' }]);
    expect(r.safeParse([{ value: '', displayName: 'x' }]).success).toBe(false);
    expect(methods['session.models'].params.parse({})).toEqual({});
  });
  it('session.diff: unified patches per file, binary / too_large without a patch; files_changed carries the diff flag', () => {
    const r = methods['session.diff'].result;
    expect(r.parse([{ path: 'a.ts', patch: '@@ -1 +1 @@\n-a\n+b\n', add: 1, del: 1 }, { path: 'b.png', patch: '', add: 0, del: 0, kind: 'binary' }])).toHaveLength(2);
    expect(r.safeParse([{ path: 'a', patch: '', add: 0, del: 0, kind: 'huge' }]).success).toBe(false);
    expect(methods['session.diff'].params.safeParse({ sessionId: 's1' }).success).toBe(false);
    const msg = methods['session.messages'].result.parse({ messages: [{ id: 'turn:r', sessionId: 's', role: 'system', ts: 1, parts: [{ type: 'files_changed', files: [], diff: true }] }], pendingPermissions: [] });
    expect(msg.messages[0]?.parts[0]).toEqual({ type: 'files_changed', files: [], diff: true });
  });
});
