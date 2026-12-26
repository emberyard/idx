import type { AgentPresence, PresenceAgent } from './profiles/agent-presence.js';
import type { IntelService } from './intel/intel-service.js';
import { emptyActivity } from './usage/usage-activity.js';
import type { MacActivityIndex } from './usage/mac-index.js';
import type { RulesService } from './rules/rules-service.js';
import type { AppMemoryService } from './memory/app-memory-service.js';
import { APP_MEMORY } from '@idx/protocol/config-memory';
import type { LayeredDefaultsService } from './rules/layered-defaults-service.js';
import { ACCOUNTS, AGY_CHAT, GLOSSARY, CODEX_CLI, CURSOR_CLI, KIMI_CLI, OPENCODE_CLI, DSH_CLI, finishedLab, HOST_BIND_ADDRESS, PHONE_REMOTE, PROTOCOL_VERSION, SEARCH, UNITS } from '@idx/protocol/config';
import { PHONE_COMPAT } from '@idx/protocol/config-compat';
import { plainChatSnippet, plainChatText } from '@idx/protocol/config-chat-links';
import type { SessionSearchHit } from '@idx/protocol/schemas';
import { VOICE_NOTES } from '@idx/protocol/config-voice';
import { TIME_LEDGER } from '@idx/protocol/config-time-ledger';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { INTERNAL_CLIENT, type RpcServer } from '@idx/protocol/rpc/server';
import type { AttentionService } from './attention/attention-service.js';
import type { ClaudeCliService } from './claude/cli-service.js';
import type { GeminiCliService } from './gemini/gemini-cli-service.js';
import type { GrokCliService } from './grok/grok-cli-service.js';
import type { CursorCliService } from './cursor/cursor-cli-service.js';
import type { KimiCliService } from './kimi/kimi-cli-service.js';
import type { CodexCliService } from './codex/codex-cli-service.js';
import type { CodexSafetyService } from './codex/codex-safety.js';
import type { OpenCodeCliService } from './opencode/opencode-cli-service.js';
import { openCodeConfigPath, readCustomProviders, saveCustomProvider } from '@idx/adapter-opencode';
import type { DshCliService } from './dsh/dsh-cli-service.js';
import type { ShellEnvService } from './env/shell-env.js';
import { loginEnvReady } from './env/login-shell.js';
import { handoffExtras } from './recap/handoff-extras.js';
import type { ProfileService } from './profiles/profile-service.js';
import type { AccountService } from './accounts/account-service.js';
import type { ProjectService } from './projects/project-service.js';
import type { SecretStore } from './secrets/secret-store.js';
import type { SessionService } from './sessions/session-service.js';
import type { SettingsService } from './settings/settings-service.js';
import { runningProcesses } from './proc/running.js';
import type { WindowService } from './windows/window-service.js';
import type { ViewService } from './views/view-service.js';
import type { MetricsService } from './metrics/metrics-service.js';
import type { AgentUpdatesService } from './agent-updates/agent-updates-service.js';
import type { AcpAgentService } from './acp/acp-agent-service.js';
import type { IncidentService } from './incidents/incident-service.js';
import type { UsageLedger } from './usage/usage-ledger.js';
import type { UsageSamples } from './usage/usage-samples.js';
import type { UsageMonitor } from './usage/usage-monitor.js';
import type { LastingUsage } from './usage/lasting-usage.js';
import type { SupervisorService } from './supervisor/supervisor-service.js';
import type { RunWatchService } from './runwatch/run-watch-service.js';
import { EMPTY_RUN_LIST } from '@idx/protocol/run-watch';
import type { TimeLedger } from './time/time-ledger.js';
import type { SignalsService } from './signals/signals-service.js';
import { UsageTimelineService } from './usage/usage-timeline.js';
import { USAGE_TIMELINE } from '@idx/protocol/config-usage-timeline';
import type { MacPresence } from './phone/mac-presence.js';
import type { ModelPicksService } from './settings/model-picks.js';
import type { SafetyPrefsService } from './safety/safety-prefs.js';
import type { LabsService } from './labs/labs-service.js';
import type { HealthService } from './health/health-service.js';
import type { ChatTimeline, ContextReviewParams, ContextReviewResult } from '@idx/protocol/schemas';
import type { ContextLedger } from './context/context-ledger.js';
import { linkContinued, previewHandoverPack, runHandover } from './context/handover.js';
import type { ContextChanges } from './context/context-changes.js';
import type { ContextIntelService } from './sync/context-intel-service.js';
import type { FrecencyService } from './frecency/frecency-service.js';
import type { SnoozeService } from './snooze/snooze-service.js';
import type { WorkService } from './work/work-service.js';
import type { MasterService } from './work/master-service.js';
import type { AsksService } from './work/asks-service.js';
import type { MasterFresh } from './work/master-fresh.js';
import type { ChatAgentsService } from './chat-agents/chat-agents-service.js';
import type { ResumeAtReset } from './sessions/resume-at-reset.js';
import type { AnnotationService } from './annotations/annotation-service.js';
import type { OrchestrationService } from './orchestration/orchestration-service.js';
import type { LessonsService } from './lessons/lessons-service.js';
import type { OutsideChatsService } from './outside/outside-service.js';
import type { KeepAwakeService } from './power/keep-awake-service.js';
import type { ProjectCardService } from './projects/project-cards-service.js';
import type { FoundFoldersService } from './found/found-service.js';
import type { BgAgentsService } from './bgagents/bg-agents-service.js';
import type { CompareService } from './compare/compare-service.js';
import type { WorktreeService } from './worktree/worktree-service.js';
import type { LinksService } from './links/links-service.js';
import type { VoiceService } from './voice/voice-service.js';
import type { GitService } from './git/git-service.js';
import type { PrService } from './links/pr-service.js';
import type { SyncCheckService } from './sync/sync-check-service.js';
import { sdkVersions } from './util/package-versions.js';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { children } from '@idx/protocol/proc';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import type { RecallService } from './recall/recall-service.js';
import type { LibrarySearch } from './search/library-search.js';
import type { OutputsService } from './outputs/outputs-service.js';
import { invalid } from './errors.js';
import { cloneGitRepo } from './projects/clone.js';
import { listChildListenPorts } from './preview/ports.js';
import type { BrowserDriveResult } from '@idx/protocol/browser-drive';
import type { ScheduleService } from './schedules/schedule-service.js';
import { SCHEDULES } from '@idx/protocol/config-schedules';
import { RecordHider } from './sessions/hide-records.js';

export interface HostServices {
  profiles: ProfileService;
  accounts?: AccountService | undefined;
  projects: ProjectService;
  windows: WindowService;
  views: ViewService;
  attention: AttentionService;
  sessions: SessionService;
  /** Ticket 625 (optional so older test wiring keeps compiling; startHost always passes it). */
  worktrees?: WorktreeService | undefined;
  settings: SettingsService;
  /** IDX-547 (optional so older test wiring keeps compiling; startHost always passes it). */
  rules?: RulesService | undefined;
  /** Notes the app keeps for every agent. Optional so older test wiring keeps compiling. */
  appMemory?: AppMemoryService | undefined;
  layered?: LayeredDefaultsService | undefined;
  /** Ticket 487 (optional so older test wiring keeps compiling; startHost always passes it). */
  intel?: IntelService | undefined;
  secrets: SecretStore;
  claudeCli: ClaudeCliService;
  geminiCli: GeminiCliService;
  grokCli: GrokCliService;
  /** IDX-459 (optional so older test wiring keeps compiling; startHost always passes it). */
  cursorCli?: CursorCliService | undefined;
  /** IDX-969 (optional so older test wiring keeps compiling; startHost always passes it). */
  kimiCli?: KimiCliService | undefined;
  /** IDX-1167 (optional like the others). */
  codexCli?: CodexCliService | undefined;
  /** IDX-1167: the Codex gate (Labs switch, recorded live check, allow rules, MCP tools). */
  codexSafety?: CodexSafetyService | undefined;
  /** IDX-970 (optional so older test wiring keeps compiling; startHost always passes it). */
  opencodeCli?: OpenCodeCliService | undefined;
  /** IDX-971 (optional like the others). */
  dshCli?: DshCliService | undefined;
  /** IDX-67 (optional so older test wiring keeps compiling; startHost always passes it). */
  metrics?: MetricsService | undefined;
  /** IDX-496 (optional so older test wiring keeps compiling; startHost always passes it). */
  usage?: UsageLedger | undefined;
  incidents?: IncidentService | undefined;
  /** IDX-747 (optional so older test wiring keeps compiling; startHost always passes it). */
  usageSamples?: UsageSamples | undefined;
  /** IDX-1595: the lasting per-reply usage record (optional so older test wiring keeps compiling; startHost always passes it). */
  lastingUsage?: LastingUsage | undefined;
  /** Ticket 1526: the whole-Mac activity index (saved chats the agents wrote outside the app). */
  macActivity?: MacActivityIndex | undefined;
  usageMonitor?: UsageMonitor | undefined;
  /** ticket 506 */
  supervisor?: SupervisorService | undefined;
  /** IDX-1604: Run watch. */
  runWatch?: RunWatchService | undefined;
  /** IDX-709: the daily real-CLI check's results (optional so older test wiring keeps compiling). */
  smoke?: { store: { read(): import('@idx/protocol/observability').SmokeRun[] } } | undefined;
  /** IDX-732 (optional so older test wiring keeps compiling; startHost always passes it). */
  time?: TimeLedger | undefined;
  /** Ticket 1583: the daily anonymous counts (optional so older test wiring keeps compiling). */
  signals?: SignalsService | undefined;
  /** ticket 540 (optional so older test wiring keeps compiling; startHost always passes it). */
  usageTimeline?: UsageTimelineService | undefined;
  /** IDX-674 P0: whether the person is at this Mac (phone alerts stay quiet then); fed by the same presence samples. */
  presence?: MacPresence | undefined;
  /** IDX-742: the same presence report, for "Answer for me when away". */
  onPresence?: ((p: { idleMs: number; locked: boolean; asleep: boolean; appFocused?: boolean | undefined }) => void) | undefined;
  /** IDX-412 (optional so older test wiring keeps compiling; startHost always passes it). */
  modelPicks?: ModelPicksService | undefined;
  safety?: SafetyPrefsService | undefined;
  /** IDX-698: snoozed chats. */
  snooze?: SnoozeService | undefined;
  /** IDX-1587: the work list (optional so older test wiring keeps compiling; startHost always passes it). */
  work?: WorkService | undefined;
  /** IDX-1587 slice 2: the project's master chat. */
  master?: MasterService | undefined;
  /** IDX-1591 / IDX-1608: the asks list, the decisions note and the fresh start of the coordinator chats. */
  asks?: AsksService | undefined;
  masterFresh?: MasterFresh | undefined;
  /** IDX-1399: programs the chats started on their own. */
  chatAgents?: ChatAgentsService | undefined;
  /** Ticket 800, IDX-897: one Continue at a limit reset, kept in the host database. */
  resumeAt?: ResumeAtReset | undefined;
  /** The person's own account switch: a chat that stood at a limit goes on there. Absent = a plain switch. */
  moveAccount?: ((id: string, profileId: string, meteredConsent?: boolean) => ReturnType<SessionService['setAccount']>) | undefined;
  /** IDX-1113: the update centre's agent rows (real app only). */
  agentUpdates?: AgentUpdatesService | undefined;
  /** Agents added by command. Absent in a host that was wired before this existed. */
  acpAgents?: AcpAgentService | undefined;
  /** IDX-516: comments on Browser pages. */
  annotations?: AnnotationService | undefined;
  /** IDX-729: child chats under a main chat (Labs ▸ Orchestration). */
  orchestration?: OrchestrationService | undefined;
  /** IDX-522: the lessons ledger (Labs ▸ Lessons). */
  lessons?: LessonsService | undefined;
  /** IDX-699 (optional so older test wiring keeps compiling; startHost always passes it). */
  keepAwake?: KeepAwakeService | undefined;
  /** IDX-706 (optional so older test wiring keeps compiling; startHost always passes it). */
  projectCards?: ProjectCardService | undefined;
  /** IDX-520 (optional so older test wiring keeps compiling; startHost always passes it). */
  syncCheck?: SyncCheckService | undefined;
  /** Ticket 757 slice 3 (optional so older test wiring keeps compiling; startHost always passes it). */
  contextIntel?: ContextIntelService | undefined;
  foundFolders?: FoundFoldersService | undefined;
  /** IDX-236: background agents (Labs ▸ Background agents). */
  bgAgents?: BgAgentsService | undefined;
  /** IDX-539: frecency (Labs ▸ Frecency). */
  frecency?: FrecencyService | undefined;
  /** IDX-597 (optional so older test wiring keeps compiling; startHost always passes it). */
  compare?: CompareService | undefined;
  /** IDX-726 / IDX-627: Jira and the chat's PR (Labs). */
  links?: LinksService | undefined;
  /** IDX-1247: voice notes from the phone (Labs ▸ Voice notes from the phone). */
  voice?: VoiceService | undefined;
  /** IDX-1166 lane C: commit, push and pull request from the chat (optional so older test wiring keeps compiling; startHost always passes them). */
  git?: GitService | undefined;
  pr?: PrService | undefined;
  /** IDX-708 (optional so older test wiring keeps compiling; startHost always passes it). */
  labs?: LabsService | undefined;
  /** Ticket 521: Log health and a chat's timeline (read-only). */
  health?: HealthService | undefined;
  chatTimeline?: ((sessionId: string) => ChatTimeline) | undefined;
  /** IDX-716 (optional so older test wiring keeps compiling; startHost always passes it). */
  outside?: OutsideChatsService | undefined;
  /** IDX-920 Past chats (optional so older test wiring keeps compiling; startHost always passes it). */
  recall?: RecallService | undefined;
  /** Full-text across every chat, plus memory notes and output files. Absent: session.search stays the older path. */
  library?: LibrarySearch | undefined;
  /** Copies of files a chat wrote. Absent: the output calls say they are not available. */
  outputs?: OutputsService | undefined;
  /** IDX-460 (optional so older test wiring keeps compiling; startHost always passes it). */
  memory?: ContextLedger | undefined;
  /** Ticket 757 (optional so older test wiring keeps compiling; startHost always passes it). */
  contextChanges?: ContextChanges | undefined;
  /** Ticket 757 slice 2. Absent in tests that do not build it: the call answers no flags. */
  contextReview?: ((p: ContextReviewParams) => ContextReviewResult) | undefined;
  /** The login-shell env merged into the host's (absent in tests that do not manage it). */
  shellEnv?: ShellEnvService | undefined;
  /** Host-owned schedules (optional so older test wiring keeps compiling; startHost always passes it). */
  schedules?: ScheduleService | undefined;
  /** Ticket 1384: which agents can run here (marks `profile.list`). */
  agentPresence?: AgentPresence | undefined;
  /** The app reports what a browser drive did. Absent when nothing is listening. */
  browserDrive?: { answer(p: BrowserDriveResult): void } | undefined;
  /** ticket 1879: give a chat its New reply mark again. */
  markUnread?: ((sessionId: string) => void) | undefined;
  /** ticket 1879: the app says what it did with a `ui.openChat`. */
  openChatAsk?: { answer(requestId: string, outcome: 'opened' | 'noticed'): void } | undefined;
  /** IDX-1747: tells every window that host settings changed (`settings.changed`). Absent in old test wiring. */
  settingsChanged?: ((keys: string[]) => void) | undefined;
}

const ok = { ok: true as const };

export function registerCoreHandlers(
  server: Pick<RpcServer, 'handle'>,
  s: HostServices,
  info: { version: string; now: () => number; terminals?: () => number; dbPath?: string; machine?: { hostId: string; platform: string; headless: boolean; address: string; name?: string } },
): void {
  // IDX-67: Settings ▸ Diagnostics and the Report bundle. Counts and versions only, never content.
  server.handle('diagnostics.info', () => {
    const all = s.sessions.list({ includeArchived: true });
    const mem = process.memoryUsage();
    let dbBytes = 0;
    if (info.dbPath) for (const suffix of ['', '-wal']) { try { dbBytes += statSync(info.dbPath + suffix).size; } catch { /* absent */ } }
    return {
      hostVersion: info.version, protocol: PROTOCOL_VERSION, nodeVersion: process.versions.node, pid: process.pid,
      uptimeMs: Math.round(process.uptime() * UNITS.secondMs),
      memory: { rssBytes: mem.rss, heapUsedBytes: mem.heapUsed },
      sessions: { total: all.length, live: s.sessions.liveCount(), working: all.filter((x) => x.status === 'working').length },
      terminals: info.terminals?.() ?? 0,
      sdk: sdkVersions(),
      dbBytes,
    };
  });
  // Ticket 521: Labs ▸ Health panel and chat timeline. Without the service (old test wiring) the RPC is a Conflict, never a made-up answer.
  server.handle('health.summary', (p) => { if (!s.health) throw new RpcError(RpcErrorCode.Conflict, 'Log health is not available'); return s.health.summary(p.window); });
  server.handle('session.timeline', (p) => { if (!s.chatTimeline) throw new RpcError(RpcErrorCode.Conflict, 'The chat timeline is not available'); return s.chatTimeline(p.id); });
  server.handle('metrics.week', (p) => s.metrics?.week(p.days) ?? { days: [], timings: {} });
  // IDX-412: the safety prefs. Without the service (old test wiring) the RPC is a Conflict, never a made-up answer.
  const safety = (): SafetyPrefsService => { if (!s.safety) throw new RpcError(RpcErrorCode.Conflict, 'Safety settings are not available'); return s.safety; };
  // IDX-699: what keeps the Mac awake now; main asks once after it connects, then follows `power.keepAwake`.
  server.handle('power.keepAwake', () => s.keepAwake?.snapshot() ?? { chats: 0, jobs: 0, mode: 'never' as const });
  // IDX-1265: "Keep this Mac awake for this chat". Without the service (old test wiring) nothing is held, and the answer says so.
  server.handle('power.chatAwake', (p) => {
    if (!s.keepAwake) return { ids: [] };
    if (p.sessionId && p.on !== undefined) return { ids: s.keepAwake.setChat(p.sessionId, p.on) };
    return { ids: s.keepAwake.heldIds() };
  });
  // IDX-2057: favourite models and uncensored marks, one host-owned value for every window and phone.
  const picks = (): ModelPicksService => { if (!s.modelPicks) throw new RpcError(RpcErrorCode.Conflict, 'Favourite models are not available'); return s.modelPicks; };
  server.handle('modelPicks.get', () => picks().get());
  server.handle('modelPicks.setStar', (p) => picks().change({ kind: 'star', ...p }));
  server.handle('modelPicks.setMark', (p) => picks().change({ kind: 'mark', ...p }));
  server.handle('modelPicks.import', (p) => picks().import(p));
  server.handle('safety.get', () => ({ ...safety().get(), bypassHeld: s.settings.get().approvalBypassHeld ?? [] }));
  server.handle('safety.set', (p) => safety().set(p));
  server.handle('safety.import', (p) => safety().import(p));
  // IDX-708: Settings ▸ Chats ▸ Beta features. Without the service (old test wiring) the list is empty: every feature reads Off.
  server.handle('labs.get', () => s.labs?.get() ?? { features: [] });
  server.handle('labs.set', (p) => {
    if (!s.labs) {
      if (finishedLab(p.id)) return { features: [] };
      throw new RpcError(RpcErrorCode.InvalidParams, `Unknown Labs feature: ${p.id}`);
    }
    if (!s.labs.row(p.id) && !finishedLab(p.id)) throw new RpcError(RpcErrorCode.InvalidParams, `Unknown Labs feature: ${p.id}`);
    const next = s.labs.set(p);
    s.signals?.settingsChanged(); // ticket 1583: switching the counts off in Labs clears what is held at once
    return next;
  });
  // IDX-460: the chat memory record (IDX-625 interface context.read / context.append). Without the service the RPC is a Conflict.
  const memory = (): ContextLedger => { if (!s.memory) throw new RpcError(RpcErrorCode.Conflict, 'The chat memory record is not available'); return s.memory; };
  const known = <T>(f: () => T): T => { try { return f(); } catch (err) { throw new RpcError(RpcErrorCode.InvalidParams, err instanceof Error ? err.message : String(err)); } };
  server.handle('context.read', (p) => memory().read(p));
  server.handle('context.append', (p) => known(() => memory().append(p)));
  server.handle('context.update', (p) => known(() => memory().update(p)));
  server.handle('context.remove', (p) => { memory().remove(p.entryId); return ok; });
  server.handle('context.refresh', (p) => { memory().rebuild(p.chatId); return memory().read({ chatId: p.chatId }); });
  // IDX-460 A3: Fork to another CLI. The transcript path comes from the recap (only the session service knows the account's folder).
  server.handle('context.pack', async (p) => {
    const r = await s.sessions.recap(p.chatId);
    const state = await s.sessions.fileState(p.chatId);
    const toProfileId = p.toProfileId;
    if (toProfileId) return known(() => previewHandoverPack({ sessions: s.sessions, ledger: memory() }, p.chatId, toProfileId, r.transcriptPath, state));
    return known(() => memory().pack(p.chatId, r.transcriptPath, r.files.paths, p.before, state));
  });
  server.handle('context.linkFork', (p) => { known(() => linkContinued({ sessions: s.sessions, ledger: memory(), resume: s.resumeAt }, p.parentId, p.childId)); return ok; });
  server.handle('context.forks', (p) => memory().forks(p.chatId));
  server.handle('context.layers', (p) => {
    if (!s.contextIntel) throw new RpcError(RpcErrorCode.Conflict, 'Context layers is not available');
    return s.contextIntel.list(p);
  });
  // IDX-698: snoozed chats. Without the service (old test wiring) the RPC is a Conflict.
  const snooze = (): SnoozeService => { if (!s.snooze) throw new RpcError(RpcErrorCode.Conflict, 'Snooze is not available'); return s.snooze; };
  // IDX-729: Orchestration. Without the service (old test wiring) the RPC is a Conflict; the service itself checks the Labs switch.
  const orch = (): OrchestrationService => { if (!s.orchestration) throw new RpcError(RpcErrorCode.Conflict, 'Orchestration is not available'); return s.orchestration; };
  server.handle('orchestration.board', (p) => orch().board(p.mainId));
  server.handle('orchestration.delegate', (p) => orch().delegate(p));
  server.handle('orchestration.stop', async (p) => { await orch().stop(p.childId); return ok; });
  server.handle('orchestration.collect', (p) => orch().collect(p.childId));
  server.handle('orchestration.bringIn', (p) => orch().bringIn(p.childId, p.asUncommitted));
  server.handle('orchestration.note', async (p) => { await orch().note(p.childId, p.text); return ok; });
  server.handle('orchestration.stopAll', async (p) => { await orch().stopAll(p.mainId); return ok; });
  server.handle('orchestration.rerun', (p) => orch().rerun(p.childId, p));
  server.handle('orchestration.setLead', (p) => { orch().setLead(p.mainId, p.on); return { on: orch().leadOn(p.mainId) }; });
  server.handle('orchestration.waiting', () => orch().waiting());
  server.handle('orchestration.links', () => orch().links());
  // IDX-522: the lessons ledger. Without the service (old test wiring) the RPC is a Conflict; with Labs ▸ Lessons Off the service says so.
  const lessons = (): LessonsService => { if (!s.lessons) throw new RpcError(RpcErrorCode.Conflict, 'Lessons is not available'); return s.lessons; };
  server.handle('lesson.search', (p) => lessons().search(p));
  server.handle('lesson.add', (p) => lessons().add(p));
  server.handle('lesson.update', (p) => lessons().update(p));
  server.handle('lesson.setStatus', (p) => lessons().setStatus(p));
  server.handle('lesson.check', (p) => lessons().check(p));
  server.handle('lesson.context', (p) => lessons().context(p));
  const resumeAt = (): ResumeAtReset => { if (!s.resumeAt) throw new RpcError(RpcErrorCode.Conflict, 'Continue at reset is not available'); return s.resumeAt; };
  server.handle('limitResume.list', () => resumeAt().list());
  server.handle('limitResume.arm', (p) => resumeAt().arm(p.sessionId, p.at));
  server.handle('limitResume.clear', (p) => { resumeAt().clear(p.sessionId); return ok; });
  // IDX-1113: a host without the real CLIs (tests) answers with nothing to update.
  const noUpdates = { rows: [], running: false, done: 0, total: 0, current: null, checkedAt: null };
  server.handle('agentUpdates.get', (p) => s.agentUpdates?.get(p) ?? noUpdates);
  server.handle('agentUpdates.run', (p) => s.agentUpdates?.run(p) ?? noUpdates);
  server.handle('agentUpdates.undo', (p) => s.agentUpdates?.undo(p.id) ?? noUpdates);
  server.handle('agentUpdates.inventory', () => s.agentUpdates?.inventory() ?? []);
  const added = (): AcpAgentService => { if (!s.acpAgents) throw new RpcError(RpcErrorCode.Conflict, 'Added agents are not available'); return s.acpAgents; };
  server.handle('acpAgents.list', () => added().list());
  server.handle('acpAgents.catalog', () => added().catalog());
  server.handle('acpAgents.add', (p) => added().add(p));
  server.handle('acpAgents.remove', (p) => { added().remove(p.id); return ok; });
  server.handle('snooze.list', () => snooze().list());
  // IDX-1587: the work list. Without the service (old test wiring) it is a Conflict; with the Labs switch Off the reads answer empty and the writes NotEnabled.
  const work = (): WorkService => { if (!s.work) throw new RpcError(RpcErrorCode.Conflict, 'The work list is not available'); return s.work; };
  server.handle('work.list', (p) => work().list(p));
  server.handle('work.get', (p) => work().get(p.id));
  server.handle('work.counts', (p) => work().counts(p));
  server.handle('work.countsByProject', () => work().countsByProject());
  server.handle('work.create', (p) => work().create(p));
  server.handle('work.update', (p) => work().update(p));
  server.handle('work.link', (p) => work().link(p));
  server.handle('work.unlink', (p) => work().unlink(p));
  server.handle('work.find', (p) => work().find(p));
  server.handle('work.updates', (p) => work().updates(p));
  // IDX-1587 slice 2: the project's master chat. `get` and `list` never create anything; `ensure` is the first send.
  const master = (): MasterService => { if (!s.master) throw new RpcError(RpcErrorCode.Conflict, `The ${GLOSSARY.roles.teamLead} chat is not available`); return s.master; };
  server.handle('master.get', (p) => ({ sessionId: master().get(p.projectId) }));
  server.handle('master.list', () => master().list());
  server.handle('master.rename', (p) => master().setName(p.sessionId, p.name));
  server.handle('master.ensure', async (p) => { const r = await master().ensure(p); return { ...r, session: s.sessions.get(r.sessionId) }; });
  // IDX-1591 / IDX-1608: asks, decisions and the fresh start. Without the services (old test wiring) they are a Conflict.
  const asks = (): AsksService => { if (!s.asks) throw new RpcError(RpcErrorCode.Conflict, 'The asks list is not available'); return s.asks; };
  server.handle('asks.list', (p) => asks().list(p));
  server.handle('asks.note', (p) => asks().note(p));
  server.handle('asks.update', (p) => asks().update(p));
  server.handle('asks.restore', (p) => asks().restore(p));
  server.handle('decisions.list', (p) => asks().decisionsList(p));
  server.handle('decisions.note', (p) => asks().decisionNote(p));
  server.handle('decisions.remove', (p) => asks().decisionRemove(p.id));
  server.handle('master.fresh', async (p) => { if (!s.masterFresh) throw new RpcError(RpcErrorCode.Conflict, 'Fresh starts are not available'); return s.masterFresh.manual(p.sessionId); });
  // IDX-1399: without the service (old test wiring) the list is empty and nothing stops.
  server.handle('chatAgents.list', () => s.chatAgents?.list() ?? []);
  server.handle('chatAgents.stop', async (p) => ({ stopped: (await s.chatAgents?.stop(p.sessionId, p.pid)) ?? false }));
  server.handle('chatAgents.readLog', (p) => s.chatAgents?.readLog(p.sessionId, p.pid) ?? { found: false, text: '', bytes: 0, cut: false });
  server.handle('snooze.set', (p) => snooze().set(p.sessionId, p.wakeAt));
  // IDX-516: comments on Browser pages (Labs > Annotate).
  const annotations = (): AnnotationService => { if (!s.annotations) throw new RpcError(RpcErrorCode.Conflict, 'Annotate is not available'); return s.annotations; };
  server.handle('annotate.list', (p) => annotations().list(p.projectId, p.pageKey));
  server.handle('annotate.add', (p) => annotations().add(p));
  server.handle('annotate.resolve', (p) => annotations().resolve(p.id, p.resolved));
  server.handle('annotate.remove', (p) => { annotations().remove(p.id); return ok; });
  server.handle('snooze.wake', (p) => { snooze().wake(p.sessionId, p.quiet === true); return ok; });
  // IDX-496: the usage ledger (local only; counts, ids and names).
  server.handle('smoke.last', () => ({ enabled: s.settings.get().dailyRealCliCheck === true, runs: s.smoke?.store.read() ?? [] }));
  // IDX-1846: the incident record. `record` is for the windows (a start failure screen, a window error); the code is checked, never text.
  server.handle('incidents.list', (p) => s.incidents?.list(p) ?? { on: false, total: 0, incidents: [] });
  server.handle('incidents.record', (p) => { s.incidents?.record(p.kind, p.code, { sessionId: p.sessionId, projectId: p.projectId }); return ok; });
  server.handle('usage.status', () => s.usage?.status() ?? { enabled: false, rows: 0, since: null });
  server.handle('usage.spend', (p) => s.usage?.spend(p.sessionId) ?? { dayUsd: 0, monthUsd: 0, chatUsd: null });
  server.handle('usage.costBar', (p) => s.usage?.costBar(p.sessionId) ?? { chatUsd: null, dayUsd: null, chatTurns: 0, dayTurns: 0, chatUnpriced: 0, dayUnpriced: 0, chatTokens: null, dayTokens: null });
  server.handle('usage.daily', (p) => s.usage?.daily(p.days) ?? []);
  // ticket 540: a registry event (panel, page, menu, shortcut) is counted only while Labs > Usage timeline is on; other ids (frecency) are as before.
  server.handle('usage.event', (p) => {
    s.signals?.usageEvent(p.featureId); // ticket 1583: a fixed list only; counted before the Labs gate below, which belongs to the local timeline
    if (UsageTimelineService.isRegistered(p.featureId) && !s.labs?.allows(USAGE_TIMELINE.labId)) return ok;
    s.usage?.recordEvent(p.kind, p.featureId, { sessionId: p.sessionId, projectId: p.projectId });
    return ok;
  });
  server.handle('usage.timeline', (p) => s.usageTimeline?.timeline(p.from, p.to) ?? { on: false, from: p.from, to: p.to, now: Date.now(), recording: false, since: null, coverage: [], heat: [], hours: [], days: [], projects: [], clis: [], surfaces: [], hurdles: [], wins: { count: 0, examples: [] } });
  server.handle('usage.reset', async () => ({ deleted: (s.usage?.reset() ?? 0) + (s.usageSamples?.reset() ?? 0) + (await s.lastingUsage?.reset() ?? 0) }));
  server.handle('usage.messages.totals', (p) => {
    if (!s.lastingUsage) throw new RpcError(RpcErrorCode.Conflict, 'The usage record is not available');
    return s.lastingUsage.totals(p);
  });
  server.handle('usage.messages.activity', (p) => {
    if (!s.lastingUsage) throw new RpcError(RpcErrorCode.Conflict, 'The usage record is not available');
    return s.lastingUsage.activity(p);
  });
  server.handle('usage.resets', (p) => s.lastingUsage?.resets(p) ?? []);
  server.handle('usage.ledgerHealth', () => {
    if (!s.lastingUsage) throw new RpcError(RpcErrorCode.Conflict, 'The usage record is not available');
    return s.lastingUsage.health();
  });
  server.handle('usage.recheck', (p) => s.usageMonitor?.recheck(p.accountId, p.reason) ?? Promise.resolve([]));
  server.handle('usage.helpers', (p) => s.lastingUsage?.helpers(p.chatId) ?? []);
  server.handle('usage.eaters', (p) => s.usage?.eaters(p.sinceMs, s.usageSamples, p.accountId) ?? { rows: [], unassigned: [] });
  server.handle('usage.activity', (p) => {
    if (p.scope === 'mac' && s.macActivity) { s.macActivity.ensureStarted(); return s.macActivity.query(p); }
    return s.usage?.activity(p) ?? emptyActivity();
  });
  server.handle('usage.macStatus', () => { s.macActivity?.ensureStarted(); return s.macActivity?.status() ?? { state: 'labs-off' as const, done: null, total: null, lastPassAt: null, unreadable: [] }; });
  server.handle('usage.activityExport', (p) => {
    if (!s.usage) throw new RpcError(RpcErrorCode.Conflict, 'The usage ledger is not available');
    const mac = s.macActivity;
    return s.usage.exportActivity(p, p.query.scope === 'mac' && mac ? (q) => mac.query(q) : undefined);
  });
  server.handle('schedule.list', async (p) => ({ items: await s.sessions.scheduleListSettled(p.sessionId) }));
  const schedules = (): ScheduleService => {
    if (!s.schedules) throw new RpcError(RpcErrorCode.Conflict, SCHEDULES.copy.unavailable);
    return s.schedules;
  };
  server.handle('schedules.list', () => schedules().list());
  server.handle('schedules.save', (p) => schedules().save(p));
  server.handle('schedules.remove', (p) => schedules().remove(p.id));
  server.handle('schedules.setPaused', (p) => schedules().setPaused(p.id, p.paused));
  server.handle('schedules.runNow', (p) => schedules().runNow(p.id));
  server.handle('usage.samples', (p) => s.usageSamples?.list(p) ?? []);
  server.handle('supervisor.wait', (q) => { s.supervisor?.wait(q.sessionId); return ok; });
  server.handle('supervisor.list', () => s.supervisor?.list() ?? { enabled: false, watching: 0, checkedAt: null, chats: [] });
  // IDX-1604: Run watch.
  server.handle('running.list', () => s.runWatch?.list() ?? EMPTY_RUN_LIST);
  server.handle('running.resources', async () => (await s.runWatch?.resources()) ?? { at: Date.now(), rows: [] });
  server.handle('running.stop', async (p) => ({ stopped: (await s.runWatch?.stopItem(p.id)) ?? false }));
  server.handle('running.clear', (p) => ({ cleared: s.runWatch?.clearItem(p.id) ?? false }));
  // IDX-732: the time ledger (same switch as the usage ledger; local only, ids and times).
  server.handle('time.status', () => s.time?.status() ?? { enabled: false, rows: 0, since: null, idleLimitMs: TIME_LEDGER.idleLimitMs, open: 0 });
  server.handle('time.summary', (p) => {
    if (!s.time) throw new RpcError(RpcErrorCode.Conflict, 'The time ledger is not available');
    return s.time.summary(p.from, p.to);
  });
  server.handle('time.insights', (p) => {
    if (!s.time) throw new RpcError(RpcErrorCode.Conflict, 'The time ledger is not available');
    return s.time.insights(p.from, p.to);
  });
  server.handle('release.event', (p) => { s.time?.releaseEvent(p.kind, p.version, p.detail); if (p.kind === 'failed') s.signals?.error('update-failed'); return ok; });
  // Ticket 1583: the daily anonymous counts. Ids from fixed lists only; nothing here takes text.
  server.handle('signals.feature', (p) => { s.signals?.feature(p.id); return ok; });
  server.handle('signals.pending', () => s.signals?.pending() ?? { on: false, doc: null });
  server.handle('time.session', (p) => s.time?.session(p.sessionId) ?? { focus: 0, review: 0, agent: 0, wait: 0, waits: 0, since: null });
  server.handle('time.presence', (p) => { s.time?.presence(p); try { s.signals?.presence(p); } catch { /* a count */ } s.presence?.report(p); try { s.onPresence?.(p); } catch { /* a convenience */ } return ok; });
  server.handle('time.reset', () => ({ deleted: s.time?.reset() ?? 0 }));
  server.handle('time.export', (p) => {
    if (!s.time) throw new RpcError(RpcErrorCode.Conflict, 'The time ledger is not available');
    return s.time.export(p.format);
  });
  server.handle('usage.export', async () => {
    if (!s.usage) throw new RpcError(RpcErrorCode.Conflict, 'The usage ledger is not available');
    const base = s.usage.export();
    const msgs = s.lastingUsage ? await s.lastingUsage.exportMessages() : undefined;
    return msgs ? { ...base, messagesPath: msgs.path, messageRows: msgs.rows } : base;
  });
  server.handle('metrics.record', (p) => { s.metrics?.timing(p.timing, p.ms); return ok; });

  server.handle('host.ping', () => ({ pong: true as const, ts: info.now() }));
  server.handle('host.version', () => ({ version: info.version, protocol: PROTOCOL_VERSION }));
  // IDX-746: the handshake. The client's own version and features are read for validation only; the answer is what this Mac has.
  server.handle('host.hello', () => ({
    hostVersion: info.version,
    protocol: { ...PHONE_COMPAT.protocol },
    features: PHONE_COMPAT.features.map((f) => f.id),
    methods: [...PHONE_REMOTE.methods],
    events: [...PHONE_REMOTE.events],
    deprecated: [],
    phoneMin: PHONE_COMPAT.phoneMin,
    phoneLatest: PHONE_COMPAT.phoneLatest,
  }));
  // IDX-701: which machine this is (the `host` of `{ host, path }`).
  server.handle('host.info', () => ({ hostId: 'unknown', platform: process.platform, headless: false, address: HOST_BIND_ADDRESS, ...info.machine, version: info.version }));
  server.handle('host.previewPorts', async () => {
    const ports = await listChildListenPorts(children.list());
    return { ports: ports.map((row) => ({ port: row.port, pid: row.pid, address: row.address })) };
  });
  server.handle('profile.list', () => { s.agentPresence?.refreshIfStale(); return s.profiles.listPublic(); });
  server.handle('profile.setEnv', (p) => {
    // Leaving the Antigravity chat view would end the live turn and cancel its waiting request: refuse until it is answered.
    if (p.name === AGY_CHAT.personalChatOffEnv && p.value === AGY_CHAT.personalChatOffValue && s.sessions.waitingOnAccount(p.id)) throw new Error(AGY_CHAT.copy.switchOffWaiting);
    return s.profiles.setEnv(p.id, p.name, p.value);
  });
  server.handle('gemini.adoptShellKey', async (p) => {
    const value = process.env.GEMINI_API_KEY?.trim();
    if (!value) return { saved: false };
    await s.profiles.setEnv(p.id, 'GEMINI_API_KEY', value);
    return { saved: true };
  });
  // IDX-68 Accounts.
  // IDX-98: a new account, or one whose sign-in settings changed, gets its model list warmed in the background.
  server.handle('account.create', async (p) => {
    const a = await s.profiles.create(p.kind, p.label, p.config, p.sharing);
    void s.accounts?.warm([a.id]);
    return a;
  });
  server.handle('account.update', async (p) => {
    const a = await s.profiles.update(p.id, { label: p.label, config: p.config });
    if (Object.keys(p.config ?? {}).some((k) => k !== 'models')) { s.accounts?.forgetModels(p.id); void s.accounts?.warm([p.id]); }
    return a;
  });
  server.handle('account.delete', (p) => { s.profiles.delete(p.id); s.accounts?.forget(p.id); return ok; });
  server.handle('account.info', (p) => {
    if (!s.accounts) throw new Error('Account checks are not available in this host');
    return s.accounts.info(p.id);
  });
  server.handle('account.setNote', (p) => { s.profiles.setNote(p.id, p.note); return ok; });
  server.handle('account.validateFolder', (p) => s.profiles.validateFolder(p.provider, p.path, p.selfId));
  server.handle('account.claudeSignIns', () => s.profiles.claudeSignIns());
  server.handle('account.validateSlot', (p) => s.profiles.validateSlot(p.path, p.selfId));
  server.handle('account.sharing', (p) => {
    if (!s.accounts) throw new Error('Account checks are not available in this host');
    return s.accounts.sharing(p.id);
  });
  server.handle('account.setSharing', (p) => {
    if (!s.accounts) throw new Error('Account checks are not available in this host');
    return s.accounts.setSharing(p.id, p.mode, p.selected ?? []);
  });
  server.handle('account.relinkShare', (p) => {
    if (!s.accounts) throw new Error('Account checks are not available in this host');
    return s.accounts.relinkShare(p.id, p.item, p.replace === true);
  });
  server.handle('account.revealFolder', async (p) => {
    if (!s.accounts) throw new Error('Account checks are not available in this host');
    await s.accounts.revealFolder(p.id);
    return ok;
  });
  server.handle('account.folderState', (p) => {
    if (!s.accounts) throw new Error('Account checks are not available in this host');
    return s.accounts.folderState(p.id);
  });
  server.handle('account.revealRetired', async (p) => {
    if (!s.accounts) throw new Error('Account checks are not available in this host');
    await s.accounts.revealRetired(p.path);
    return ok;
  });
  server.handle('account.retiredFolders', () => s.profiles.retired());
  server.handle('account.deleteFolder', async (p) => { await s.profiles.deleteRetired(p.path, p.confirmName, p.iMadeIt === true); return ok; });
  server.handle('account.dismissFolder', (p) => { s.profiles.dismissRetired(p.path); return ok; });
  server.handle('account.consent', (p) => s.profiles.consent(p.id, p.projectId));
  server.handle('account.status', (p) => {
    if (!s.accounts) throw new Error('Account checks are not available in this host');
    return s.accounts.status(p.id, p.patient === true);
  });
  server.handle('account.lastStatus', () => s.accounts?.lastStatus() ?? []);
  server.handle('account.diagnose', (p) => {
    if (!s.accounts) throw new Error('Account checks are not available in this host');
    return s.accounts.diagnose(p.id);
  });
  server.handle('account.repair', (p) => {
    if (!s.accounts) throw new Error('Account checks are not available in this host');
    return s.accounts.repair(p.id, p.repair);
  });
  // IDX-78: usage per account (last known), the per-account model list for the picker, the custom endpoint Check.
  server.handle('account.usage', () => s.accounts?.usage() ?? []);
  server.handle('account.details', () => s.profiles.listPublic().flatMap((a) => {
    const details = s.accounts?.details(a.id);
    return details ? [{ accountId: a.id, details }] : [];
  }));
  server.handle('account.models', async (p) => {
    // The built-in Claude account keeps the existing path: live chat list, then the shared cache / cold-start probe.
    // Ticket 1389: opening the picker never starts an agent; only an explicit Refresh (`refresh: true`) may.
    const probe = p.refresh === true;
    if (s.profiles.kind(p.id) === 'claude-default') {
      const models = await s.sessions.models(undefined, p.id, { probe });
      return { models, source: models.length ? 'cli' as const : 'none' as const };
    }
    if (!s.accounts) return { models: [], source: 'none' as const };
    return s.accounts.models(p.id, { probe });
  });
  server.handle('account.localOffer', async () => (s.accounts ? s.accounts.localOffer() : { models: [] }));
  server.handle('account.checkEndpoint', (p) => {
    if (!s.accounts) throw new Error('Account checks are not available in this host');
    return s.accounts.checkEndpoint(p);
  });
  server.handle('account.checkGateway', (p) => {
    if (!s.accounts) throw new Error('Account checks are not available in this host');
    return s.accounts.checkGateway(p);
  });
  server.handle('session.setAccount', (p) => (s.moveAccount ?? s.sessions.setAccount.bind(s.sessions))(p.id, p.profileId, p.meteredConsent));
  server.handle('secrets.status', () => s.secrets.status());
  server.handle('secrets.provide', (p) => {
    s.secrets.authorize(p.providerToken);
    return s.secrets.provide('key' in p ? { key: Buffer.from(p.key, 'base64'), state: 'keychain', fresh: p.fresh } : { unavailable: p.unavailable });
  });
  server.handle('secrets.reset', (p) => {
    s.secrets.authorize(p.providerToken);
    return s.secrets.reset();
  });

  server.handle('project.list', (p) => s.projects.list(p));
  // IDX-706: the "what is this" cards: cache first, stale ones read in the background.
  server.handle('syncCheck.run', (p) => s.syncCheck?.check(p) ?? { enabled: false, ranAt: null, findings: [], more: 0, notes: [], counts: { projects: 0, commits: 0, chats: 0 } });
  server.handle('project.cards', async (p) => {
    await s.recall?.warmCounts(); // ticket 2007: the chats saved outside, counted in slices first
    return s.projectCards?.cards(p) ?? { cards: [], refreshing: 0 };
  });
  // IDX-597: Try it N ways (Labs). Off answers an empty list; every other call is refused by the service.
  const needCompare = (): CompareService => { if (!s.compare) throw new RpcError(RpcErrorCode.NotFound, 'This is not available.'); return s.compare; };
  server.handle('compare.canCopy', (p) => s.compare ? s.compare.canCopy(p.projectId) : { copies: false });
  server.handle('compare.list', (p) => s.compare?.list(p) ?? { enabled: false, runs: [] });
  server.handle('compare.start', (p) => needCompare().start(p));
  server.handle('compare.get', (p) => needCompare().get(p.id));
  server.handle('compare.runTests', (p) => needCompare().runTests(p.id, p.n));
  server.handle('compare.keep', (p) => needCompare().keep(p.id, p.n, p.asUncommitted));
  server.handle('compare.discard', (p) => needCompare().discard(p.id, p.n));
  server.handle('compare.steer', (p) => needCompare().steer(p.id, p.n, p.text));
  server.handle('compare.stop', (p) => needCompare().stop(p.id, p.n));
  server.handle('compare.note', (p) => needCompare().note(p.id, p.text));
  server.handle('compare.pick', (p) => needCompare().pick(p.id, p.n));
  server.handle('compare.archive', (p) => needCompare().archive(p.id));
  server.handle('compare.keepRun', (p) => needCompare().keepRun(p.id));
  server.handle('compare.cleanup', () => needCompare().cleanup());
  // IDX-725: Found folders (Labs). Off answers an empty list and does no work; nothing here adds a project or writes in a folder.
  const noFound = { enabled: false, cap: null, folders: [], ignored: 0, scan: { running: false, startedAt: null, finishedAt: null, dirsListed: 0, reading: 0, partial: false, skippedHuge: 0, error: null } };
  // IDX-539: frecency. Without the service (old test wiring) records are dropped and the list is empty.
  server.handle('frecency.record', (p) => { s.frecency?.record(p.kind, p.key, p.projectId); return ok; });
  server.handle('frecency.scores', (p) => s.frecency?.scores(p.kind, p.limit) ?? { scores: [], total: 0 });
  server.handle('frecency.forget', () => ({ removed: s.frecency?.forget() ?? 0 }));
  // IDX-726 / IDX-627: Jira and PR beside the chat (Labs). Without the service (old test wiring) nothing shows and nothing is saved.
  const links = (): LinksService => { if (!s.links) throw new RpcError(RpcErrorCode.Conflict, 'Jira and PR links are not available'); return s.links; };
  server.handle('jira.status', () => s.links?.status() ?? { enabled: false, configured: false, site: null, email: null, tokenHint: null });
  server.handle('jira.save', (p) => links().save(p));
  server.handle('jira.clear', () => links().clear());
  server.handle('jira.issue', (p) => links().issue(p.key, p.projectId));
  server.handle('jira.tag', (p) => links().tag(p.sessionId, p.key));
  server.handle('jira.chat', (p) => s.links?.chat(p.sessionId) ?? null);
  // IDX-1247: voice notes. `voice.status` / `voice.transcribe` are phone methods; config and the key stay on the Mac.
  const voice = (): VoiceService => { if (!s.voice) throw new RpcError(RpcErrorCode.Conflict, VOICE_NOTES.copy.errors.noEngine); return s.voice; };
  server.handle('voice.status', () => voice().status());
  server.handle('voice.transcribe', (p) => { s.signals?.feature('voice'); return voice().transcribe(p); });
  server.handle('voice.config', () => voice().config());
  server.handle('voice.save', (p) => voice().save(p));
  server.handle('voice.clearKey', () => voice().clearKey());
  server.handle('voice.test', () => voice().test());
  server.handle('pr.status', (p) => s.links?.prStatus(p.sessionId) ?? null);
  // IDX-1166 (wave 5 lane C): commit, push, open a pull request and send failed checks back. Every git and gh command is checked by the allow-list first.
  const gitSvc = (): GitService => { if (!s.git) throw new RpcError(RpcErrorCode.Conflict, 'Git is not available'); return s.git; };
  const prSvc = (): PrService => { if (!s.pr) throw new RpcError(RpcErrorCode.Conflict, 'Pull requests are not available'); return s.pr; };
  server.handle('git.status', (p) => gitSvc().status(p.sessionId));
  server.handle('git.commitPlan', (p) => gitSvc().commitPlan(p.sessionId));
  server.handle('git.commit', (p) => gitSvc().commit(p));
  server.handle('git.undoCommit', async (p) => { await gitSvc().undoCommit(p.sessionId, p.sha); return {}; });
  server.handle('git.renameBranch', (p) => gitSvc().renameBranch(p.sessionId, p.name));
  server.handle('pr.plan', (p) => prSvc().plan(p.sessionId));
  server.handle('pr.create', (p) => prSvc().create(p));
  server.handle('pr.checks', (p) => prSvc().checks(p.sessionId));
  server.handle('pr.failureReport', (p) => prSvc().failureReport(p.sessionId));
  // IDX-1183 UX-48: the review comments waiting to be sent go in the same message as the failing checks (one send, not two).
  server.handle('pr.sendFailure', async (p) => {
    const ids = p.withComments ?? [];
    const extra = ids.length > 0 ? s.sessions.review.draftsText(p.sessionId, ids) : undefined;
    const sent = await prSvc().sendFailure(p.sessionId, p.confirmThird === true, extra);
    if (ids.length > 0) s.sessions.review.markDraftsSent(p.sessionId, ids, sent.messageId);
    s.sessions.personAsked(p.sessionId);
    return sent;
  });
  server.handle('pr.rerunFailed', async (p) => { await prSvc().rerunFailed(p.sessionId); return {}; });
  server.handle('pr.shipHold', (p) => { prSvc().shipHold(p.sessionId, p.on); return {}; });
  // IDX-236: Background agents (Labs). Off answers an empty list and runs nothing.
  const noBg = { enabled: false, state: 'off' as const, agents: [], dropped: 0, claudePath: null, readAt: null };
  server.handle('bgAgents.list', () => s.bgAgents?.list() ?? noBg);
  server.handle('bgAgents.stop', (p) => s.bgAgents?.stop(p.id) ?? noBg);
  server.handle('bgAgents.peek', (p) => s.bgAgents?.peek(p.id) ?? { enabled: false, state: 'off' as const, id: p.id, lines: [], truncated: false });
  server.handle('found.list', (p) => s.foundFolders?.list(p) ?? noFound);
  server.handle('found.scan', () => s.foundFolders?.scan() ?? noFound);
  server.handle('found.ignore', (p) => s.foundFolders?.ignore(p.path, p.scope) ?? noFound);
  server.handle('found.restore', () => s.foundFolders?.restore() ?? noFound);
  server.handle('found.config', () => s.foundFolders?.config() ?? { roots: [], excludes: [], depth: 4, isDefault: true });
  server.handle('found.setConfig', (p) => s.foundFolders?.setConfig(p) ?? { roots: [], excludes: [], depth: 4, isDefault: true });
  server.handle('project.create', (p) => s.projects.create(p));
  server.handle('project.clone', async (p) => {
    const parent = p.parent ?? join(homedir(), 'src');
    let dest: string;
    try {
      dest = await cloneGitRepo({ url: p.url, parent, ...(p.name ? { name: p.name } : {}) });
    } catch (err) {
      throw invalid(err instanceof Error ? err.message : REMOTE_HOST.copy.cloneFailed);
    }
    return s.projects.create({ path: dest, ...(p.name ? { name: p.name } : {}) });
  });
  server.handle('project.createSandbox', (p) => s.projects.createSandbox(p));
  server.handle('project.promote', (p) =>
    // IDX-108: the CLIs keep their sessions under the folder path: they move with the folder so every chat resumes.
    s.projects.promote(p, (from, to) => s.sessions.moveSessionStores(p.id, from, to), () => s.sessions.stopProject(p.id)));
  server.handle('project.delete', async (p) => {
    await s.sessions.stopProject(p.id);
    s.views.closeForProject(p.id);
    await s.projects.remove(p.id);
    return { ok: true as const };
  });
  server.handle('project.archive', (p) => {
    const project = s.projects.archive(p.id);
    s.views.closeForProject(p.id); // IDX-7: an archived project's popped-out views close (their windows follow)
    return project;
  });
  server.handle('project.open', (p) => s.projects.open(p.id));
  server.handle('project.unarchive', (p) => s.projects.unarchive(p.id));
  server.handle('archive.takeNotice', () => ({ idleSandboxes: s.projects.takeIdleSweepCount(), emptyChats: s.sessions.takeEmptySweepCount() }));
  server.handle('project.saveAsProject', (p) => s.projects.saveAsProject(p.id));
  server.handle('project.rename', (p) => s.projects.rename(p.id, p.name));
  server.handle('project.setPinned', (p) => s.projects.setPinned(p.id, p.pinned));
  server.handle('project.reorderPinned', (p) => s.projects.reorderPinned(p.ids));

  server.handle('session.list', (p) => s.sessions.list(p));
  server.handle('session.create', (p) => s.sessions.create(p));
  server.handle('session.handover', (p) => runHandover({ sessions: s.sessions, ledger: memory() }, p));
  server.handle('session.quickStart', (p) => s.sessions.quickStart(p));
  server.handle('session.setChatOptions', (p) => s.sessions.setChatOptions(p.id, { effort: p.effort, fastMode: p.fastMode, outputStyle: p.outputStyle, autoCompactWindow: p.autoCompactWindow }));
  server.handle('session.chatOptionsInfo', (p) => s.sessions.chatOptionsInfo(p.id));
  server.handle('session.resume', (p) => s.sessions.resume(p.id, { restart: true })); // IDX-713: the person's Retry
  // IDX-157: chat process lifecycle (Diagnostics ▸ Running now; ⌘W on a chat frees its CLI unless it is busy).
  server.handle('session.release', (p) => s.sessions.release(p.id));
  server.handle('project.releaseIdle', async (p) => ({ stopped: await s.sessions.releaseProjects(p.projectIds) }));
  server.handle('session.runningVersion', (p) => s.sessions.runningVersion(p.id));
  server.handle('session.liveIds', () => s.sessions.liveIds()); // IDX-232
  server.handle('processes.stop', (p) => s.sessions.release(p.sessionId, { force: true }));
  server.handle('processes.list', () => runningProcesses({
    chat: (id) => {
      try {
        const x = s.sessions.get(id);
        let projectName: string | undefined;
        try { projectName = s.projects.get(x.projectId).name; } catch { /* gone */ }
        return { title: x.title, projectName };
      } catch { return undefined; }
    },
    live: () => s.sessions.liveChats(),
    startedVersion: (id) => s.sessions.runningVersion(id).started ?? undefined,
    idleStopMs: () => s.sessions.lifecycleSettings().idleStopMs(),
    maxLive: () => s.sessions.lifecycleSettings().maxLive(),
    ...(s.sessions.lifecycleSettings().view ? { view: () => s.sessions.lifecycleSettings().view!() } : {}),
  }));
  server.handle('session.fork', (p) => s.sessions.fork(p.id));
  server.handle('session.rewindPlan', (p) => { s.signals?.feature('rewind'); return s.sessions.rewindPlan(p.id, p.messageId); }); // ticket 1583: counted when the panel opens
  server.handle('session.rewind', (p) => s.sessions.rewind(p.id, p.messageId, p.mode));
  // IDX-625 P1: turn snapshots (Settings ▸ Chats ▸ Beta features ▸ Turn snapshots).
  server.handle('session.snapshotPlan', (p) => { s.signals?.feature('snapshots'); return s.sessions.snapshotPlan(p.id, p.messageId); });
  server.handle('session.snapshotRestore', (p) => s.sessions.snapshotRestore(p.id, p.messageId, p.paths));
  server.handle('session.snapshotFileDiff', (p) => s.sessions.snapshotFileDiff(p.id, p.messageId, p.path));
  server.handle('session.lineWhy', (p) => s.sessions.lineWhy(p.id, p.messageId, p.path, p.side, p.line));
  server.handle('session.snapshotUndo', (p) => s.sessions.snapshotUndo(p.id, p.messageId, p.undoId));
  // Ticket 625: branch badge, setup command, safe delete of a chat's copy.
  const copies = () => {
    if (!s.worktrees) throw new RpcError(RpcErrorCode.Conflict, 'Copies are not available');
    return s.worktrees;
  };
  const copyCall = <T>(fn: () => T | Promise<T>): Promise<T> => Promise.resolve().then(fn).catch((e: unknown) => {
    throw new RpcError(RpcErrorCode.Conflict, e instanceof Error ? e.message : String(e));
  });
  server.handle('branch.badges', (p) => copyCall(() => copies().badges(p.ids)));
  server.handle('worktree.setupGet', (p) => copyCall(() => copies().setupGet(p.projectId)));
  server.handle('worktree.setupSet', (p) => copyCall(() => copies().setupSet(p.projectId, p.command)));
  server.handle('worktree.preview', (p) => copyCall(() => copies().preview(p.id)));
  server.handle('worktree.remove', (p) => copyCall(() => copies().remove(p.id)));
  server.handle('worktree.undo', (p) => copyCall(() => copies().undo(p.undoId)));
  server.handle('worktree.conflicts', (p) => copyCall(() => copies().conflicts(p.id)));
  server.handle('worktree.copies', () => copyCall(() => copies().copies()));
  server.handle('worktree.reclaim', (p) => copyCall(() => copies().reclaim(p.id, p.paths)));
  server.handle('worktree.includeGet', (p) => copyCall(() => copies().includeGet(p.projectId)));
  server.handle('worktree.includeSet', (p) => copyCall(() => copies().includeSet(p.projectId, p.text)));
  server.handle('worktree.bringIn', (p) => copyCall(() => copies().bringChat(p.id, p.asUncommitted === undefined ? undefined : { asUncommitted: p.asUncommitted })));
  server.handle('worktree.choiceGet', (p) => copyCall(() => copies().choiceGet(p.projectId)));
  server.handle('worktree.choiceSet', (p) => copyCall(() => copies().choiceSet(p.projectId, p.mode)));
  server.handle('worktree.keepSet', (p) => copyCall(() => copies().keepSet(p.days)));
  // IDX-1587: a send from a window (not a host-internal call) is the person typing; it decides whether a coordinator may hand a note on this turn.
  server.handle('session.send', (p, client) => { if (client.clientId !== INTERNAL_CLIENT.clientId) s.sessions.expectPerson(p.id); return s.sessions.send(p.id, p.input, { from: client.clientId === INTERNAL_CLIENT.clientId ? undefined : client.clientId }); });
  server.handle('session.runShell', (p) => s.sessions.runShell(p.id, p.command));
  server.handle('session.stopShell', async (p) => {
    await s.sessions.stopShell(p.id, p.messageId);
    return ok;
  });
  server.handle('passingRetry.list', () => s.sessions.passing.list());
  server.handle('passingRetry.cancel', (p) => { s.sessions.passing.drop(p.sessionId); return ok; });
  server.handle('session.interrupt', async (p) => {
    await s.sessions.interrupt(p.id, p.redirect === true, p.everything !== true);
    return ok;
  });
  server.handle('session.returnToChat', (p) => s.sessions.returnToChat(p.id));
  server.handle('session.continueAfterRestart', async (p) => { const out = await s.sessions.continueAfterRestart(p.id); s.sessions.personAsked(p.id); return out; });
  server.handle('session.restartCarriedOn', () => s.sessions.restartCarriedOn());
  server.handle('restart.preview', () => s.sessions.restartPreview());
  server.handle('restart.cutOff', () => s.sessions.restartCutOff());
  server.handle('restart.cutOffDismiss', (p) => { s.sessions.dismissRestartCutOff(p.sessionId); return ok; });
  server.handle('session.terminalConversations', (p) => s.sessions.terminalConversations(p.id));
  server.handle('session.useConversation', (p) => s.sessions.useConversation(p.id, p.providerSessionId));
  server.handle('session.dismissRestart', (p) => { s.sessions.dismissRestart(p.id); return ok; });
  server.handle('runstate.snapshot', () => ({ marked: s.sessions.snapshotRunState() }));
  server.handle('session.transcript', async (p) => {
    const read = await s.sessions.transcriptMessages(p.id);
    const hider = new RecordHider(); // ticket 1909: the agent's own file is never changed; what is shown and copied from it is
    return { ...read, messages: read.messages.map((m) => ({ ...m, parts: hider.parts(m.parts) })) };
  });
  server.handle('session.keepChatBranch', (p) => s.sessions.keepChatBranch(p.id, p.messageId));
  server.handle('session.startOver', (p) => s.sessions.startOver(p.id));
  server.handle('session.continueOnSignIn', (p) => s.sessions.continueOnSignIn(p.id));
  server.handle('session.startInFolder', (p) => s.sessions.startInProjectFolder(p.id));
  server.handle('session.takeQueued', (p) => s.sessions.takeQueued(p.id, p.then));
  server.handle('session.cancelQueued', (p) => s.sessions.cancelQueued(p.id, p.messageId));
  server.handle('session.promoteQueued', (p) => s.sessions.promoteQueued(p.id, p.messageId));
  server.handle('session.reorderQueued', (p) => s.sessions.reorderQueued(p.id, p.order));
  server.handle('session.restorePaused', (p) => s.sessions.restorePaused(p.id, p.messageId));
  server.handle('session.setPhoneAccess', (p) => s.sessions.setPhoneAccess(p.id, p.enabled));
  server.handle('session.phoneState', (p) => s.sessions.phoneState(p.id));
  server.handle('session.measured', (p) => s.sessions.measured(p.id));
  // ticket 1887: a side question never touches the chat.
  server.handle('session.sideAsk', (p) => s.sessions.side.ask(p));
  server.handle('session.sideCancel', (p) => s.sessions.side.cancel(p.id, p.requestId));
  server.handle('session.recap', async (p) => {
    const facts = await s.sessions.recap(p.id);
    let extras = {};
    try { extras = handoffExtras(s.memory?.read({ chatId: p.id }).entries ?? [], s.contextChanges?.view(p.id)?.current?.compactionSummary); } catch { /* a memory record that cannot be read leaves the plain hand-off */ }
    return { ...facts, ...extras };
  });
  // IDX-674 P0: the phone's result card and catch-up list (stored rows only, rules only).
  server.handle('session.result', (p) => (p.settled === true ? s.sessions.settledResult(p.id, { detail: p.detail === true }) : s.sessions.result(p.id, { detail: p.detail === true })));
  server.handle('session.results', (p) => s.sessions.results(p));
  server.handle('session.suggest', (p) => s.sessions.suggest(p));
  server.handle('session.mergedPrs', () => s.sessions.mergedPrs());
  server.handle('session.terminalChats', (p) => s.sessions.terminalChats(p));
  server.handle('session.importTerminal', (p) => s.sessions.importTerminal(p.projectId, p.providerSessionId, p.permissionMode));
  server.handle('session.moveToBackground', async (p) => ({ moved: await s.sessions.moveToBackground(p.id, p.toolUseId) }));
  server.handle('session.stopTask', async (p) => {
    await s.sessions.stopTask(p.id, p.taskId);
    return ok;
  });
  server.handle('session.jobTail', (p) => s.sessions.jobTail(p.id, p.taskId, p.full === true));
  server.handle('session.answerPermission', (p) => s.sessions.answerPermission(p.id, p.permissionId, p.decision, { message: p.message, answers: p.answers, mode: p.mode, elicitation: p.elicitation, via: p.via ?? 'mac', phoneName: p.phoneName, phonePath: p.phonePath }));
  server.handle('session.setModel', (p) => s.sessions.setModel(p.id, p.model));
  server.handle('session.setMode', (p) => s.sessions.setMode(p.id, p.mode, p.phoneName));
  server.handle('session.rename', (p) => s.sessions.rename(p.id, p.title));
  server.handle('session.smartSummarise', (p) => s.sessions.smartSummarise(p.id));
  server.handle('session.smartModels', () => s.sessions.smartTitleModels());
  server.handle('session.archive', async (p) => {
    const session = await s.sessions.archive(p.id);
    s.views.closeForSession(p.id);
    return session;
  });
  server.handle('session.unarchive', (p) => s.sessions.unarchive(p.id));
  server.handle('session.setPinned', (p) => s.sessions.setPinned(p.id, p.pinned));
  server.handle('session.commands', (p) => s.sessions.commands(p.projectId, p.sessionId, p.kind));
  server.handle('session.models', (p) => s.sessions.models(p.sessionId, p.profileId));
  // Per-turn diffs from host snapshots; a turn without them is NotFound (the UI hides "Open diff").
  server.handle('session.diff', (p) => s.sessions.diff(p.sessionId, p.messageId));
  server.handle('session.revert', (p) => s.sessions.revert(p.sessionId, p.messageId, p.path, p.hunk, { scope: p.scope, hunkHash: p.hunkHash, nowHash: p.nowHash }));
  // IDX-1166 (wave 5 lane B): review of what the agent changed.
  server.handle('session.revertUndo', (p) => s.sessions.review.revertUndo(p));
  server.handle('session.changes', (p) => s.sessions.review.changes(p));
  server.handle('review.get', (p) => s.sessions.review.get(p.sessionId));
  server.handle('review.accept', (p) => { s.sessions.review.accept(p); return {}; });
  server.handle('review.comment', (p) => s.sessions.review.comment(p));
  server.handle('review.sendComments', async (p) => { const out = await s.sessions.review.sendComments(p); s.sessions.personAsked(p.sessionId); return out; });
  server.handle('mcp.status', (p) => s.sessions.mcpStatus(p.sessionId));
  server.handle('session.contextMap', (p) => s.sessions.contextMap(p.sessionId));
  server.handle('session.contextChanges', (p) => s.contextChanges?.view(p.sessionId) ?? null);
  server.handle('session.contextReview', (p) => s.contextReview?.(p) ?? { flags: [] });
  server.handle('session.cliLoaded', (p) => s.sessions.cliLoaded(p.sessionId));
  server.handle('mcp.reconnect', (p) => s.sessions.mcpReconnect(p.sessionId, p.name));
  server.handle('mcp.toggle', (p) => s.sessions.mcpToggle(p.sessionId, p.name, p.enabled));
  server.handle('prompt.history', (p) => s.sessions.promptHistory(p.projectId, p.limit));
  // IDX-716: hits in chats started elsewhere (Labs-allowed projects) join IDX's own.
  // IDX-920: while Past chats is on, those chats come from its own index (its own ⌘K group), so they are not added here twice.
  // IDX-1884: a search result never shows a raw chat link or id: a named chat reads as its name, and the marked matches move with it.
  const chatName = (id: string): string | undefined => { try { return s.sessions.get(id).title; } catch { return undefined; } };
  const quoted = (text: string): string => plainChatText(text, chatName);
  const readable = (h: SessionSearchHit): SessionSearchHit => {
    const { snippet, matches } = plainChatSnippet(h.snippet, h.matches, chatName);
    const first = matches[0];
    return {
      ...h, snippet, matches, ...(first && snippet !== h.snippet ? { matchStart: first[0], matchLength: first[1] } : {}),
      ...(h.before === undefined ? {} : { before: quoted(h.before) }), ...(h.after === undefined ? {} : { after: quoted(h.after) }),
      ...(h.title === undefined ? {} : { title: quoted(h.title) }),
    };
  };
  server.handle('session.search', async (p) => {
    if (p.sessionId) return s.sessions.search(p.query, p.limit, p.sessionId).map(readable);
    if (s.library) return (await s.library.search(p)).map(readable);
    const base = s.sessions.search(p.query, p.limit);
    return (await (s.outside && !s.recall?.enabled() ? s.outside.withHits(p.query, base, p.limit ?? SEARCH.defaultLimit) : base)).map(readable);
  });
  server.handle('session.find', (p) => s.sessions.find(p.sessionId, p.query));
  const outputs = (): OutputsService => { if (!s.outputs) throw new RpcError(RpcErrorCode.Conflict, 'Outputs are not available'); return s.outputs; };
  server.handle('output.list', (p) => outputs().list(p.projectId, p.query));
  server.handle('output.preview', (p) => outputs().preview(p.id));
  server.handle('output.reveal', (p) => outputs().reveal(p.id));
  server.handle('output.open', (p) => outputs().open(p.id));
  server.handle('output.continue', (p) => outputs().continue(p.id));
  const recall = (): RecallService => { if (!s.recall) throw new RpcError(RpcErrorCode.Conflict, 'Past chats are not available'); return s.recall; };
  server.handle('recall.search', async (p) => (await recall().search(p)).map((h) => ({ ...h, ...plainChatSnippet(h.snippet, h.matches, chatName), title: quoted(h.title) })));
  server.handle('recall.recent', (p) => recall().recent(p));
  server.handle('recall.folders', (p) => recall().folders(p));
  server.handle('recall.counts', () => recall().counts());
  server.handle('recall.read', (p) => recall().read(p));
  server.handle('recall.status', () => recall().status());
  server.handle('recall.rebuild', () => recall().rebuild());
  const outside = (): OutsideChatsService => { if (!s.outside) throw new RpcError(RpcErrorCode.Conflict, 'Chats started elsewhere are not available'); return s.outside; };
  server.handle('outside.list', (p) => outside().list(p.projectId, { refresh: p.refresh, includeHidden: p.includeHidden }));
  server.handle('outside.preview', (p) => outside().preview(p));
  server.handle('outside.open', (p) => outside().open(p));
  server.handle('outside.hide', (p) => outside().hide(p));
  // IDX-700: the search index (switch, state, rebuild).
  server.handle('search.status', () => s.sessions.searchIndex().status());
  server.handle('search.setEnabled', (p) => s.sessions.searchIndex().setEnabled(p.enabled));
  server.handle('search.rebuild', () => s.sessions.searchIndex().rebuild());
  server.handle('session.messages', (p) => s.sessions.messages(p.id, { beforeTs: p.beforeTs, beforeId: p.beforeId, limit: p.limit, live: true }));

  server.handle('attention.list', () => s.attention.list());
  server.handle('attention.markUnread', (p) => { s.markUnread?.(p.sessionId); return ok; });
  server.handle('attention.seen', (p) => { s.attention.seen(p.sessionId); return ok; });
  server.handle('attention.dismiss', (p) => {
    s.attention.dismiss(p.sessionId);
    s.sessions.dismissed(p.sessionId);
    return ok;
  });

  server.handle('window.register', (p) => s.windows.register(p));
  server.handle('window.saveLayout', (p) => s.windows.saveLayout(p));
  server.handle('window.unregister', (p) => {
    s.windows.unregister(p.id);
    return ok;
  });
  server.handle('window.list', () => s.windows.list());

  server.handle('view.list', () => s.views.list());
  server.handle('view.open', (p) => s.views.open(p));
  server.handle('view.move', (p) => s.views.move(p.id, p.windowId));
  server.handle('view.close', (p) => {
    s.views.close(p.id);
    return ok;
  });
  server.handle('view.locate', (p) => s.views.locate(p));

  // IDX-547: Working rules, resolved for the user layer or a project; and what one chat was (or will be) handed.
  server.handle('rules.get', (p) => {
    if (!s.rules) throw new Error('Working rules are not available');
    return s.rules.state(p.projectId);
  });
  // IDX-509: layered defaults (project > user > remote > built-in).
  const layered = (): LayeredDefaultsService => { if (!s.layered) throw new Error('Layered defaults are not available'); return s.layered; };
  server.handle('defaults.get', (p) => layered().state(p.projectId));
  server.handle('defaults.set', (p) => layered().set(p.projectId, p.id, p.text));
  server.handle('defaults.texts', (p) => layered().texts(p.projectId));
  server.handle('rules.forChat', (p) => {
    if (!s.rules) throw new Error('Working rules are not available');
    const session = s.sessions.get(p.sessionId);
    return s.rules.forChat(session.id, session.kind, session.projectId);
  });
  const appMemory = (): AppMemoryService => {
    if (!s.appMemory) throw new RpcError(RpcErrorCode.InternalError, APP_MEMORY.copy.unavailable);
    return s.appMemory;
  };
  server.handle('memory.page', (p) => appMemory().page(p.scope, p.projectId, p.query));
  server.handle('memory.save', (p) => appMemory().save(p));
  server.handle('memory.update', (p) => appMemory().update(p.id, p));
  server.handle('memory.remove', (p) => { appMemory().remove(p.id); return ok; });
  server.handle('memory.setEnabled', (p) => appMemory().setEnabled(p.id, p.enabled));
  server.handle('memory.given', (p) => appMemory().given(p.sessionId));
  server.handle('memory.pending', (p) => appMemory().pending(p.sessionId));
  server.handle('memory.decide', (p) => appMemory().decide(p.sessionId, p.accept, p.reject, p.scope ?? 'project'));
  server.handle('memory.importCopy', (p) => appMemory().importCopy(p.id, p.scope, p.projectId));
  // Ticket 487: opt-in context pointer files (preview, write for one project, take back).
  const intel = (): IntelService => { if (!s.intel) throw new Error('Notes for agents are not available'); return s.intel; };
  server.handle('intel.preview', (p) => intel().preview(p.projectId));
  server.handle('intel.apply', (p) => intel().apply(p.projectId));
  server.handle('intel.remove', (p) => intel().remove(p.projectId));
  server.handle('settings.get', () => s.settings.get());
  const settingsApplied = (keys: readonly string[]): void => {
    const has = (k: string): boolean => keys.includes(k);
    if (has('claudePath')) s.claudeCli.invalidate(); // IDX-47: a new path applies to the next launch
    if (has('geminiPath')) s.geminiCli.invalidate();
    if (has('grokPath')) s.grokCli.invalidate();
    if (has('cursorPath')) s.cursorCli?.invalidate();
    if (has('kimiPath')) s.kimiCli?.invalidate();
    if (has('codexPath')) s.codexCli?.invalidate();
    if (has('kimiEnabled')) s.profiles.syncKimi(true);
    if (has('opencodePath')) s.opencodeCli?.invalidate();
    if (has('opencodeEnabled')) s.profiles.syncOpenCode(true);
    if (has('dshPath')) s.dshCli?.invalidate();
    if (has('dshEnabled')) s.profiles.ensureDshDefault();
    if (has('keepAwake')) s.keepAwake?.refresh(); // IDX-699: main hears the new choice at once
    if (has('agentsOff') || has('kimiEnabled') || has('opencodeEnabled')) { s.agentPresence?.switched(); void s.sessions.stopSwitchedOff().catch(() => undefined); } // Ticket 1387: windows and phones hear the switch at once; idle processes of an off agent stop
    if (keys.length > 0) s.settingsChanged?.([...keys]); // IDX-1747: every open window takes the change live
  };
  server.handle('settings.set', (p) => {
    const next = s.settings.set(p);
    settingsApplied(Object.keys(p).filter((k) => (p as Record<string, unknown>)[k] !== undefined));
    s.signals?.settingsChanged(); // ticket 1583: turning the counts off deletes what is held at once
    return next;
  });
  // IDX-932: Reset to default (the CLI server's settings tools and Settings > Connections' Reset).
  server.handle('settings.reset', (p) => {
    const next = s.settings.reset(p.keys);
    settingsApplied(p.keys);
    return next;
  });
  // Ticket 1384: a check someone asked for also answers "can this agent run here" (a Detect that ignores the saved path does not).
  const noted = <T extends { found: boolean }>(agent: PresenceAgent, ignoreSetting: boolean | undefined, check: Promise<T>): Promise<T> => check.then((r) => {
    if (!ignoreSetting) s.agentPresence?.record(agent, r.found);
    return r;
  });
  server.handle('claude.check', (p) => noted('claude', p.ignoreSetting, s.claudeCli.check({ ignoreSetting: p.ignoreSetting })));
  server.handle('gemini.check', async (p) => {
    // Whose GEMINI_API_KEY counts: the asked profile, else the first Gemini profile; a locked key store counts as none.
    // IDX-68: the built-in Gemini account (your setup) unless asked; never a metered one picked on its own.
    const id = p.profileId ?? ACCOUNTS.defaultIds.gemini;
    const profileEnv = id ? await s.profiles.resolveEnv(id).catch(() => ({})) : {};
    return noted('gemini', p.ignoreSetting, s.geminiCli.check({ ignoreSetting: p.ignoreSetting, profileEnv }));
  });
  server.handle('grok.check', async (p) => {
    // IDX-458: the built-in Grok account; only the presence of a saved login or XAI_API_KEY is looked at, never its content.
    const profileEnv = await s.profiles.resolveEnv(ACCOUNTS.defaultIds.grok).catch(() => ({}));
    return noted('grok', p.ignoreSetting, s.grokCli.check({ ignoreSetting: p.ignoreSetting, profileEnv }));
  });
  // IDX-1167: read only; starts nothing.
  server.handle('codex.safety', () => {
    if (!s.codexSafety) throw new Error('The Codex gate is not available in this host');
    return s.codexSafety.state();
  });
  // IDX-1167: THE OWNER'S LIVE CHECK. Records `codexVerified` only when the named Ask first Codex chat really had a write raise an IDX approval.
  server.handle('codex.verify', (p) => {
    if (!s.codexSafety) throw new Error('The Codex gate is not available in this host');
    return s.codexSafety.recordVerified(p.sessionId);
  });
  server.handle('codex.check', async (p) => {
    if (s.labs && s.labs.state(CODEX_CLI.labId) === 'off') return { found: false, tried: [], error: CODEX_CLI.gate.off }; // IDX-1167: Off = Codex is not looked for
    // IDX-1167: the built-in Codex account unless asked. `--version` and `codex login status` only: never a login.
    const id = p.profileId ?? ACCOUNTS.defaultIds.codex;
    const profileEnv = id ? await s.profiles.resolveEnv(id).catch(() => ({})) : {};
    if (!s.codexCli) return { found: false, tried: [], error: CODEX_CLI.notFoundMessage };
    return noted('codex', p.ignoreSetting, s.codexCli.check({ ignoreSetting: p.ignoreSetting, profileEnv }));
  });
  server.handle('kimi.check', async (p) => {
    // IDX-969: the built-in Kimi account unless asked. `--version` and a presence check only: never a login.
    const id = p.profileId ?? ACCOUNTS.defaultIds.kimi;
    const profileEnv = id ? await s.profiles.resolveEnv(id).catch(() => ({})) : {};
    if (!s.kimiCli) return { found: false, tried: [], error: KIMI_CLI.notFoundMessage };
    return noted('kimi', p.ignoreSetting, s.kimiCli.check({ ignoreSetting: p.ignoreSetting, profileEnv }));
  });
  server.handle('opencode.check', async (p) => {
    // IDX-970: the built-in OpenCode account unless asked. `--version` and a presence check only: never a login.
    const id = p.profileId ?? ACCOUNTS.defaultIds.opencode;
    const profileEnv = id ? await s.profiles.resolveEnv(id).catch(() => ({})) : {};
    if (!s.opencodeCli) return { found: false, tried: [], error: OPENCODE_CLI.notFoundMessage };
    return noted('opencode', p.ignoreSetting, s.opencodeCli.check({ ignoreSetting: p.ignoreSetting, profileEnv }));
  });
  server.handle('opencode.providers', () => {
    const path = openCodeConfigPath(process.env);
    return { path, providers: readCustomProviders(path) };
  });
  server.handle('opencode.saveProvider', (p) => {
    const path = openCodeConfigPath(process.env);
    const r = saveCustomProvider(path, p);
    if (r.ok) { s.accounts?.forgetModels(ACCOUNTS.defaultIds.opencode); void s.accounts?.warm([ACCOUNTS.defaultIds.opencode]); }
    return r.ok ? { ok: true, path: r.path } : { ok: false, error: r.error };
  });
  server.handle('cursor.check', async (p) => {
    // IDX-459: the built-in Cursor account unless asked. status/--version only: never a login.
    const id = p.profileId ?? ACCOUNTS.defaultIds.cursor;
    const profileEnv = id ? await s.profiles.resolveEnv(id).catch(() => ({})) : {};
    if (!s.cursorCli) return { found: false, tried: [], error: CURSOR_CLI.notFoundMessage };
    return noted('cursor', p.ignoreSetting, s.cursorCli.check({ ignoreSetting: p.ignoreSetting, profileEnv }));
  });
  server.handle('dsh.check', async (p) => {
    // IDX-971: `--version` only; a DeepSeek key is looked for (env / credentials file exists), never read.
    if (!s.dshCli) return { found: false, tried: [], keyFound: false, enabled: false, error: DSH_CLI.notFoundMessage };
    return noted('dsh', p.ignoreSetting, s.dshCli.check({ ignoreSetting: p.ignoreSetting }));
  });
  server.handle('claude.defaults', () => s.sessions.claudeDefaults());
  server.handle('shellEnv.status', async () => {
    if (s.shellEnv && s.shellEnv.status() === null) await loginEnvReady(); // IDX-96: the startup import may still run
    return s.shellEnv?.status() ?? null;
  });
  server.handle('shellEnv.refresh', async () => {
    if (!s.shellEnv) throw new RpcError(RpcErrorCode.NotFound, 'This host does not manage its shell environment');
    const status = await s.shellEnv.refresh();
    // A new PATH can change which claude / gemini is found: the next lookup starts fresh.
    s.claudeCli.invalidate();
    s.geminiCli.invalidate();
    s.grokCli.invalidate();
    void s.agentPresence?.refresh().catch(() => undefined); // ticket 1384: a new PATH can add or remove an agent
    return status;
  });
  server.handle('ui.openChatResult', (p) => { s.openChatAsk?.answer(p.requestId, p.outcome); return ok; });
  server.handle('browser.driveResult', (p) => { s.browserDrive?.answer(p); return ok; });
}
