// IDX-538: the ONE table that says which live:* suites a changed file can break.
// Used by scripts/live/select-suites.mjs (pnpm live:affected). First matching row wins, so keep specific rows above general ones.
// A row's `suites` is a list of live suite names (the part after "live:"), 'full' (every suite) or 'none' (no live suite).
// A path that matches no row means FULL: an unknown path must never silently skip live coverage.
// Rules (Rahul, IDX-534): shared core => full; docs/changelog-only => none; any renderer change also runs SMOKE.
// Keep this honest: when you add a live:* script, add it to a row (or to RELEASE_ONLY); a test fails otherwise.

/** Added whenever a runtime renderer file changes. */
export const SMOKE = ['layout'];

/**
 * IDX-543: added to the release GATE selection (pnpm live:affected --release-gate --base <last tag>), whatever changed: the app starts and switches
 * chats/windows, the host starts and stops chat processes, the update card shows What's new, and the layout is sane. The other suites run
 * after the release is published (scripts/release/regression.sh).
 */
// lifecycle first: if the host cannot start and stop a chat, the later suites are noise.
// switch stays in the gate. It used to fail under load; the harness now waits for the row.
export const RELEASE_SMOKE = ['lifecycle', 'whatsnew', 'layout', 'switch'];

/** Smoke leads, in this order. Other selected suites follow. Names the package does not have are dropped. */
export function releaseSmokeFirst(suites, known) {
  const allow = new Set(known);
  const smoke = RELEASE_SMOKE.filter((n) => allow.has(n));
  const rest = suites.filter((n) => allow.has(n) && !MEASUREMENT.includes(n) && !smoke.includes(n));
  return [...smoke, ...rest];
}

/**
 * IDX-543: left out of the release GATE and run right after publish instead: the slowest single suite. `display` is the biggest item in a full run
 * (24 min alone, about 6.5 min sharded as display4, IDX-536). Measured on the last 9 releases: a release-sized diff selects 39 to 54 of the 58 suites
 * even with shared core counted as smoke, so path selection alone barely shrinks the gate. Extend this list from measured per-suite times
 * (the run summary prints them) rather than by guess.
 */
// IDX-1154: colour, calm and consistency judge how the app looks (contrast, quiet surfaces, matching controls), not whether it works.
// They run after publish with the rest of the full set; a red one opens a ticket and no longer holds a release. `layout` stays in the gate:
// clipped or overlapping controls are breakage a user notices.
export const RELEASE_POST_PUBLISH = ['display', 'colour', 'calm', 'consistency'];

/** live:* scripts that are not suites (they run the selection, run another suite faster, or sweep source). display4 is display in 4 shards. `stale` is the static selector sweep (IDX-1195): the selector must never launch it as a suite. */
export const META = ['affected', 'display4', 'batch', 'stale'];

/** IDX-536: suites that --run starts through a faster runner with the same checks: display = display4 (4 shards inside one lock, about 6.5 min instead of 24). */
export const RUN_AS = { display: 'display4' };

/** Measurements: never part of the full set either (docs/DEVELOPING.md: skip them). */
export const MEASUREMENT = ['termmem', 'termperf', 'firstopen', 'explore', 'heavytiming', 'firstopensteps'];

/** Run only in the full set (release agent): audits and dogfood captures, no row selects them. */
export const RELEASE_ONLY = [...MEASUREMENT, 'chatdogfood', 'chatstream', 'chatworking', 'nightlylabel'];

/** Suite names the map lists (a row, smoke, or release-only). META scripts are not suites. */
export function registeredSuiteNames() {
  const names = new Set([...RELEASE_ONLY, ...SMOKE, ...RELEASE_SMOKE, ...RELEASE_POST_PUBLISH]);
  for (const row of ROWS) if (Array.isArray(row.suites)) for (const s of row.suites) names.add(s);
  return names;
}

const VISUAL = ['layout', 'menus', 'colour', 'consistency', 'loaders', 'motion', 'climark'];
/** display is 23 min of the 61: only for what changes sizes, readability or contrast. */
const VISUAL_D = [...VISUAL, 'display'];
const CHAT_VIEW = ['transcript', 'transcriptscroll', 'chatscroll', 'loaders', 'folds', 'status', 'details', 'links', 'chatlinks', 'newchat', 'menus', 'consistency', 'runshell', 'turn', 'latency'];
const COMPOSER = ['draft', 'chatkeys', 'shell', 'sendnow', 'attach', 'sentfiles', 'newchat', 'newchatpicks', 'switchcarry', 'menus', 'latency', 'modelmenu'];
const SESSIONS = ['bgjobs', 'bgsurvive', 'lifecycle', 'sendnow', 'stopchat', 'stopped', 'startover', 'titles', 'status', 'transcript', 'draft', 'gaps', 'rewind', 'snapshots', 'undoturn', 'restart', 'switchcarry', 'newchatpicks'];
const TERMINAL = ['terminals', 'scatter', 'termrecovery', 'termstart', 'termattn', 'termcopy', 'termfind', 'newbyfocus', 'startfail', 'runshell'];
const PERMS = ['trust', 'approvals', 'permissions', 'approvalcard'];

/** @type {{ id: string, globs: string[], suites: string[] | 'full' | 'none', note?: string }[]} */
export const ROWS = [
  // ---- no live effect ----
  { id: 'tests-and-docs', suites: 'none', note: 'unit tests, docs, changelog prose, licence, CI workflows, bench and release scripts',
    globs: ['**/*.test.ts', '**/*.test.tsx', '**/test/**', '**/*.md', 'docs/**', 'LICENSE', '.github/**', 'scripts/bench/**', 'scripts/report-kit/**', 'scripts/release/**', 'scripts/release-notes.ts',
      'scripts/release-gate-status.sh', 'scripts/check-harness-versions.mjs', 'scripts/post-install-check.sh', 'scripts/unregister-built-apps.sh',
      'scripts/live/select-suites.mjs', 'scripts/live/suite-map.mjs', 'scripts/live/coverage-map.json', 'scripts/live/coverage-files.mjs', 'scripts/live/smoke-suites.json',
      'scripts/live/record-coverage.mjs', 'scripts/live/load-guard.mjs', 'scripts/live/nightly.sh', 'scripts/live/nightly-report.mjs',
      'scripts/live/suite-runner.mjs', 'scripts/live/batch-affected.mjs', 'scripts/live/batch-affected.test.mjs', 'scripts/live/suite-runner.test.mjs',
      '.gitignore', '.nvmrc', '.editorconfig'] },
  { id: 'changelog', suites: ['whatsnew'], globs: ['packages/protocol/src/changelog.ts', 'packages/protocol/changelog.d/**'], note: 'changelog text and per-PR fragments feed What\'s new' },
  { id: 'guide', suites: ['guide'], note: 'IDX-205 Help > Guide and the handover page', globs: ['packages/protocol/src/config-guide.ts', 'apps/renderer/src/guide/**', 'scripts/live/guide-check.mjs'] },

  // ---- shared core: full ----
  { id: 'live-harness-core', suites: 'full', note: 'the live harness itself', globs: ['scripts/live/lib.mjs', 'scripts/live/stealth.cjs', 'scripts/live/live-lock.sh'] },
  { id: 'root-and-deps', suites: 'full', globs: ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.base.json', '**/package.json', '**/tsconfig*.json', '.npmrc'] },
  { id: 'simpler', suites: ['simpler', 'sidebar', 'calm', 'consistency', 'menus', 'snooze', 'recap'], note: 'IDX-737 Labs > Simpler IDX: Put away, one fold, row line, recap, chat menu, Settings in 9 sections, the way back', globs: ['apps/renderer/src/store/putAway.ts', 'apps/renderer/src/store/simpler.ts', 'apps/renderer/src/settings/SettingsNav.tsx', 'apps/renderer/src/settings/parts.tsx', 'scripts/live/simpler-check.mjs'] },
  { id: 'panel-tabs', suites: ['paneltabs', 'layout', 'menus'], note: 'IDX-530: a shortcut per right-panel tab in View, and one Pop out for the panel', globs: ['apps/renderer/src/panel/RightPanel.tsx', 'apps/renderer/src/panel/panelPopOut.ts', 'apps/desktop/src/main/menu/app-menu.ts', 'apps/renderer/src/app/useGlobalShortcuts.ts', 'scripts/live/panel-tabs-check.mjs'] },
  { id: 'phone-remote', suites: ['phone'], note: 'IDX-624 phone gateway, Settings > Phone and the phone app', globs: ['apps/phone/**', 'apps/host/src/phone/**', 'apps/renderer/src/settings/PhoneSettings.tsx', 'scripts/live/phone-check.mjs'] },
  { id: 'db-recovery', suites: ['dbrecovery', 'hoststart'], note: 'IDX-549 database backup, startup check and Recovery screen; IDX-550 silent-host screen', globs: ['apps/host/src/db/safety.ts', 'apps/host/src/db/recovery-files.ts', 'apps/host/src/db-recovery.ts', 'apps/host/src/startup-failure.ts', 'apps/desktop/src/main/recovery.ts', 'apps/desktop/src/main/startup.ts', 'packages/protocol/src/config-db-safety.ts', 'apps/renderer/src/startfailure/RecoveryScreen.tsx', 'apps/renderer/src/settings/BackupsCard.tsx', 'scripts/live/db-recovery-check.mjs'] },
  { id: 'protocol-working-rules', suites: ['rules', 'grok', 'draft'], note: 'IDX-547 Working rules pack: resolution + shipped default', globs: ['packages/protocol/src/working-rules.ts', 'packages/protocol/src/layered-defaults.ts', 'packages/protocol/src/config-layered-defaults.ts', 'packages/protocol/rules/**'] },
  { id: 'protocol-config', suites: 'full', consumers: true, globs: ['packages/protocol/src/config.ts', 'packages/protocol/src/config-desktop.ts'],
    note: 'constants files: the suites of the files that read the CHANGED constants (compared old vs new); full if that cannot be told' },
  { id: 'hover-reach', suites: ['hover-reach'], note: 'IDX-1339 hover buttons stay reachable (row added under IDX-1334: dev had no row, the drift test failed)',
    globs: ['scripts/live/hover-reach-check.mjs'] },
  { id: 'clip', suites: ['clip'], note: 'IDX-1345 no text or control clipped, cut off, squeezed or pushed out of its box (long names, four widths, panel open and closed)',
    globs: ['scripts/live/clip-check.mjs'] },
  { id: 'speed', suites: ['speed'], note: 'IDX-1349 speed sweep on a heavy profile: click to paint, typing, streaming and scroll frames, cold start, memory, with budgets',
    globs: ['scripts/live/speed-sweep-check.mjs', 'scripts/live/speed-sweep-seed.mjs', 'scripts/live/speed-sweep-page.mjs'] },
  { id: 'states', suites: ['states'], note: 'IDX-1350 empty, loading and error states: no raw error text, no wordless pane or bare spinner, no error without a next step, no filler line, no alarm colour on "nothing yet", one empty-state voice, no jump when a list loads',
    globs: ['scripts/live/state-check.mjs'] },
  { id: 'focus', suites: ['focus'], note: 'IDX-1353 keyboard and focus: focus back on the opener when a layer closes (never the body), Esc one layer per press, focus lands in the message box, Tab order, a visible ring and a name on every stop, menu and list keys, shortcut hints, no shared shortcut',
    globs: ['scripts/live/focus-check.mjs'] },
  { id: 'consistency-sweep', suites: ['consistency'], note: 'IDX-1355 visual consistency: a menu mixing rows with and without icons, a kit control off its size or radius token, one role at two type sizes, text off the type scale, a literal colour in a component file (plus the reported kinds: icon gaps, pane headers, spacing, borders, states, contrast, motion)',
    globs: ['scripts/live/consistency-sweep-check.mjs'] },
  { id: 'agent-token-scope', suites: ['token-scope'], note: 'IDX-1334 agents hold only a scoped chat token; the full host token never on disk',
    globs: ['packages/protocol/src/rpc/server.ts', 'packages/mcp/src/**', 'apps/host/src/lockfile.ts', 'apps/desktop/src/main/host/host-token.ts', 'scripts/live/agent-token-scope-check.mjs'] },
  { id: 'coordinator', suites: ['coordinator', 'orchestration', 'layout'], note: 'IDX-1587 the CEO / Team Lead / Worker chain: the work list and master services, the tool server tools they call, their screens (Work column, digest, chips, Home block)',
    globs: ['apps/host/src/work/**', 'apps/host/src/master/**', 'apps/host/src/cli-bridge/**', 'apps/renderer/src/master/**', 'packages/protocol/src/config-master.ts', 'packages/protocol/src/control-tools.ts', 'packages/protocol/src/schemas/master.ts', 'packages/protocol/src/schemas/work.ts', 'scripts/live/coordinator-check.mjs', 'scripts/live/fake-claude-coordinator.mjs'] },
  { id: 'orchestration', suites: ['orchestration', 'subagents', 'coordinator', 'layout'], note: 'IDX-729 child chats under a main chat: queue, quota gate, board, summary card',
    globs: ['apps/renderer/src/orchestration/**', 'apps/renderer/src/chat/ChildResultRow.tsx', 'apps/host/src/orchestration/**', 'packages/protocol/src/config-orchestration.ts', 'packages/protocol/src/schemas/orchestration.ts', 'scripts/live/orchestration-check.mjs'] },
  { id: 'subagents', suites: ['subagents', 'details', 'bgjobs'], note: 'IDX-704 sub-agent tree under a chat and the Sub-agents board in Details',
    globs: ['apps/renderer/src/subagents/**', 'scripts/live/subagents-check.mjs', 'scripts/live/fake-claude-subagents.mjs'] },
  { id: 'background-jobs', suites: ['bgjobs', 'bgsurvive', 'gaps', 'status'], note: 'IDX-398/399/403/566 detached jobs, job output tail, the Background work card',
    globs: ['packages/protocol/src/jobs.ts', 'apps/host/src/sessions/background-jobs.ts', 'apps/host/src/sessions/job-ledger.ts', 'scripts/live/bgsurvive.mjs', 'apps/renderer/src/chat/BackgroundWork.tsx', 'apps/renderer/src/chat/jobs.ts', 'scripts/live/bgjobs-check.mjs', 'scripts/live/fake-claude-bgjobs.mjs'] },
  { id: 'engine-stays', suites: ['enginestays', 'restart'], note: 'IDX-1838 the engine and its chats keep running while the app relaunches',
    globs: ['apps/desktop/src/main/engine/**', 'apps/host/src/lifecycle/**', 'packages/protocol/src/config-engine.ts', 'packages/protocol/src/wire-fit.ts', 'scripts/live/engine-stays.mjs'] },
  { id: 'scheduled-work', suites: ['lifecycle', 'status'], note: 'IDX-235 scheduled jobs (CronCreate, ScheduleWakeup): the idle-stop guard and the Scheduled work list', globs: ['packages/protocol/src/scheduled.ts', 'apps/renderer/src/chat/ScheduledWork.tsx'] },
  { id: 'approval-card', suites: ['approvalcard', 'approvals', 'stopped'], note: 'IDX-660 tool approval card: steps, tags, Always allow scope', globs: ['packages/protocol/src/command-steps.ts', 'packages/protocol/src/config-approval-card.ts', 'apps/renderer/src/chat/PermissionCard.tsx', 'apps/renderer/src/chat/CommandSteps.tsx'] },
  { id: 'project-cards', suites: ['projectcards', 'consistency'], note: 'IDX-706 the what-is-this project cards: words, thresholds, card schema and the harness', globs: ['packages/protocol/src/config-project-cards.ts', 'packages/protocol/src/schemas/project-card.ts', 'scripts/live/project-cards-check.mjs'] },
  { id: 'one-brain', suites: ['onebrain'], note: 'IDX-736 Shared instructions: the pointer files for Gemini CLI and Cursor, status per CLI, Apply/Undo, the page', globs: ['apps/host/src/instructions/**', 'apps/renderer/src/settings/SharedInstructions.tsx', 'packages/protocol/src/config-shared-instructions.ts', 'packages/protocol/src/shared-instructions.ts', 'packages/protocol/src/schemas/shared-instructions.ts', 'scripts/live/onebrain-check.mjs', 'scripts/live/fake-instructions-cli.mjs'] },
  { id: 'sync-check', suites: ['synccheck'], note: 'IDX-520 Sync check: the drift rules, the git log reader, the Jira status read, the Diagnostics card and the harness', globs: ['apps/host/src/sync/**', 'apps/renderer/src/settings/SyncCheckCard.tsx', 'packages/protocol/src/config-sync-check.ts', 'packages/protocol/src/sync-check.ts', 'packages/protocol/src/schemas/sync-check.ts', 'scripts/live/sync-check-check.mjs'] },
  { id: 'bg-agents', suites: ['bgagents', 'closemany'], note: 'IDX-236 Background agents: the CLI list parser, the host service, the project view and the fake CLI', globs: ['apps/host/src/bgagents/**', 'apps/renderer/src/bgagents/**', 'packages/protocol/src/bg-agents.ts', 'packages/protocol/src/config-bg-agents.ts', 'packages/protocol/src/schemas/bg-agents.ts', 'scripts/live/bgagents-check.mjs', 'scripts/live/fake-claude-bgagents.mjs'] },
  { id: 'host-found', suites: ['foundfolders', 'openprojects'], note: 'IDX-725 Found folders: the folder walk, the CLI history readers, the service and its RPC', globs: ['apps/host/src/found/**', 'packages/protocol/src/config-found-folders.ts', 'packages/protocol/src/schemas/found-folder.ts'] },
  { id: 'host-compare', suites: ['compare', 'switch'], note: 'IDX-597 Try it N ways: worktrees per run, the compare service, its RPC and dialog', globs: ['apps/host/src/compare/**', 'packages/protocol/src/config-try-n-ways.ts', 'packages/protocol/src/schemas/compare.ts', 'apps/renderer/src/compare/**', 'scripts/live/compare-check.mjs'] },
  { id: 'host-jira', suites: ['jira', 'layout'], note: 'IDX-726 / IDX-627 Jira and PR beside the chat: the host service, the Settings card, the New chat ticket offer and the header chips', globs: ['apps/host/src/links/**', 'packages/protocol/src/config-jira.ts', 'packages/protocol/src/jira-links.ts', 'packages/protocol/src/schemas/jira-links.ts', 'apps/renderer/src/settings/JiraCard.tsx', 'apps/renderer/src/newchat/TicketStart.tsx', 'apps/renderer/src/chat/LinkChips.tsx', 'scripts/live/jira-check.mjs'] },
  { id: 'context-changes', suites: ['context-changes', 'layout'], note: 'ticket 757 context snapshots and Since last turn',
    globs: ['packages/protocol/src/context-changes.ts', 'packages/protocol/src/schemas/context-changes.ts', 'apps/host/src/context/context-changes.ts', 'apps/renderer/src/chat/ContextChangesSection.tsx', 'scripts/live/context-changes-check.mjs'] },
  { id: 'context-review', suites: ['context-review', 'layout'], note: 'ticket 757 review a compaction or a hand-off before Send',
    globs: ['packages/protocol/src/context-review.ts', 'packages/protocol/src/schemas/context-review.ts', 'apps/host/src/context/context-review.ts', 'apps/renderer/src/chat/ContextReviewCard.tsx', 'scripts/live/context-review-check.mjs'] },
  { id: 'worktrees', suites: ['worktrees', 'layout', 'tiles'], note: 'IDX-625 a copy per chat: branch badge, setup command, safe delete', globs: ['packages/protocol/src/config-worktree.ts', 'apps/host/src/worktree/**', 'apps/renderer/src/chat/branchBadge.tsx', 'apps/renderer/src/chat/WorktreeDialogs.tsx', 'scripts/live/worktrees-check.mjs'] },
  { id: 'protocol', suites: 'full', note: 'wire types, RPC and config are read by every suite', globs: ['packages/protocol/**'] },
  { id: 'connections', suites: ['connections', 'layout'], note: 'ticket 203 Settings > Connections overview: accounts, project tool servers, phone, CLI versions', globs: ['apps/host/src/connections/**', 'apps/renderer/src/settings/Connections.tsx', 'apps/renderer/src/settings/ConnectionsOverview.tsx', 'scripts/live/connections.mjs'] },
  { id: 'host-core', suites: 'full', globs: ['apps/host/src/*.ts', 'apps/host/src/db/**', 'apps/host/src/util/**', 'apps/host/src/settings/**'] },
  { id: 'desktop-core', suites: 'full', note: 'desktop main entry, ipc, preload, shared, build config; only the leaf folders below are narrower', globs: ['apps/desktop/electron*', 'apps/desktop/build/**', 'apps/desktop/scripts/**', 'apps/desktop/src/preload/**', 'apps/desktop/src/shared/**'] },
  { id: 'renderer-core', suites: 'full', globs: ['apps/renderer/index.html', 'apps/renderer/vite.config.ts', 'apps/renderer/src/main.tsx', 'apps/renderer/src/host/**'] },
  { id: 'r-store', suites: ['history', 'switch', 'switchcarry', 'newchat', 'newchatpicks', 'draft', 'latency', 'sidebar', 'openprojects', 'archive', 'titles', 'transcript', 'status', 'sendnow', 'stopchat', 'stopped', 'termstart', 'windows', 'newbyfocus', 'consistency', 'menus', 'accounts', 'grok', 'cursor', 'kimi', 'opencode', 'dsh', 'details', 'fileopen', 'closemany'],
    note: 'renderer state and actions: the chat, project and CLI flows', globs: ['apps/renderer/src/store/**'] },
  { id: 'r-lib', suites: ['transcript', 'links', 'fileopen', 'sidebar', 'shortcuts', 'consistency', 'menus', 'folderdrop', 'attach'], note: 'renderer helpers: formatting, urls, drop, editor', globs: ['apps/renderer/src/lib/**'] },

  // ---- desktop main, leaf folders ----
  { id: 'desktop-menu', suites: ['menus', 'shortcuts', 'dock', 'windows', 'selectall'], globs: ['apps/desktop/src/main/menu/**'] },
  { id: 'desktop-attention', suites: ['dock', 'termattn', 'status', 'attnsurfaces', 'bgjobs'], globs: ['apps/desktop/src/main/attention/**'] },
  { id: 'cost-bar', suites: ['costbar', 'layout'], note: 'IDX-626 cost bar: per-chat and per-day ledger cost, estimate label, no guessed dollar', globs: ['apps/renderer/src/chat/CostBar*', 'scripts/live/costbar-check.mjs'] },
  { id: 'usage-page', suites: ['usagepage', 'costbar', 'layout'], note: 'IDX-747 P4 Usage page: account cards, pace, credit, what used it, the Labs switch', globs: ['apps/renderer/src/settings/UsagePage*', 'apps/renderer/src/usage/usagePageModel*', 'apps/host/src/usage/usage-ledger.ts', 'scripts/live/usage-page-check.mjs'] },
  { id: 'usage-readers', suites: ['usagereaders', 'usagepage', 'layout', 'accounts', 'acctui'], note: 'IDX-770: plan windows or a plain reason for every CLI', globs: ['apps/host/src/usage-readers/**', 'apps/host/src/usage/usage-monitor.ts', 'apps/host/src/usage/sdk-usage.ts', 'scripts/live/usagereaders.mjs', 'apps/renderer/src/accounts/parts.tsx', 'apps/renderer/src/accounts/capabilities.tsx', 'apps/renderer/src/accounts/meta.ts'] },
  { id: 'time-ledger', suites: ['time', 'layout'], note: 'IDX-732 time ledger: spans, presence from main, the Where did my time go view', globs: ['apps/host/src/time/**', 'apps/desktop/src/main/power/presence*', 'apps/renderer/src/settings/TimeView*', 'apps/renderer/src/settings/HowIUse*', 'apps/renderer/src/usage/featureEvents*', 'apps/renderer/src/usage/UsageTimelineRecorder*', 'apps/host/src/usage/usage-timeline*', 'packages/protocol/src/usage-timeline.ts', 'packages/protocol/src/config-usage-timeline.ts', 'packages/protocol/src/time-ledger.ts', 'packages/protocol/src/config-time-ledger.ts', 'scripts/live/time-check.mjs'] },
  { id: 'keep-awake', suites: ['keepawake'], note: 'IDX-699 keep the Mac awake while work runs: host count, main blocker, top-bar note', globs: ['apps/desktop/src/main/power/keep-awake*', 'apps/host/src/power/**', 'apps/renderer/src/shell/KeepAwakeNote*', 'scripts/live/keep-awake-check.mjs'] },
  { id: 'desktop-windows', suites: ['switch', 'dock', 'openprojects', 'restart', 'windows', 'newbyfocus'], globs: ['apps/desktop/src/main/windows/**'] },
  { id: 'desktop-browser', suites: ['devservers', 'annotate', 'browsererrors', 'browseroverlay', 'browsertabs', 'reports', 'links', 'fileopen', 'newbyfocus', 'openmode', 'pagescope'], globs: ['apps/desktop/src/main/browser/**'] },
  { id: 'desktop-permissions', suites: ['permissions'], globs: ['apps/desktop/src/main/permissions/**'] },
  { id: 'desktop-updater', suites: ['whatsnew', 'labsrollback'], globs: ['apps/desktop/src/main/updater/**'] },
  { id: 'labs-rollback', suites: ['labsrollback'], note: 'IDX-708 Settings ▸ Labs (two windows) and Install previous version up to its confirm, fake feed', globs: ['apps/host/src/labs/**', 'apps/renderer/src/store/labs*', 'apps/renderer/src/settings/LabsSettings*', 'apps/renderer/src/settings/PreviousVersion*', 'scripts/live/labs-rollback-check.mjs'] },
  { id: 'desktop-attachments', suites: ['attach', 'sentfiles', 'folderdrop', 'chatlinks'], globs: ['apps/desktop/src/main/shell/**'] },
  { id: 'desktop-files', suites: ['fileopen', 'hugefiles'], globs: ['apps/desktop/src/main/files/**'] },
  { id: 'desktop-main-rest', suites: 'full', note: 'startup, ipc, host supervision, secrets, obs, power, uninstall: shared', globs: ['apps/desktop/**'] },

  // ---- host areas ----
  { id: 'host-rules', suites: ['rules', 'grok', 'draft'], note: 'IDX-547 Working rules service', globs: ['apps/host/src/rules/**'] },
  { id: 'gemini-acp-depth', suites: ['geminiterm'], note: 'IDX-238 Gemini terminal/* through IDX (Labs), background shells, usage_update, updates after a turn', globs: ['scripts/live/geminiterm-check.mjs', 'scripts/live/fake-gemini-acp.mjs', 'packages/adapter-gemini/src/acp-driver.ts', 'packages/adapter-gemini/src/acp-terminals.ts'] },
  { id: 'limit-card', suites: ['limitcard', 'limits', 'claudeaccts'], note: 'IDX-728 limit card: quota notice, hand-off, Labs switch', globs: ['scripts/live/limitcard-check.mjs', 'scripts/live/fake-gemini-acp.mjs', 'scripts/live/fake-cursor-acp.mjs'] },
  { id: 'host-accounts', suites: ['accounts', 'acctui', 'acctkinds', 'switchcarry', 'claudeaccts'], globs: ['apps/host/src/accounts/**', 'apps/host/src/profiles/**'] },
  { id: 'host-perms', suites: PERMS, globs: ['apps/host/src/approvals/**', 'apps/host/src/trust/**'] },
  { id: 'host-attention', suites: ['termattn', 'dock', 'status', 'attnsurfaces', 'bgjobs'], globs: ['apps/host/src/attention/**'] },
  { id: 'host-claude', suites: ['gaps', 'limits', 'accounts', 'draft', 'startover'], globs: ['apps/host/src/claude/**'] },
  { id: 'host-composer', suites: ['draft', 'newchat', 'chatkeys'], globs: ['apps/host/src/composer/**'] },
  { id: 'host-cursor', suites: ['cursor', 'switchcarry', 'termstart'], globs: ['apps/host/src/cursor/**'] },
  { id: 'host-opencode', suites: ['opencode', 'switchcarry'], globs: ['apps/host/src/opencode/**'] },
  { id: 'host-gemini', suites: ['switchcarry', 'draft', 'lifecycle'], globs: ['apps/host/src/gemini/**'] },
  { id: 'host-grok', suites: ['grok', 'switchcarry', 'termstart'], globs: ['apps/host/src/grok/**'] },
  { id: 'host-env', suites: ['shell', 'termstart', 'lifecycle'], globs: ['apps/host/src/env/**'] },
  { id: 'host-files', suites: ['hugefiles', 'fileopen', 'details', 'folderdrop'], globs: ['apps/host/src/files/**'] },
  { id: 'host-metrics', suites: ['lifecycle', 'limits'], globs: ['apps/host/src/metrics/**'] },
  { id: 'host-proc', suites: ['lifecycle', 'stopchat', 'terminals'], globs: ['apps/host/src/proc/**'] },
  { id: 'host-projects', suites: ['openprojects', 'sidebar', 'archive', 'titles', 'switch', 'newchat', 'projectcards'], globs: ['apps/host/src/projects/**'] },
  { id: 'host-secrets', suites: ['accounts', 'trust'], globs: ['apps/host/src/secrets/**'] },
  { id: 'labels', suites: ['labels', 'sidebar', 'titles', 'layout'], note: 'IDX-702 rule-based chat labels: the host labeler, header chips, the row did line, the ⌘K filters', globs: ['apps/host/src/sessions/chat-label*.ts', 'apps/renderer/src/chat/LabelChips.tsx'] },
  { id: 'host-snapshots', suites: ['snapshots', 'undoturn', 'rewind'], note: 'IDX-625 turn snapshots: shadow store, turn edges, restore; IDX-684 undo this turn, why did this line change', globs: ['apps/host/src/snapshots/**', 'scripts/live/snapshots-check.mjs', 'scripts/live/undoturn.mjs'] },
  { id: 'host-sessions', suites: SESSIONS, globs: ['apps/host/src/sessions/**'] },
  { id: 'host-terminal', suites: TERMINAL, globs: ['apps/host/src/terminal/**'] },
  { id: 'host-windows', suites: ['switch', 'dock', 'openprojects', 'restart'], globs: ['apps/host/src/views/**', 'apps/host/src/windows/**'] },
  { id: 'host-yantra', suites: ['consistency', 'openprojects'], globs: ['apps/host/src/yantra-import/**'] },

  // ---- adapters ----
  { id: 'adapter-claude', suites: ['startfault', 'transcript', 'sendnow', 'gaps', 'stopchat', 'stopped', 'startover', 'rewind', 'status', 'draft', 'titles', 'lifecycle', ...PERMS], globs: ['packages/adapter-claude/**'] },
  { id: 'adapter-gemini', suites: ['startfault', 'switchcarry', 'draft', 'lifecycle', 'approvalcard'], globs: ['packages/adapter-gemini/**'] },
  { id: 'adapter-kimi', suites: ['kimi'], globs: ['packages/adapter-kimi/**', 'apps/host/src/kimi/**', 'scripts/live/fake-kimi.mjs', 'scripts/live/kimi-check.mjs'] },
  { id: 'adapter-dsh', suites: ['dsh', 'startfault', 'switchcarry'], globs: ['packages/adapter-dsh/**', 'apps/host/src/dsh/**', 'scripts/live/fake-dsh.mjs', 'scripts/live/dsh-check.mjs'] },
  { id: 'adapter-cursor', suites: ['startfault', 'cursor', 'switchcarry', 'termstart', 'approvalcard'], globs: ['packages/adapter-cursor/**'] },
  { id: 'adapter-opencode', suites: ['startfault', 'opencode', 'approvalcard'], globs: ['packages/adapter-opencode/**', 'scripts/live/fake-opencode.mjs', 'scripts/live/opencode-check.mjs'] },
  { id: 'adapter-grok', suites: ['startfault', 'grok', 'switchcarry', 'termstart', 'approvalcard'], globs: ['packages/adapter-grok/**'] },
  { id: 'acp', suites: ['startfault', 'grok', 'cursor', 'kimi', 'opencode'], globs: ['packages/acp/**'] },
  { id: 'tokens', suites: VISUAL_D, globs: ['packages/tokens/**'] },
  { id: 'salvage-pty', suites: TERMINAL, globs: ['packages/salvage/**'] },

  // ---- renderer areas ----
  { id: 'r-chat-history', suites: ['history', 'switch', 'shortcuts'], note: 'IDX-697 Back / Forward between chats: keys, header buttons, swipe', globs: ['apps/renderer/src/chat/HistoryButtons.tsx', 'apps/renderer/src/chat/useHistoryNav.ts', 'apps/renderer/src/lib/swipeTracker.ts', 'scripts/live/history-check.mjs'] },
  { id: 'r-chat', suites: CHAT_VIEW, globs: ['apps/renderer/src/chat/**', 'apps/renderer/src/claude/**'] },
  { id: 'r-composer', suites: COMPOSER, globs: ['apps/renderer/src/composer/**'] },
  { id: 'r-app', suites: [...CHAT_VIEW, 'draft', 'sendnow', 'stopchat', 'stopped', 'switch', 'openprojects'], globs: ['apps/renderer/src/app/**'] },
  { id: 'r-accounts', suites: ['accounts', 'acctui', 'acctkinds', 'limitcard', 'claudeaccts'], globs: ['apps/renderer/src/accounts/**'] },
  { id: 'r-agents', suites: ['agy', 'termstart'], globs: ['apps/renderer/src/antigravity/**'] },
  { id: 'r-cursor', suites: ['cursor', 'termstart'], globs: ['apps/renderer/src/cursor/**'] },
  { id: 'r-gemini', suites: ['switchcarry', 'draft'], globs: ['apps/renderer/src/gemini/**'] },
  { id: 'r-grok', suites: ['grok', 'termstart'], globs: ['apps/renderer/src/grok/**'] },
  { id: 'r-archive', suites: ['archive'], globs: ['apps/renderer/src/archive/**'] },
  { id: 'r-browser', suites: ['rightpanel', 'devservers', 'annotate', 'browsererrors', 'browseroverlay', 'browsertabs', 'closemany', 'reports', 'links', 'fileopen', 'newbyfocus', 'openmode'], globs: ['apps/renderer/src/browse/**', 'apps/renderer/src/panel/**', 'apps/renderer/src/openNow/**'] },
  { id: 'context-intel', suites: ['context-intel', 'details'], note: 'IDX-757 slice 3 Details ▸ Layers: memory links, loaded files, git subjects, hand-off packs', globs: ['apps/renderer/src/details/LayersView.tsx', 'apps/host/src/sync/context-intel-service.ts', 'packages/protocol/src/context-intel.ts', 'scripts/live/context-intel-check.mjs'] },
  { id: 'r-details', suites: ['details', 'fileopen', 'sentfiles', 'rightpanel'], globs: ['apps/renderer/src/details/**'] },
  { id: 'r-display', suites: ['display', 'layout'], globs: ['apps/renderer/src/display/**'] },
  { id: 'r-files', suites: ['fileopen', 'chatlinks', 'hugefiles', 'details', 'folderdrop', 'rightpanel'], globs: ['apps/renderer/src/files/**'] },
  { id: 'home', suites: ['home', 'layout', 'consistency'], note: 'IDX-727 Home (the landing page): its lists, the held order, where a window lands', globs: ['apps/renderer/src/home/HomePage.tsx', 'apps/renderer/src/home/homeSections.ts', 'apps/renderer/src/home/recapLine.ts', 'packages/protocol/src/config-home.ts', 'scripts/live/home-check.mjs'] },
  { id: 'tiles', suites: ['tiles', 'layout', 'openprojects'], note: 'IDX-519 several projects in one window: tiled layout, density, focus, reorder, per-window restore', globs: ['apps/renderer/src/shell/TilesView.tsx', 'apps/renderer/src/store/tiles.ts', 'packages/protocol/src/tiles.ts', 'packages/protocol/src/config-tiles.ts', 'scripts/live/tiles-check.mjs'] },
  { id: 'r-home', suites: ['openprojects', 'consistency', 'folderdrop', 'openmode', 'whatsnew', 'projectcards', 'foundfolders'], globs: ['apps/renderer/src/home/**', 'apps/renderer/src/projects/**'] },
  { id: 'r-keys', suites: ['shortcuts', 'chatkeys'], globs: ['apps/renderer/src/keys/**'] },
  { id: 'r-links', suites: ['links', 'browsererrors'], globs: ['apps/renderer/src/links/**'] },
  { id: 'r-newchat', suites: ['newchat', 'newbyfocus', 'consistency'], globs: ['apps/renderer/src/newchat/**'] },
  { id: 'r-obs', suites: ['menus'], globs: ['apps/renderer/src/obs/**'] },
  { id: 'r-palette', suites: ['menus', 'shortcuts', 'openprojects', 'search', 'outside'], globs: ['apps/renderer/src/palette/**'] },
  { id: 'host-outside', suites: ['outside'], note: 'IDX-716 chats started elsewhere: CLI store readers, dialog, sidebar row, ⌘K outside hits', globs: ['apps/host/src/outside/**', 'apps/renderer/src/shell/StartedElsewhere.tsx', 'apps/renderer/src/sidebar/StartedElsewhereRow.tsx', 'scripts/live/outside-check.mjs', 'scripts/live/outside-fixture.mjs'] },
  { id: 'host-search', suites: ['search', 'outside'], note: 'IDX-700 chat-text search index (FTS5 in idx.db), ⌘K message hits, Settings > Data switch', globs: ['apps/host/src/search/**', 'apps/renderer/src/settings/SearchIndexCard.tsx', 'apps/renderer/src/ui/Listbox.tsx', 'scripts/live/search-check.mjs'] },
  { id: 'r-rewind', suites: ['rewind', 'snapshots', 'undoturn'], globs: ['apps/renderer/src/rewind/**', 'apps/renderer/src/panel/LineWhy.tsx'] },
  { id: 'r-settings-appearance', suites: [...VISUAL_D, 'whatsnew'], globs: ['apps/renderer/src/settings/Appearance*'] },
  { id: 'r-settings', suites: ['accounts', 'acctui', 'acctkinds', 'permissions', 'trust', 'approvals', 'limits', 'archive', 'whatsnew', 'shortcuts', 'menus', 'colour', 'runshell'], globs: ['apps/renderer/src/settings/**'] },
  { id: 'r-shell', suites: ['switch', 'sidebar', 'openprojects', 'tabwarm', 'menus', 'windows', 'newbyfocus', 'folderdrop', 'dock', 'termattn', 'consistency', 'attnsurfaces', 'rollup'], globs: ['apps/renderer/src/shell/**'] },
  { id: 'fork', suites: ['fork', 'consistency'], note: 'IDX-460 A3 Fork to another CLI (hand-off pack, links)', globs: ['apps/host/src/context/fork-pack.ts', 'apps/renderer/src/chat/ForkToCli.tsx', 'scripts/live/fork-check.mjs'] },
  { id: 'memory', suites: ['memory', 'details'], note: 'IDX-460 chat memory record (What IDX knows)', globs: ['apps/host/src/context/**', 'apps/renderer/src/details/MemoryView.tsx', 'scripts/live/memory-check.mjs'] },
  { id: 'recap', suites: ['recap', 'sidebar', 'calm', 'consistency'], note: 'IDX-705 recap card, New chat suggestions, Labs auto-park and cost hint', globs: ['apps/host/src/recap/**', 'apps/renderer/src/chat/RecapCard.tsx', 'apps/renderer/src/chat/recap.ts', 'apps/renderer/src/newchat/ChatSuggestions.tsx', 'apps/renderer/src/store/newChatText.ts', 'apps/renderer/src/sidebar/autoPark.ts', 'apps/renderer/src/settings/labExtras.tsx', 'apps/renderer/src/settings/RecapSettings.tsx', 'scripts/live/recap-check.mjs'] },
  { id: 'frecency', suites: ['frecency', 'consistency', 'menus'], note: 'IDX-539 Labs > Frecency: recording, ⌘K and In: row order, Off restores, Forget', globs: ['apps/host/src/frecency/**', 'apps/renderer/src/store/frecency.ts', 'apps/renderer/src/sidebar/FrecencyEngine.tsx', 'apps/renderer/src/palette/palette.ts', 'packages/protocol/src/config-frecency.ts', 'scripts/live/frecency-check.mjs'] },
  { id: 'lessons', suites: ['lessons', 'consistency', 'menus'], note: 'IDX-522 Lessons ledger: Labs switch, host search / add / dispute, Save as lesson, ⌘K Lessons…', globs: ['apps/host/src/lessons/**', 'apps/renderer/src/lessons/**', 'scripts/live/lessons-check.mjs'] },
  { id: 'snooze', suites: ['snooze', 'sidebar', 'consistency', 'menus', 'phone'], note: 'IDX-698 Snooze: the host service, the Snooze menu rows, the picker and the N snoozed fold', globs: ['apps/host/src/snooze/**', 'apps/renderer/src/chat/SnoozePicker.tsx', 'apps/renderer/src/lib/snoozeTime.ts', 'apps/renderer/src/store/useSnooze.ts'] },
  { id: 'r-supervisor', suites: ['observer'], globs: ['apps/host/src/supervisor/**', 'packages/protocol/src/supervisor.ts', 'packages/protocol/src/config-supervisor.ts', 'apps/renderer/src/settings/SupervisorCard.tsx', 'apps/renderer/src/sidebar/SupervisorEngine.tsx'] },
  { id: 'r-sidebar', suites: ['sidebar', 'calm', 'turn', 'observer', 'openprojects', 'archive', 'titles', 'consistency', 'stopchat', 'rollup', 'activitysort', 'snooze', 'projectcards'], globs: ['apps/renderer/src/sidebar/**'] },
  { id: 'r-startfailure', suites: ['startfail', 'startfault', 'termstart', 'newchat'], note: 'IDX-531 failed-start screen and its exits', globs: ['apps/renderer/src/startfailure/**'] },
  { id: 'r-terminal', suites: TERMINAL, globs: ['apps/renderer/src/terminal/**'] },
  // IDX-556: anything that floats over the app decides whether the native browser page is frozen.
  { id: 'r-overlay', suites: ['browseroverlay'], globs: ['apps/renderer/src/ui/overlay.ts', 'apps/renderer/src/ui/DropdownMenu.tsx', 'apps/renderer/src/ui/Dialog.tsx', 'apps/renderer/src/ui/Tooltip.tsx', 'apps/renderer/src/ui/Toast.tsx', 'apps/renderer/src/ui/Portal.tsx'] },
  { id: 'r-visual', suites: [...VISUAL_D, 'focus'], note: 'theme, shared UI primitives (IDX-1353: menus, dialogs and popovers own focus, so live:focus too), global CSS', globs: ['apps/renderer/src/theme/**', 'apps/renderer/src/ui/**', 'apps/renderer/src/styles.css'] },
  { id: 'r-config', suites: VISUAL, note: 'renderer constants', globs: ['apps/renderer/src/config.ts'] },
  { id: 'r-views', suites: ['switch', 'layout', 'menus'], globs: ['apps/renderer/src/views/**'] },
  { id: 'r-yantra', suites: ['consistency', 'menus'], globs: ['apps/renderer/src/yantra-import/**'] },

  // ---- live scripts: resolved by select-suites.mjs from who references the file ----
  { id: 'huge-fixture', suites: ['hugefiles'], globs: ['scripts/huge-fixture.mjs'] },
  { id: 'display-shards', suites: ['display'], note: 'IDX-536: display in 4 shards; --run starts it for the display suite', globs: ['scripts/live/display-shards.mjs'] },
  { id: 'live-scripts', suites: 'full', note: 'resolved per file: the suites whose script (or fake, fixture, helper) references it; full if none do', globs: ['scripts/live/**'] },
];

/** Glob to RegExp: ** crosses folders, * does not. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
      } else re += '[^/]*';
    }
    else re += c.replace(/[.+^$()|[\]\\?]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

const COMPILED = ROWS.map((row) => ({ row, res: row.globs.map(globToRegExp) }));

/** First row whose glob matches `file` (posix path from the repo root), or null (= unknown = full). */
export function rowFor(file) {
  for (const { row, res } of COMPILED) if (res.some((r) => r.test(file))) return row;
  return null;
}
