# Grok Build adapter (IDX-458)

Sources: docs.x.ai/build, the open-source `xai-org/grok-build` (synced 29 Sep 2026), and ONE real tiny session of `grok` 1.0.67 on 23 Oct 2026 (empty directory, telemetry env off, prompt "say hi in five words"), run by the coordinator with Rahul's approval. The scrubbed capture is `packages/adapter-grok/src/fixtures/grok-1.0.67-acp.jsonl`; a unit test and `pnpm live:grok` replay it. Tags: **R** seen in the real capture, **S** read in docs/source only, **U** unverified.

## Decision: long-lived `grok agent --no-leader stdio` (ACP), not `grok -p` per turn

`-p ... streaming-json` is read-only; approvals exist only over ACP (S). `--no-leader` before `stdio` works (R). Same shape as the Gemini ACP driver.

## Protocol facts

| Topic | Fact | Tag |
|---|---|---|
| Handshake | `initialize` then `session/new` / `session/load`. **No `authenticate` call is needed for a saved login** (session/new authenticates itself: setup phase `auth`). IDX calls `authenticate` only for `xai.api_key` | R |
| initialize result | `agentCapabilities`: `loadSession`, `promptCapabilities{image,audio,embeddedContext}`, `sessionCapabilities{list,resume,close}`; `authMethods` `cached_token` + `grok.com`; `_meta.defaultAuthMethodId`, `_meta.modelState` | R |
| Not signed in | Only a browser method is useful: IDX says "run `grok` once in a terminal", never signs in. What a signed-out `initialize` returns | U |
| Models | In `initialize._meta.modelState` and `session/new` `models.availableModels` (+ `configOptions`); per model `_meta`: `reasoningEfforts` (xhigh/high/medium/low), `contextWindows`, `agentType`. Default `grok-4.7` | R |
| Updates | `agent_message_chunk`, `agent_thought_chunk`, `session_info_update` (title), `available_commands_update`. Everything `_x.ai/*` (session/setup phases, mcp/*, models/update, settings/update, announcements, queue/changed, sessions/changed, session_notification, session/prompt_complete, hook runs) is ignored. Unknown ids (`skills-reload`) are ignored | R |
| Tool calls, permission requests | Standard ACP `tool_call`, `tool_call_update`, `session/request_permission`. None occurred in the one capture | S / U |
| Usage | Prompt result `_meta`: `modelId`, `usage{inputTokens, outputTokens, totalTokens, cachedReadTokens, reasoningTokens, costUsdTicks}`. `inputTokens` is the whole prompt (cache reads are a subset; total = in + out). Cost in ticks, 10^10 per USD ($0.076 for the capture) | R |
| Speed | `session/new` answered in 0.4 s (MCP connects in the background, 2.7 s); "say hi" took 6.3 s end to end, first token 5.3 s (reasoning) | R |
| Exit | SIGTERM ends it (exit 143) | R |
| Cancel, mode switch mid-turn, `session/set_model` | `session/cancel`, `session/set_mode plan`, ext notification `_x.ai/yolo_mode_changed` (the agent's own messages carry the `_` prefix on the wire, so IDX sends it with the prefix). Not exercised | S / U |
| Resume / ids | `session/load`. The `session/new` id is a UUIDv7; whether it equals the `~/.grok/sessions` id was not checked (names only) | U |
| Project rules, MCP, skills | Reads CLAUDE.md/AGENTS.md **and inherits the user's Claude Code MCP servers, skills and hooks** (see below) | R |

## Cost finding: Grok inherits your Claude Code setup

The capture's stderr and `_x.ai/mcp/*` events show Grok loading the user's `~/.claude.json` MCP servers (6 servers; some failed auth or had names it rejects) and running the user's Claude hooks. One "say hi" cost **39,384 input tokens** ($0.076) before any work. Documented switches (`[compat.claude]` / `[compat.cursor]`, env > config): `GROK_CLAUDE_MCPS_ENABLED`, `GROK_CURSOR_MCPS_ENABLED`, `GROK_CLAUDE_SKILLS_ENABLED`, `GROK_CURSOR_SKILLS_ENABLED`, `GROK_CLAUDE_HOOKS_ENABLED`, `GROK_CURSOR_HOOKS_ENABLED` (names S; effect U until re-measured). **IDX sets all six to `0` by default**; Settings has "Use my Claude Code setup in Grok chats" to turn them back on. Rules files stay on. Grok's own `~/.grok` MCP servers and plugins are not touched (`grok mcp disable` is the way). Next step for Rahul: one more tiny run with the switches on the process, to read the new `inputTokens`.

## Permission modes

| IDX mode | Grok | How |
|---|---|---|
| Ask | ask | nothing |
| Accept edits | ask + IDX answers edit requests | driver |
| Plan | plan | `session/set_mode plan` |
| Auto | auto | `session/new _meta.autoMode`; live `_x.ai/yolo_mode_changed` |
| Bypass | always-approve | `session/new _meta.yoloMode`; live notification |
| Don't ask | none | not offered |

## Privacy (repo upload of July)

The July whole-repo upload (0.2.93) was stopped by a **server** flag; the code still shipped. No client switch for it exists in the source. IDX sets `GROK_TELEMETRY_ENABLED`, `GROK_TELEMETRY_TRACE_UPLOAD`, `GROK_TELEMETRY_MIXPANEL_ENABLED`, `GROK_EXTERNAL_OTEL` to `0` on every process (R: the capture ran with them and exited cleanly; that they stop traffic is U, no network was watched). Treat a Grok chat as possibly sending context to xAI.

## What IDX does with it

| Area | Behaviour |
|---|---|
| Account | One built-in "Grok (your setup)", no env, no folder, not metered. No sign-in button. |
| Binary | Setting, `IDX_GROK_PATH`, login-shell PATH, `~/.grok/bin`, common dirs. Missing: install command shown as text + Copy; never run. |
| Chat | Chat view only: no terminal handoff, rewind, fork or mid-turn input. A message sent mid-turn is held and sent when the turn ends. Resume is lazy. |
| Models | From the running CLI; the Auto row goes back to the model Grok started on. |
| Files | Grok edits files itself; the files-changed card comes from the diffs it reports. |

## Still unverified

Signed-out `initialize` shape; tool-call and permission-request shapes; `session/cancel` latency; `_x.ai/yolo_mode_changed` mid-turn; `session/set_model`; session id vs `~/.grok/sessions`; that the lean env switches cut the 39k tokens; that telemetry env stops traffic.
