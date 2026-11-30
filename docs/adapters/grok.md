# Grok Build adapter (IDX-458)

Sources: docs.x.ai/build, the open-source `xai-org/grok-build` (synced 29 Sep 2026), and three tiny real sessions of `grok` 1.0.67 on 23 Oct 2026 (empty directories, telemetry env off, run by the coordinator with Rahul's approval): say hi (default env), say hi (lean env), and a tool turn plus a cancelled turn (lean env). The scrubbed lean captures are `packages/adapter-grok/src/fixtures/grok-1.0.67-acp.jsonl` and `grok-1.0.67-tool-acp.jsonl`; unit tests and `pnpm live:grok` replay them. Tags: **R** seen in the real capture, **S** read in docs/source only, **U** unverified.

## Decision: long-lived `grok agent --no-leader stdio` (ACP), not `grok -p` per turn

`-p ... streaming-json` is read-only; approvals exist only over ACP (S). `--no-leader` before `stdio` works (R). Same shape as the Gemini ACP driver.

## Protocol facts

| Topic | Fact | Tag |
|---|---|---|
| Handshake | `initialize` then `session/new` / `session/load`. **No `authenticate` call for a saved login** (session/new authenticates itself: setup phase `auth`). IDX calls it only for `xai.api_key` | R |
| initialize result | `agentCapabilities`: `loadSession`, `promptCapabilities{image,audio,embeddedContext}`, `sessionCapabilities{list,resume,close}`; `authMethods` `cached_token` (+ `grok.com`); `_meta.defaultAuthMethodId`, `_meta.modelState` | R |
| Models | In `initialize._meta.modelState` and `session/new` `models.availableModels` (+ `configOptions`). Per model `_meta`: `totalContextTokens` (256000), `reasoningEfforts`, `contextWindows`. Default `grok-4.7` | R |
| Streaming | `session/update`: `agent_thought_chunk`, `agent_message_chunk`, `session_info_update` (title), `available_commands_update`, `tool_call`, `tool_call_update`. All `_x.ai/*` notifications (setup phases, mcp/*, hook_run_started/hook_execution, queue/changed, session_notification, prompt_complete, models/settings/announcements/sessions) are ignored | R |
| Tool call | `tool_call{toolCallId, title: "run_terminal_command", rawInput{command,description}, _meta["x.ai/tool"]{name, kind:"execute", label, read_only}}`; then `tool_call_update{kind, title: "Execute `cmd`", rawInput.variant:"Bash"}`; then `in_progress` updates with streaming `content`; then `completed` with `content` text and `rawOutput{output_for_prompt, exit_code, ...}`. IDX shows it as a Bash step; result text = `content` | R |
| Permission | A safe command (`echo hi`) is resolved by Grok itself (`pending_interaction` then `interaction_resolved`, **no request_permission**). A riskier one (a shell loop) sends `session/request_permission{toolCall{...}, options}` with options `always-allow` (allow_always), `allow-once` (allow_once), `reject-once`, `reject-always`. IDX answers `{outcome:{outcome:"selected", optionId:"allow-once"}}` (seen accepted) and keeps "always" itself | R |
| Cancel | `session/cancel` notification: result `stopReason:"cancelled"` 4 ms later, plus `prompt_complete{cancellationCategory:"MidTurnAbort"}`. Seen mid tool call | R |
| Usage | Prompt result `_meta`: top-level `inputTokens`/`outputTokens`/`modelId` are the **last model call**; `_meta.usage` is the **turn aggregate** (`inputTokens`, `cachedReadTokens`, `costUsdTicks`, `modelCalls`). `inputTokens` includes cache reads (total = in + out). 10^10 ticks per USD | R |
| Effort | Per model `_meta.supportsReasoningEffort` + `reasoningEfforts` (xhigh, high, medium, low seen; grok-4.5 lists no xhigh). `session/new` also returns typed `configOptions`: `model` and `reasoning_effort` (category `thought_level`, `currentValue` high). Ticket 499: IDX sends `session/set_config_option {sessionId, configId, value: "<id>"}` as a PLAIN STRING (IDX-503; the nested `{value}` shape in docs 15-agent-mode is rejected at runtime); the answer is the complete updated list. See "Effort and model (ticket 499)" below | R (list), S (call) |
| Mid-turn message | **A second `session/prompt` sent while a turn runs is QUEUED by Grok itself and does not abort the running one** (real capture, 24 Oct 2026, 1.0.67: `grok-acp-second-prompt-mid-turn.json`). `_x.ai/queue/changed {entries:[{id,version,kind:"prompt",text,position}], runningPromptId, runningText, runningKind}`: the new prompt is listed at `position` 0 behind the running one; when the first ends (`turn_completed` `end_turn`, NOT cancelled) the queue is re-listed, the second becomes `runningPromptId`, and the first request is answered (`result` for its id) 12 ms later; the second prompt's updates and its own result follow. Contrast Gemini and (assumed) Cursor, where a second prompt aborts the running one. Docs: Enter queues, the TUI "send now" chord is cancel-and-send (`03-keyboard-shortcuts`), `[ui].follow_up_behavior` = `queue` (default) or `steer` | R |
| Steer / interject over ACP | The docs name `steer`, `queue` and `interject` delivery for **subagent messages** (`16-subagents`) and a mid-turn interject chord in the TUI, but no ACP method for them is documented (`15-agent-mode`: the `x.ai/*` list is "non-exhaustive, discover from initialize"). **Not used; unverified follow-up** | U |
| Queue RPCs | The TUI can edit, remove, reorder and force-run a queued prompt, so Grok has queue RPCs (`16-subagents`: "Queue RPCs always target the parent session"); their method names are not documented and were not captured. IDX therefore offers **no Edit, Cancel or reorder** on a message Grok holds | U |
| Esc with messages queued (IDX-665) | Esc sends every queued message now as ONE message in place of the running turn. The 1.0.70 binary names `x.ai/queue/remove`, `queue/clear`, `queue/edit`, `queue/interject` (strings only, shapes not captured), so IDX does not call them: `takeQueued()` marks the waiting prompts taken, cancels the running turn, and cancels each taken prompt the moment Grok starts it (re-sent every `GROK_CLI.absorbCancelRetryMs`, because Grok starts the next queued prompt a few ms after answering the previous one and a cancel can land in between). A taken prompt shows nothing and is never announced as waiting again; then the combined prompt is sent. Grok's own history still holds the cancelled prompts (the model may see them twice). Stop with messages queued uses the same take, then stops, and returns them to the message box | S (fake), U (real) |
| Context meter | IDX uses the LAST call (`_meta.inputTokens`, e.g. 26,585) over the chat's chosen window when one was sent (`_meta.contextWindow`), otherwise the model's `totalContextTokens` (still 256000 in the 1.0.67 model row). The aggregate (52,955 for a two-call tool turn) counts the prompt twice and would show a false 21%; it is used only for the usage line and cost | R, decision |
| Speed | session/new 0.4 s; first token about 4 s after the prompt (plugin hooks 1 s, reasoning); tool turn 7.7 s | R |
| Exit | SIGTERM ends it (143) | R |
| Not seen | Signed-out `initialize`; `session/set_model`; `_x.ai/yolo_mode_changed` mid-turn (IDX sends it with the `_` prefix); `session/set_mode plan` | U |
| No `startupHints.nonInteractive` (IDX-513) | `initialize._meta.startupHints.nonInteractive: true` is what grok's own headless `-p` sends (xai-org/grok-build `headless.rs`; `session/handle.rs`: "spawned non-interactive ... headless `-p` / SDK", inherited by subagents). Such a session has no user: a command Grok would ask about is **refused** with "No user is available to approve this command in this non-interactive session ..." (string in the 1.0.70 binary; docs 22: "In non-interactive sessions (`grok -p`, unidentified stdio), that same call fails"), `session/request_permission` is never sent, and the model gets the autonomous system prompt. IDX sent it on every chat until IDX-513 (Rahul 24 Oct in Bypass, 27 Oct in Auto: commands refused, no card). Chats no longer send it; only the promptless model probe does. The real capture that saw `request_permission` had no hint. `fake-grok.mjs` refuses the same way when the hint is sent | S (source, binary), R (refusal seen by Rahul) |
| Session id | The ACP `sessionId` IS the stored session: a directory under `~/.grok/sessions/<encoded cwd>/<id>` (names only listed). Seen: the ids in three real captures equal the directory names. Source: `session/new` takes `_meta.sessionId` or mints a v7 UUID; storage is `sessions_cwd_dir/<id>` | R, S |

## Cost finding: Grok inherits your Claude Code setup (measured)

| Run (`say hi`, 1.0.67) | Input tokens | Cost |
|---|---|---|
| Default | 39,384 | $0.076 |
| IDX lean env (below) | 26,358 | $0.050 |

Lean env = `GROK_CLAUDE_MCPS_ENABLED`, `GROK_CURSOR_MCPS_ENABLED`, `GROK_CLAUDE_SKILLS_ENABLED`, `GROK_CURSOR_SKILLS_ENABLED`, `GROK_CLAUDE_HOOKS_ENABLED`, `GROK_CURSOR_HOOKS_ENABLED`, all `0` (set by IDX by default; Settings "Use my Claude Code setup in Grok chats" turns them back on). About a third less. The rest is Grok's own base prompt and **Claude Code plugins, which these switches do not reach**: in lean mode Grok still loaded plugin MCP servers, plugin skills (the command list still holds them) and plugin hooks, which add about 0.5 to 1 s per turn. No env switch for plugins was found (`[plugins] disabled` in `~/.grok/config.toml` or `grok plugin uninstall` do it; IDX will not edit the user's Grok config). Rules files (CLAUDE.md, AGENTS.md) stay on.

## Permission modes

| IDX mode | Grok | How |
|---|---|---|
| Ask | ask | nothing |
| Accept edits | ask + IDX answers edit requests | driver |
| Plan | plan | `session/set_mode plan` |
| Auto | auto | `session/new _meta.autoMode`; live `_x.ai/yolo_mode_changed` |
| Bypass | ask (IDX-739) | no `_meta`; IDX answers every `session/request_permission` with the Bypass held list (always-approve would skip IDX) |
| Don't ask | none in ACP (terminal: `--permission-mode dontAsk`, 1.0.70 help) | dimmed with the reason (IDX-711); a terminal resume passes the flag |

## Privacy (repo upload of July)

The July whole-repo upload (0.2.93) was stopped by a **server** flag; the code still shipped. No client switch for it exists in the source. IDX sets `GROK_TELEMETRY_ENABLED`, `GROK_TELEMETRY_TRACE_UPLOAD`, `GROK_TELEMETRY_MIXPANEL_ENABLED`, `GROK_EXTERNAL_OTEL` to `0` on every process (R: the capture ran with them and exited cleanly; that they stop traffic is U, no network was watched). Treat a Grok chat as possibly sending context to xAI.

## What IDX does with it

| Area | Behaviour |
|---|---|
| Account | One built-in "Grok (your setup)", no env, no folder, not metered. No sign-in button. |
| Binary | Setting, `IDX_GROK_PATH`, login-shell PATH, `~/.grok/bin`, common dirs. Missing: install command shown as text + Copy; never run. |
| Chat | Chat view plus **Chat \| Terminal** (IDX-468, below). No rewind or fork. **Mid-turn (ticket 505):** Enter sends the message to Grok at once; Grok queues it and the bubble says `Queued in Grok · runs next` / `· n ahead` from `_x.ai/queue/changed` (position among the waiting prompts; the running turn is not counted). Send now is refused (Grok queues, it does not take a message while a step runs). Redirect (⌘↵) = `session/cancel`, wait for the turn to end, then send. Stop cancels only the running turn; Grok goes on with its queue (docs: "the rest of the queue keeps running"), so the chat stays Working and the next message is shown as delivered when it starts. Resume is lazy. |
| Models | From the running CLI; the Auto row goes back to the model Grok started on. |
| Files | Grok edits files itself; the files-changed card comes from the diffs it reports. |

## Plan usage (IDX-747, 31 Oct 2026)

`grok usage` prints tokens for one session. The plan window is the billing view the CLI itself uses: `GET https://cli-chat-proxy.grok.com/v1/billing?format=credits` with the `key` already in `~/.grok/auth.json` (ticket 795). A captured credits body (grok 1.0.70) is `apps/host/src/usage-readers/fixtures/grok-1.0.70-billing.json`. The weekly percent is `creditUsagePercent`. Settings ▸ Agents and accounts ▸ Grok ▸ **Read plan usage** is on until turned off. The token is not logged.

## Still unverified

Live mode switch (`_x.ai/yolo_mode_changed`, `session/set_mode plan`); `session/set_model`; the signed-out `initialize` shape; whether the interactive TUI (not print mode) started with `--resume` on a session the ACP process just released finds a stale lock; one real run confirming an Auto chat now shows the card for a command the classifier sends for approval (IDX-513); that the telemetry opt-outs stop network traffic (the runs set them and exited cleanly; no network was watched); file-edit tool shapes (only shell and read tools were seen).

## Effort and model (ticket 499)

Sources: real capture `grok-acp-capture1.json` (grok 1.0.67, `session/new` only; `set_config_option` captured separately, see Call), local docs `04-slash-commands`, `14-headless-mode`, `15-agent-mode`, `17-sessions`, and `grok --help` (help only, no prompt, no login). Tags as above.

| Topic | Fact | Tag |
|---|---|---|
| Advertised | `configOptions`: `model` (grok-4.7 default, a "Fast" variant row, grok-4.6, grok-4.5) and `reasoning_effort`. Per model `_meta`: `supportsReasoningEffort`, `reasoningEfforts[]` (ids, labels, one `default`), `contextWindows` [256000, 500000] | R |
| Call | `session/set_config_option {sessionId, configId, value: "<id>"}` with a PLAIN STRING. **The docs' nested shape `value: {value: "<id>"}` is wrong at runtime**: grok 1.0.67 answers -32602 "Invalid params", data "data did not match any variant of untagged enum SessionConfigOptionValue" (verified 24 Oct 2026; captures `~/Library/Caches/rahul-reset/idx/captures/grok-acp-set-config-option.json` accepted, `grok-acp-set-config-option-nested-REJECTED.json` rejected). The result is `{configOptions}` (full list, `currentValue` updated); Grok also emits `session/update` `config_option_update` with the full `configOptions`. IDX treats both as the source of truth for model and effort; a rejection is surfaced to the chat. A model switch to `grok-4.7-build-fast` left effort at `low`. Effort is dropped with a warning when the model lacks `supportsReasoningEffort` | S |
| Chat | Effort is the existing Effort chip, offered only with the levels the current model advertised; a model that lists none, or a Grok that has not listed models yet, dims it with the reason (ticket 473 rule). Auto resolves to the model Grok started on (`cliDefault`). Persisted per chat (`chatOptions.effort`), sent at start and on change, re-applied after a model switch when the new model lists it. Each turn's usage carries the effort Grok reported (its own default included) | - |
| Model switch | When `configOptions` has a `model` option the driver switches with `set_config_option` (documented); otherwise it falls back to `session/set_model` (still unverified against the real Grok; covered by the fake). The fast tier is a model row of its own ("Grok 4.7 Fast", description "Fast variant. 2x the price."); there is no separate fast-mode switch, so the Fast mode row stays dimmed. Whether it draws on the same plan pool as the standard model: **unmeasured** (the docs are silent) | R, S |
| Context window | 1.0.67: advertised `contextWindows` [256000, 500000], `totalContextTokens` 256000, not a `configOptions` id. 1.0.70 (`grok --help`): still no flag. Binary (`parse_context_window_meta`, string "meta.contextWindow: expected a positive integer, ignoring"): `session/new` and `session/load` `_meta.contextWindow` is a positive integer. TUI: `/context-window <size>` (session only; `/model` can take a size too). `[model.<id>].context_window` in config.toml is the auto-compact size for a custom model, not this picker (`grok inspect` does not list a window). IDX Settings sends 256000 or 500000 on new and reloaded chats. Not confirmed by a live ACP call (that would write a session under `~/.grok`). Public API (docs.x.ai grok-4.7): prompts of 200k tokens or more are billed at 2× for the whole request. grok.com / Grok Build subscription metering of 500k: not stated in the CLI help or the settings reference | S (binary, docs), U (live ACP, subscription bill) |
| Terminal start | A fresh `grok --session-id <id>` adds `-m <model>` and `--reasoning-effort <level>` (`grok --help` 1.0.67; `--effort` is an alias) when the chat chose them, before `--permission-mode`. A reopened one (`--resume <id>`) adds neither: Grok keeps its stored session settings (unverified) | R (flags), U (resume) |
| Start defaults | Settings ▸ Agents and accounts ▸ Grok: default Grok model and effort for new chats; project menu: "New Grok chats use…" pins its own. Order: project pin, then the project's last pick, then the Settings default, then Grok's own. The lists are the models Grok reported on its last run in this app (account cache); before it has run nothing is offered | - |
| Not verified | Whether a model switch to a model lacking the current effort resets it (a switch to the Fast row kept `low`) (IDX re-applies the chat's choice either way); what the fast tier costs against a plan | U |

## Chat | Terminal (IDX-468)

| Topic | Fact | Tag |
|---|---|---|
| Verified live (print-mode resume) | 23 Oct 2026, 1.0.67: a session created over ACP (`grok agent --no-leader stdio`, id from the ACP response) was resumed with `grok --resume <that id> -p "..."` in the same cwd and Grok quoted the first message of that session. The interactive TUI itself was not opened | L |
| Resume | `grok --resume <session id>` (`-r [<ID_OR_TITLE>]`, `grok --help` 1.0.67); there is no `resume` subcommand. The id is the ACP session id (above). `-s/--session-id` and `--fork-session` exist; unused | R, S |
| Switch | Header `Chat \| Terminal`, same place and confirm dialog as Claude. Offered after the first reply (a provider id) and while the chat is quiet; disabled with the reason otherwise | - |
| One writer | The chat's `grok agent` process is stopped first; the terminal runs `grok --resume <id> [--permission-mode <mode>]`; Return to chat (or closing the tab) closes the terminal. The next send reloads the session (`session/load`) | tested with the fake CLI |
| Mode | ask: none · accept-edits: `acceptEdits` · plan: `plan` · auto: `auto` · bypass: `bypassPermissions` · dont-ask: none | S (`--help` values) |
| Env | The same privacy switches and (unless "Use my Claude Code setup") the lean switches as the chat process, on the command line via `env` | - |
| Status | No hooks: working / done are derived from the terminal's output (OutputIdle) | - |
| Read-back (IDX-488) | **Done, from Grok's own session store.** `<grok home>/sessions/<url-encoded cwd>/<id>/chat_history.jsonl` (real capture, 1.0.67, 24 Oct 2026: `grok-session-store-chat-history-2026.10.24.jsonl`; scrubbed fixture `packages/adapter-grok/src/fixtures/grok-1.0.67-chat-history.jsonl`). One JSON object per line, appended, no ids: `user` (a real prompt has `prompt_index` and text `<user_query>…</user_query>`; the CLI's own context has none, or `synthetic_reason`), `assistant` (`content`, `tool_calls[{id,name,arguments}]`), `tool_result`, plus `system`, `reasoning` (encrypted) and `backend_tool_call`, which are skipped. `summary.json` says `chat_format_version: 1`. `grok export <id>` gives lossy Markdown (not used); ACP `session/load` replays into the live process only (IDX discards the replay). IDX parses the file like Gemini's (`grok-history.ts`, `syncFromGrok`): Return to chat and the live follow show the terminal's prompts, replies, tool steps and results behind one "Updated from terminal" marker; the chat's own turns (ACP) are filtered out by prompt text; a Grok process holding the old history is stopped so the next send reloads it. Row ids = line number + hash of the line. If the session folder cannot be found the old "can't show these turns" marker is kept. Not verified: file rewrite on `/compact` or rewind in the TUI (would show as a branch), and the tool-result error flag (Grok writes none; results show as done) | R (format), U (compact / rewind)
| Turns Grok runs on its own (IDX-650) | **Done, read back live.** Grok wakes itself between messages (`/loop` or `scheduler_create` timers, a background command, subagent or monitor finishing; user guide `20-background-tasks.md`, 1.0.70) and runs whole turns in IDX's own `grok agent --no-leader stdio` process. Real evidence (27 Oct 2026, `events.jsonl`): `scheduler_create` at 13:46:11 IST, then turns 318-321 at 13:48:23, 13:49:20, 13:50:22, 13:51:57 with no prompt from IDX; the ACP driver drops updates outside an IDX prompt, so before IDX-650 they showed only at the next send, as "Updated from terminal", and that send restarted Grok (dropping its non-durable timers). Now, while a Grok chat runs and is idle, the host checks its store every `CHAT_SYNC.wakePollMs` (a stat; content when changed, after `followDebounceMs` quiet) and shows new rows under one calm "Continued on its own · N new messages" divider per gap between Rahul's messages, without restarting Grok. A terminal `grok` holding the session (listed in `<grok home>/active_sessions.json` with a live pid; IDX's `agent stdio` processes are never listed, verified 1.0.70) keeps the old "Updated from terminal" + restart path | R (store, active_sessions.json, events), U (ACP shape of a wake turn: not captured) |

## New chat in terminal (ticket 476)

| Topic | Fact | Tag |
|---|---|---|
| Fresh TUI | `grok --session-id <uuid> [--permission-mode <m>]` in the project folder; IDX picks the uuid. Flags exist (`-s/--session-id`, `--permission-mode`, `-r/--resume`). The session folder `~/.grok/sessions/<url-encoded cwd>/<exactly that uuid>` was created at start, before any message | L (real pty capture, 23 Oct 2026, 1.0.67) |
| Reopen | `grok --resume <id>` once the folder exists; a start that never stored one starts the same id again with `--session-id`. Return to chat clears an id Grok never stored | tested with the fake |
| Mode | the IDX-468 `--permission-mode` map; never `--always-approve`; Bypass is `--permission-mode bypassPermissions` | S |
| Trust screen | In a folder it does not trust yet the TUI opens with "Do you trust the contents of this directory? ... Yes, proceed y / No, quit n". IDX never answers it: the chat reads Needs you (quiet screen matching `TERMINAL_ACTIVITY.approvalPatterns`) until the user types | L |
| Idle screen markers seen | footer `Shift+Tab:mode │ Ctrl+x:shortcuts`, input box `❯`, model chip `Grok 4.7 (high) · plan`, `MCP (0/5)` (the lean env did not zero the plugin MCP count), `Ctrl+c:press again to quit`, spinner `Starting session… 0.0s`. Not used yet: the post-reply idle screen is unverified | L / U |
| Status | No hooks: output idle (OutputIdle) with an approval-looking screen = Needs you; the real post-turn and approval screens are UNVERIFIED | U |

## Sending while a turn runs (ticket 505)

| Case | Behaviour | Tag |
|---|---|---|
| Wording | One table keyed by CLI (`sendingCopy(kind)` in `config.ts`, name from `MODELS.providerLabel`); a unit test fails when a sentence for one CLI names another. Grok: hint `↵ queue · ⌘↵ interrupt`, state `Queued in Grok · n ahead`, Send now refused with "Grok queues a message; it does not take one while a step runs" | - |
| Host | Driver flag `queuesMidTurn`: the host sends at once and holds nothing; the message is an outbox row held by the CLI (`heldBy: cli`) with the driver's `queuePosition`; a reload re-derives positions from outbox order | tested (fake) |
| IDX restarts while Grok holds a queued message | The chat's `grok agent` process dies with IDX; the outbox row is returned to the message box once (`settleOrphans`, "IDX closed before the agent read this message"). It cannot be sent twice from IDX's side. **If Grok persisted its queue on disk and replayed it on `session/load`, a double run would be possible: unverified, never observed** | handled; U (disk) |
| Grok process exits or errors with messages waiting | Status `error` returns every waiting message to the box (`returnQueued`); the driver drops its own list | tested (fake) |
| A queued prompt answered before it ran (dropped / cancelled by Grok) | `messageRemoved`: the host returns it to the box | defensive, U |
| Redirect with earlier messages already queued | Cancel then send: the new message queues **behind** the earlier ones (Grok keeps running its queue). Whether ACP can put it first is unknown | U |
| Footer | Usage `_meta.usage.inputTokens` is the sum of every call (`modelCalls`); `_meta.inputTokens` is the last call. The usage part carries `calls` and `lastInputTokens`; the footer says `112k in context · 362k processed` for a many-call turn (all CLIs, `TURN_USAGE`) | R |

## IDX-532: model list before the first message (promptless probe)

A brand-new Grok chat shows the real model list at once. How: `probeGrokCatalog` (`packages/adapter-grok/src/grok-probe.ts`) starts `grok agent --no-leader stdio`, sends `initialize` and `session/new` in an empty folder under the data root (`grok-probe`), reads `models.availableModels` with each model's effort levels (R, 1.0.67, `captures/grok-acp-capture1.json`), then kills the process group by its own handle. It never sends `session/prompt`, `authenticate`, a model or effort switch, never touches a project folder, never signs in. Grok saves a session for every probe (88 measured on 26 Nov 2026), so Past chats and the recall index give a probe folder no rows; nothing in Grok's store is written or deleted (IDX-1508).

| Part | Behaviour |
|---|---|
| When | At host start for an account with no list, a list older than `ACCOUNTS.usage.modelsTtlMs` (6 h), or one taken with another CLI version; and on the first `account.models` call when nothing is remembered (the menu shows "Loading models…" while it waits). |
| Skipped | CLI missing or signed out (`grok.check: not found / auth none`): nothing is started; the reason is the menu text. |
| Cache | The account's `models` entry (`account-meta.json`) with `at` and `cliVersion`. A running chat also refreshes it. |
| Menu | The remembered list shows at once. Older than the time-to-live or another CLI version: marked `stale` ("List from 3h ago, may be out of date") and a background probe starts. While it runs: `refreshing` ("Refreshing…"), the open menu asks again every `MODELS.refreshPollMs` (max `MODELS.refreshPollMax`). A failed refresh keeps the old list, says why, and is not retried for `MODELS.probeRetryMs`. |
| Empty | "No models listed" only when the CLI answered and truly lists none. A failed probe with no list shows its reason (not signed in, CLI missing, timeout). |

Evidence: the 1.0.67 capture: `initialize` + `session/new` return the models and `configOptions` with no prompt. Tests: `grok-probe.test.ts` (fake CLI: no prompt, process gone, signed out, timeout), `apps/host/test/accounts-agent-models.test.ts`, `apps/renderer/src/composer/agentModels.test.tsx`, `live:grok`.

## Context map (IDX-537)

What is known, what is not. Tags as above.

| Topic | Fact | Tag |
|---|---|---|
| The command | `available_commands_update` lists `context`: "Show context window usage and session stats", `input: null` (both fixtures). Per the ticket brief it is a local command over ACP (no model call), and a real capture returned `totalTokens: 0`. That capture is **not in this repo** and its content was not inspected | R (listing), U (everything else) |
| What IDX shows | Level `total` (`CONTEXT_MAP.cli.grok`): the meter's number (last call's `_meta.inputTokens` over the model's `totalContextTokens`) and the sentence "IDX has not captured what it prints". **No category rows are drawn and `/context` is never sent** | decision |
| Why not parse it | Sending `/context` into a chat would be a prompt-shaped call whose reply shape nobody has seen; guessing a parser would put invented numbers in front of the user. A fake that accepted any shape would hide that | decision |
| To finish | One real `grok` run by the owner, in an empty scratch folder with the telemetry env off (`GROK_CLI.privacyEnv`): send `/context` after a one-line turn, save the raw `session/update` and the prompt result as `captures/grok-context-<cliversion>.json`, scrub it into `packages/adapter-grok/src/fixtures/`. Then: map its fields to `ContextMap` slices (`claudeContextMap` is the model), raise `CONTEXT_MAP.cli.grok.level` to `breakdown`, and make `fake-grok.mjs` answer `/context` with that exact shape and reject any other. Check whether a zero `totalTokens` means "no model call yet" or "not counted" | U |

## A turn that never ends (IDX-561)

Bug: a Grok chat stayed Working after its reply was complete ("Writing the answer · last output 39s ago"), Stop did nothing and the Chat | Terminal switch stayed dimmed (it is dimmed while a chat is working or needs you). It followed a terminal visit (`/context-window`), Back to chat and a new message.

What the code did: the driver ended a turn only from the answer to its `session/prompt` request. Grok also announces the end with two notices that the driver ignored: `_x.ai/session_notification` with update `turn_completed` (`stop_reason`) and `_x.ai/session/prompt_complete` (`stopReason`), both sent just before the answer (real capture, 24 Oct 2026). Stop only sent `session/cancel` and waited for that same answer. If the answer is lost, or Grok has already finished when the cancel arrives, nothing ever ended the turn, and the host (which only follows driver events) kept the chat Working. A terminal's own "working" (read from its output) was also never cleared when the tab closed. We could not run the real Grok, so which of these Grok did in the user's case is not proven; each one is closed:

- `turn_completed` / `prompt_complete` arm `GROK_CLI.turnEndGraceMs`; if the answer has not come by then the turn ends from the notice (the answer, when it comes first, ends it as before).
- Stop arms `GROK_CLI.cancelGraceMs` after `session/cancel`; with no answer the turn ends locally as idle.
- The host (`WORKING_WATCHDOG`): Stop on a Working chat with no process ends it as idle (not while a terminal holds the chat); a Grok / Gemini / Cursor chat still Working `stopGraceMs` after Stop gets its process stopped (conversation kept, next message resumes); returning from a terminal clears the terminal's Working; a sweep every `sweepIntervalMs` sets a Working chat idle when its process is gone, paused or idle itself for `idleGraceMs`.

Fake: `scripts/live/fake-grok.mjs` with `FAKE_GROK_LOSE_ANSWER=1` (a `!lose` prompt finishes and sends both notices but never the answer) or `FAKE_GROK_LOSE_ALL=1` (nothing, and `session/cancel` ignored).

## Mode always sent (IDX-1272, 21 Nov 2026)

Real runs on grok 1.0.77 and 1.0.92 with the person's own `~/.grok/config.toml` holding `[ui] permission_mode = "always-approve"`:

| What the app sent | `rm -f probe-target.txt` in a scratch folder |
|---|---|
| `session/new` `_meta {}` (before) | ran, no `session/request_permission`; `_x.ai/sessions/changed` reported `yolo: true` |
| `_meta {yoloMode: false, autoMode: false}` only | a `printf > file` still ran with no request |
| `_meta` above plus `_x.ai/yolo_mode_changed {permission_mode: "ask"}` right after session/new | `session/request_permission` came; file kept |

So the driver sends both flags in `_meta` and the live switch at every start, load and mode change, and reads `yolo` back from `_x.ai/sessions/changed`: a report of always-approve resends the mode once, and during a reply stops it with the `unsafe_config` failure. The person's config is never read or changed. The read-back is a backstop: a very fast command can finish before the report arrives.
