# IDX-704: orchestrated work (one main chat, delegated children, any CLI). Plan only, no build

Agent-facing. Researched 2026-10-31 06:00–06:42 IST. IDX code read at a worktree (origin/main `1baf4247`, v0.1.55).
Tags: **M** measured here · **D** from docs/source fetched today · **I** inferred · **?** unknown, settled in P0.

## 0. Answer to Rahul

| Question | Answer |
|---|---|
| Can one main chat stay on, delegate everything, monitor, collect? | Yes. Every CLI IDX runs can already do it **inside itself** (§1). IDX should add the part none of them have: **a child on a different CLI**. |
| How many CLIs can do it? | Native, same-CLI children: **5 of 5** that IDX runs (Claude, Gemini, agy, Grok, Cursor) + Codex (not installed, no IDX adapter). Native, child on a **different** CLI: **0 of 6**. Claude's docs say it outright: "In every approach the workers are Claude sessions. To involve a different tool, expose it to Claude as an MCP server." **D** With an IDX MCP tool: **all 5 as main × all 5 as child**. |
| How? | IDX host already owns every session. Give each main chat an `idx` MCP server with `delegate / status / wait / send / stop / collect`. A child is an ordinary IDX chat with a `parent_id`, its own worktree (IDX-625), its own CLI and account. Same pattern as T3 Code's MCP server and Orca's orchestration (§1.2). |
| How many at once? | Hardware: ~6–8 children **running tests** at once, ~40 idle (§3). Real ceiling: plan quota, since each child bills like a full session ("ten agents … quota roughly ten times as fast" **D**). Default **4 per main chat, 8 machine-wide**, rest queued. |
| Living example | This coordinator: one main Claude Code session, background agents in git worktrees under `~/idx-wt/` (68 of them, **M** in IDX-625), each brief carries a ticket key, report comes back as a notification, merge at green. Gaps it shows: Claude-only children; IDX sees them only as task rows; no shared board; no quota gate before fan-out. |

## 1. How each CLI/tool does it (live, 2026-10-31)

### 1.1 The CLIs

| CLI (local version **M**) | Spawns children | Parallel | Child on a different CLI | Isolation | How results return | How parent monitors | Limits / defaults |
|---|---|---|---|---|---|---|---|
| **Claude Code** 2.1.295; SDK 0.3.302 in IDX | Subagents (Agent tool), background by default; also agent view `claude --bg`, agent teams (experimental, flag), dynamic workflows, `/batch` (5–30 worktree subagents) **D** | Yes | No ("workers are Claude sessions"; other tools only as MCP) **D** | `isolation: worktree` per subagent; agent view moves a session into `.claude/worktrees/` before edits **D** | Final report → parent as a completion notification next turn; SDK: `status: "async_launched"`, then report; transcript at `projects/…/subagents/agent-<id>.jsonl` **D** | `/tasks`, agent panel, `claude agents --json`; SDK messages carry `parent_tool_use_id`, `agent_id` = `task_id`; hooks `SubagentStart/Stop`, `TeammateIdle`, `TaskCompleted`, `Notification(agent_needs_input/agent_completed)` **D** | 20 concurrent (`CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`), depth 3, SDK `maxBudgetUsd`; teams: no nesting, no resume, 3–5 teammates advised, ~7× tokens in plan mode; teams not spawned in `-p`/SDK **D** |
| **Codex** (not on PATH **M**) | Subagents, on by default; built-ins `default/worker/explorer`; TOML agents **D** | Yes; waits for all, one consolidated reply **D** | No; but `codex mcp-server` exposes Codex as a tool to others **D** | Not covered on the page **?** | Collected into main thread's final answer **D** | `/subagents` thread switcher; approvals show source thread **D** | `agents.max_concurrent_threads_per_session` (default unstated); non-interactive: new approval fails back to parent **D** |
| **Gemini CLI** 0.65.0 | Subagents on by default: `codebase_investigator`, `cli_help`, `generalist`, `browser_agent`(off); `.gemini/agents/*.md`; remote agents over A2A **D** | Not stated **?** | Only remote A2A agents **D** | none stated; `-w/--worktree` for the session **M** | "reports back to the main agent" **D** | IDX maps ACP tool titles to `subagent_type` (`acp-map.ts`) **M** | no nesting; `max_turns` 30, `timeout_mins` 10. Page: "Gemini CLI was replaced by Antigravity CLI on June 18th, 2026" **D** |
| **agy** (Antigravity CLI) 1.4.7 | Subagents decided by the orchestrator; custom agents (`model: inherit/flash/pro`); `/teamwork` team (Sentinel, Orchestrator, Workers, Critics; paid plans) **D** | Yes, background, "concurrently" **D** | No **D** | per subagent `inherit` / `branch` (git worktree) / `share` **D** | Result message to parent, child idles and can be woken **D** | `/agents` live checklist; Alt+J jumps to a child waiting for approval; IDX reads `subagent_info` (`agy-stream-map.ts`) **M** | depth 10; teamwork assigns file ownership; known `--print` non-TTY no-output issue (antigravity-cli#76, 3rd-party report) **D/?** |
| **Grok Build** 1.0.70 | Subagents; `--agents <JSON>` inline, `--agent`, `--no-subagents` **M** | Yes (demo: 3 of 6 running) **D** | No **D** | "launch subagents in their own worktrees"; `-w/--worktree`, `--worktree-ref` **D/M** | not documented **?** | `grok dashboard` (Agent Dashboard); headless `--output-format streaming-json` **M**; ACP via `grok agent stdio` **D** | max count unstated **?** |
| **Cursor CLI** 2026.10.22 | Subagents in editor, CLI, cloud; reads `.cursor/`, `.claude/`, `.codex/agents/` (Cursor wins) **D** | Yes, several Task calls in one message **D** | No (reads Claude/Codex agent **files**, runs them on Cursor) **D** | worktree on request (own branch) or cloud VM; default shares parent checkout **D** | Final message + agent id; background ones write to `~/.cursor/subagents/` **D** | Parent reads those files; error status lets it retry/resume **D** | depth 2 (a child's child can't spawn); "start with 2–3"; 5 subagents ≈ 5× tokens **D** |

### 1.2 Cockpits and bridges

| Tool | Main→child model | Different CLI per child | Results / monitoring | Notes |
|---|---|---|---|---|
| **Orca** 1.4.242 (installed; skill files are stubs that load the guide from the binary, not run) | Coordinator + workers; `orchestration dispatch --inject`, typed messages `dispatch/worker_done/escalation/decision_gate/heartbeat` **D** | **Yes**: `--agent claude|codex|cursor|antigravity|opencode|muse`, per-worker `--model` **D** | `worker_done --outcome succeeded|failed`, exactly once; `check --wait`; heartbeat 1–60 min (default 5) **D** | Experimental flag; worktree `current` / `new-child` / remote `new-top-level`; no max worker count **D** |
| **T3 Code** (main `be5a887`, per IDX-625) | **MCP server** on each environment: outside agents (Claude, Codex, ChatGPT) read threads and **start/message/stop threads**; host CLI `t3 thread start/send --wait/show` **D** | **Yes**: a thread can be any provider (Codex, Claude, Cursor, Grok, OpenCode, Antigravity, ACP) **D** | `send --wait` returns the reply; exit 1 fail, 2 waiting on user **D** | Access levels Read only (default) → Supervised → Full; a started thread "cannot run with more permissions than the mode you chose" **D** |
| **Conductor** | Human starts parallel workspaces (worktree each) **D** | Claude Code, Codex, Cursor **D** | No agent→agent delegation stated **D** | UI for review and merge |
| **Claude cross-session messaging** | `ListAgents` + `SendMessage` between your own Claude sessions; `notify_when_idle` **D** | No (Claude only) | Plain text, ≤ ~1 M chars, 50-message queue; a message can't approve anything **D** | Useful as Claude-to-Claude transport only |
| **MCP bridges** (`codex mcp-server`, sub-agents-mcp, mcp-server-subagent) | Agent calls another CLI as a tool **D** | Yes | Blocking tool call; default 60 s MCP timeout too short (3rd-party) **D** | Unvetted 3rd-party servers: do not install (supply-chain rule) |

## 2. Options for IDX

| # | Option | What IDX builds | + | − | Verdict |
|---|---|---|---|---|---|
| A | **Native only, shown well** | Child tree + status board from what CLIs already emit (Claude `task_*`, agy `subagent_info`, Gemini ACP titles, Grok/Cursor ?) | Small; zero quota change; works today in every CLI | Never crosses CLIs; children share the parent's account and quota; little control (Cursor/Grok expose almost nothing) | Phase 1 only |
| B | **IDX orchestrator via MCP** | `idx` MCP server injected into a main chat: `delegate(task, cli, workspace, model?, account?)` starts a child **IDX chat** in its own worktree; host streams status back; `collect` returns result pack | Any CLI → any CLI; each child is a real chat Rahul can open, approve, steer; per-child account (spreads quota); one board; IDX-625 + IDX-701 reused | Most host work; prompt quality of the main agent decides delegation quality | Core |
| C | **Hybrid A + B** | A for cheap read-only fan-out inside one CLI; B when a child needs a different CLI, its own worktree/branch, a different account, or must outlive the turn | Uses native subagents where they are cheapest (shared cache, no process); B where it matters | Two kinds of child on screen (label them) | **Recommended** |
| D | Adopt Orca/T3 as the engine | Drive `orca orchestration` or T3's MCP | Proven | Second cockpit owning IDX's sessions; conflicts with "host daemon owns sessions" | No (study only) |

## 3. Capacity on the Mac Studio (measured 06:37 IST, $0, read-only)

| Measure | Value | Tag |
|---|---|---|
| Hardware | Apple M2 Ultra, 24 cores, 192 GiB RAM | M |
| Load average at measure time | **81.7 / 53.2 / 41.5** (1/5/15 min): vitest/tsc runs in `idx-wt/IDX-690/698/699/700` at 70–93 % CPU each | M |
| Memory | `memory_pressure` free 89 %, pageouts 37,956 since boot | M |
| `claude` CLI | 7 procs, **5.1 GB**, avg **731 MB** (oldest 6 d: 1.9 GB); fresh SDK chat 549 MB at 18 % CPU | M |
| `gemini` / `grok` / `agy` / `cursor-agent` | ~97 MB / ~168 MB / ~183 MB / 211 MB + ~200 MB per `worker-server` | M |
| All `node` | 143 procs, 16.4 GB | M |
| Files / ports | `lsof` 91k entries vs `kern.maxfiles` 491,520, per-proc 245,760; 65 TCP listeners; launchd soft `maxfiles` **256** (host must raise its own soft limit before many children) | M |

| Estimate per child | Idle | Working (CLI + tests/build + dev server) |
|---|---|---|
| RAM | 0.2–0.8 GB | 2–4 GB (I: CLI 0.5–1 GB + 4–6 vitest workers at 150–260 MB) |
| CPU | ~0 | 2–4 cores while tests/build run (I, from the 70–93 % per vitest proc above) |
| Ports | 0 | IDX-625 block of 10 from 41000 |

| Ceiling | Children | Why |
|---|---|---|
| RAM | ~40 working, 100+ idle | 192 GB / 3–4 GB |
| CPU | **~6–8 running tests at once** | 24 cores / 3 cores; today's load of 81 came from ~5 test runs |
| File watchers | not a limit | IDX watches a workspace only while its chat is open (IDX-625 §4) |
| **Plan quota** | **the real limit** | Every child bills like a full session (Claude agent view: 10 parallel ≈ 10× quota; Cursor: 5 ≈ 5× tokens) **D**. IDX already has per-account 5 h / 7 d utilisation from `rate_limit_event` (`accounts/account-meta.ts`), per-turn usage ledger (`usage/usage-ledger.ts`, cost NULL when unknown, never 0), limit cards (`renderer/accounts/limit.ts`) **M**. Current utilisation not read today **?** |

## 4. Recommended design (Option C)

### 4.1 Shape

| Piece | Design |
|---|---|
| Main chat | Any IDX chat marked "Main" (toggle in the chat menu). Gets the `idx` MCP server and a short working-rules line: delegate, keep the main thread for planning, monitoring and merging. |
| Child | A normal IDX chat with `parent_id`, `root_id`, `task` text, `cli`, `profile_id`, `workspace_id` (IDX-625 worktree, branch `idx/<KEY>-<slug>`). Opens like any chat. |
| Transport into each CLI | Claude: SDK `mcpServers` (IDX already calls `driver.mcpServers()`, `session-service.ts:577`) **M**. Gemini/agy/Grok/Cursor: each has an `mcp` command; Gemini and Grok also ACP **M**. P0 confirms injection per launch path **?** |
| Native subagents | Kept. Shown as rows under the parent message (Option A); labelled "inside Claude" vs "IDX child". |

### 4.2 `idx` MCP tools

| Tool | Input | Returns | Rules |
|---|---|---|---|
| `delegate` | `task`, `cli`, `workspace: "new-worktree" \| "share" \| "read-only"`, `model?`, `account?`, `ticket?`, `budget?` | `childId`, queued/started | Quota gate (§4.4) first; queue past the concurrency cap; child never gets a higher permission mode than the main chat (T3 rule) |
| `status` | `childIds?` | state, one-line summary, needs-input question, files changed, last activity | Cheap; no model call |
| `wait` | `childIds`, `until: any \| all`, `timeoutS ≤ 300` | finished results or "still running" | Bounded; never blocks past the cap |
| `send` | `childId`, `text` | delivered / queued as next turn | Labelled "from main chat", never counts as Rahul's consent |
| `stop` | `childId`, `reason` | stopped | Keeps worktree and branch |
| `collect` | `childId` | result pack: final text, IDX-701 ledger lines (goal, files ±, commands + exit, open items), branch, diff stat, test result, PR | Verbatim, sourced; no model summary |

### 4.3 Monitoring

| Event (host → main chat and board) | Trigger | Delivered how |
|---|---|---|
| started / queued | delegate | board row |
| needs_input | child permission prompt or question | Rahul's attention list (existing) + `status`; main chat cannot answer an approval |
| progress | at most 1 line / 60 s | board only (no main-chat tokens) |
| done / failed | child turn ends with result / error | injected as the main chat's next turn when idle (like Claude's completion notification), else returned by `wait` |
| **stuck** | no output and no tool event for 10 min while "working", or same error 3× | board turns amber; main chat told once; never auto-killed |
| limit hit | child gets a plan-limit notice | IDX-701 A4 card: wait / other account / other CLI |

### 4.4 Approvals, limits, cost

| Concern | Rule |
|---|---|
| Approvals | Child prompts surface in IDX for **Rahul**, with the child's name. A main chat's message never approves (same rule Claude applies across sessions **D**). |
| Permission mode | Child ≤ main chat. `read-only` workspace children get no edit tools. |
| Quota gate | Before `delegate`: if the target account's 5 h window ≥ 85 % or 7 d ≥ 90 %, pick another subscription account of that CLI, then another CLI, else queue and tell the main chat. Uses existing account meters. |
| Metered pools | Never chosen automatically (Bedrock / API-key accounts flagged `metered` in the ledger). Rahul's click only. |
| Cost record | Each child's turns already land in `usage_events` with `session_id`; add `root_id` so a whole tree sums up. Tree total shown on the board. |
| Fan-out guard | Depth: IDX children cannot call `delegate` (depth 1) unless the setting allows 2. Native subagent caps stay as the CLI sets them (Claude 20, depth 3). |

### 4.5 Parallel children: defaults

| Setting | Default | Why |
|---|---|---|
| Running children per main chat | **4** | Claude advises 3–5 teammates, Cursor 2–3 **D**; Rahul reviews each result; quota multiplies per child |
| Running children machine-wide | **8** | CPU: ~6–8 test runs saturate 24 cores (§3) |
| Queue | unlimited, FIFO, longest task first when sizes are known | "start the longest wait first" rule |
| Child CLI default | same CLI, another account if the first is ≥ 85 % | spreads quota before switching tools |
| Max depth | 1 | prevents runaway trees |

## 5. UI in words

| Surface | What Rahul sees |
|---|---|
| Sidebar | Main chat row with a ▸ count `4 running · 1 needs you`; expands to child rows indented under it (CLI icon, account, branch badge, state dot). Children never reorder on click (sidebar rule). |
| Main chat | Each `delegate` call renders as a compact **child card** in the timeline: task line, CLI/account, state, live one-liner, "Open", "Stop". Completed card shows result pack summary: files ±, tests ✓/✗, branch, PR. |
| Status board | One panel per main chat (and an all-projects view): columns Queued · Working · Needs you · Done · Failed/Stuck; per row elapsed time, tokens, $ when metered, last line. Header: tree total tokens/cost, account meters for the pools in use. |
| Child chat | Normal chat with a breadcrumb "← Main: <title>" and the original task pinned at top. Rahul can type into it directly. |
| Native subagents | Nested rows under the message that spawned them, labelled "inside Claude/agy/…", read-only. |

## 6. Phases (estimate = gut × 0.3–0.5)

| Phase | Scope | Gut agent h | Expected agent h | Rahul min | Depends on |
|---|---|---|---|---|---|
| P0 Capture | Per CLI: real stream for a native subagent run (Grok, Cursor, agy `subagent_info`, Gemini ACP); MCP injection into each launch path; record versions; measure one child's RAM/CPU during tests | 3 | 1–1.5 | 0 | start now |
| P1 Native shown well (A) | Child rows under messages, tree in sidebar, board v0 from existing `task` parts | 6 | 2–3 | 15 | P0 |
| P2 Host orchestration | `parent_id/root_id/task` columns, child chat creation, `idx` MCP server + 6 tools, queue, caps, stuck watcher, quota gate, `root_id` in usage ledger | 12 | 4–6 | 10 | IDX-625 P1 (worktree service) |
| P3 UI | child card, board, breadcrumb, "Make main" toggle | 8 | 2.5–4 | 20 | P2 |
| P4 Cross-CLI + results | MCP into Gemini/agy/Grok/Cursor mains; `collect` pack from IDX-701 ledger; merge child branch at green into main chat's branch | 8 | 2.5–4 | 10 | IDX-701 A1, A3 |
| P5 Live test | Sandbox project: Claude main → Claude + Gemini + Grok children; then Grok main → Claude child; check approvals, stuck, limit card, tree cost | 4 | 1.5–2 | 15 | P3, P4 |
| **Total** | | **41** | **13.5–20.5** | **~70** | wall-clock ~8–10 h with 3 agents after P0 |

## 7. Risks

| Risk | Guard |
|---|---|
| Quota burn from fan-out | Caps 4/8, quota gate, tree token total on board, metered never automatic |
| Two children edit the same files | `new-worktree` default for write tasks; `share` only for read-only |
| Main agent approves on Rahul's behalf | Approvals only from Rahul in IDX; MCP tools have no approve path |
| Prompt injection via child results | Result pack is data; IDX labels it "from child"; the main chat's own permission rules still apply |
| Stuck or silent children | 10-min no-progress rule, board amber, one notice, never silent |
| CLI without MCP in IDX's launch path | P0 checks; fallback: that CLI can be a child but not a main |
| Orphan worktrees / processes | IDX-625 archive gate and IDX-158 process groups |
| MCP tool timeout | `wait` capped at 300 s and returns "still running"; no long blocking calls |

## 8. Decisions (default first)

| # | Decision | Default |
|---|---|---|
| D1 | Approach | **C hybrid**: native subagents shown well now, IDX `delegate` for cross-CLI / own worktree / other account |
| D2 | Parallel children | **4 per main chat, 8 machine-wide**, rest queued; setting up to 8/16 |
| D3 | Who may start a child | Main chat may delegate without asking on **subscription** accounts; metered accounts need Rahul's click; Bedrock never |
| D4 | Merging | Children never merge; the main chat merges a child branch into its own branch at green; PR to `main` follows existing repo rules |

## 9. Unknowns (P0)

1. Gemini CLI: do subagents run in parallel?
2. Grok and Cursor: what their headless streams emit for a subagent (start, progress, result).
3. Whether IDX can inject an MCP server into Gemini (ACP), agy, Grok and Cursor sessions on each launch path.
4. Codex: install and add an adapter? (not on this Mac; out of scope here)
5. Current 5 h / 7 d utilisation per account (not read today).
6. Real RAM/CPU of one working child with tests (estimate above is inferred).

## Sources (fetched 2026-10-31)

- Claude subagents: https://code.claude.com/docs/en/subagents.md
- Claude agent teams: https://code.claude.com/docs/en/agent-teams.md
- Claude agent view (`claude agents`, `--bg`, limitations, version history): https://code.claude.com/docs/en/agent-view.md
- Claude ways to run agents in parallel: https://code.claude.com/docs/en/agents.md
- Claude cross-session messaging: https://code.claude.com/docs/en/cross-session-messaging.md
- Agent SDK subagents (caps, `maxBudgetUsd`, `agent_id`): https://code.claude.com/docs/en/agent-sdk/subagents.md
- Claude costs and limits: https://code.claude.com/docs/en/costs.md
- Codex subagents: https://learn.chatgpt.com/docs/agent-configuration/subagents.md (redirect from developers.openai.com/codex/subagents.md); `codex mcp-server`: https://github.com/openai/codex/pull/4811
- Gemini CLI subagents: https://geminicli.com/docs/core/subagents/
- Antigravity subagents: https://antigravity.google/docs/subagents/ ; teamwork: https://antigravity.google/docs/teamwork/ ; CLI: https://antigravity.google/docs/getting-started?tab=cli
- Grok Build: https://x.ai/news/grok-build-cli (2026-05-25); local `grok --help` 1.0.70
- Cursor subagents: https://cursor.com/docs/subagents ; local `cursor-agent --help` 2026.10.22
- Orca orchestration: https://www.onorca.dev/docs/cli/orchestration ; local stubs `~/.agents/skills/orchestration/SKILL.md`, `~/.agents/skills/orca-cli/SKILL.md`
- T3 Code outside agents (MCP): github.com/pingdotgg/t3code `docs/user/outside-agents.md`, `packages/contracts/src/orchestratorMcp.ts`
- Conductor: https://www.conductor.build/docs/core/parallel-agents
- Local: `ps`, `sysctl`, `vm_stat`, `memory_pressure`, `lsof`, `launchctl limit` at 06:37 IST; IDX code `usage/usage-ledger.ts`, `accounts/account-meta.ts`, `adapter-claude/src/activity.ts`, `adapter-gemini/src/acp-map.ts`, `agy-stream-map.ts`
- Related plans: `research/IDX-625/plan.md` (worktrees), `research/IDX-701/plan.md` (ledger, limit card, remote host)
