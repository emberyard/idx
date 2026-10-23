# Grok Build adapter (IDX-458)

Read 23 Oct 2026 from docs.x.ai/build and the open-source `xai-org/grok-build` (synced 29 Sep 2026, `SOURCE_REV 559751f`). Tags: **V** read in docs/source, **U** unverified (needs the one real run).

## Decision: long-lived `grok agent stdio` (ACP), not `grok -p` per turn

| Option | Verdict |
|---|---|
| `grok -p ... --output-format streaming-json` per turn | No. The doc says it is read-only; "tool approvals and other bidirectional flows use ACP (`grok agent`)". No approval cards, no cancel without killing, a cold start per turn. |
| `grok agent stdio` (ACP JSON-RPC) | **Chosen.** Same shape as `adapter-gemini`'s ACP driver: `session/new\|load\|prompt\|cancel\|set_model`, `session/request_permission`, `session/update`. |

Spawn: `grok agent --no-leader stdio` (V: agent options go before the mode; `--no-leader` forces a local agent so IDX never attaches to a shared leader process).

## Protocol facts

| Topic | Fact | Tag |
|---|---|---|
| Handshake | `initialize` -> `authenticate(methodId)` -> `session/new` or `session/load` (`loadSession: true`) | V |
| Auth method | `_meta.defaultAuthMethodId`, else `cached_token`, else first. Ids: `xai.api_key`, `cached_token`, `grok.com`, `oidc`. `grok.com`/`oidc` need a browser, so IDX reports "not signed in" and never authenticates | V |
| Not signed in text | CLI itself says: run `grok login` (or `grok login --device-code`), or set `XAI_API_KEY` | V |
| Updates | `agent_message_chunk`, `agent_thought_chunk`, `tool_call`, `tool_call_update`, `plan`, `available_commands_update`, `current_mode_update`; Grok adds `x.ai/session/update` and `x.ai/session_notification` (ignored) | V |
| Permissions | Standard `session/request_permission` (options allow_once/allow_always/reject_*) when the session is not always-approve | V |
| Cancel | `session/cancel` notification; prompt ends with `stopReason: cancelled` | V (spec) / U (Grok timing) |
| Model | models from `session/new` (or `initialize`); switch with `session/set_model {modelId}` (V in source); `grok models` lists them | V / U where the list arrives |
| Resume | `session/load {sessionId, cwd, mcpServers: []}`; sessions on disk at `~/.grok/sessions/<cwd>/<id>/`; terminal handoff `grok --resume <id>` | V |
| Usage | Prompt result `_meta.usage` (full input sum); no cost for OAuth traffic ("absence means unreported, never free") | V / U field casing |
| Project rules | Reads `AGENTS.md`, `CLAUDE.md`, `.claude/CLAUDE.md`, `~/.claude/` (Claude compat on by default), skills, MCP (`.mcp.json` incl. Claude's). `grok inspect [--json]` lists what it found. IDX passes `mcpServers: []` and adds nothing | V |
| State | `~/.grok` (override `GROK_HOME`): `auth.json` (never read by IDX), `config.toml`, `sessions/`, `memory/`, `logs/` | V |

## Permission modes

Grok has three real modes (Ask, Auto, Always-approve) plus Plan.

| IDX mode | Grok | How |
|---|---|---|
| Ask | ask | `_meta` none |
| Accept edits | ask + IDX answers edit-kind requests | emulated in the driver (same as Gemini's untrusted-folder path) |
| Plan | plan | `session/set_mode {modeId: "plan"}` (V: `SessionMode::Plan.as_id()`) |
| Auto | auto | `session/new _meta.autoMode: true`; live: ext notification `x.ai/yolo_mode_changed {auto_mode}` (V in `acp_agent.rs`) |
| Bypass | always-approve | `_meta.yoloMode: true`; live: `x.ai/yolo_mode_changed {yolo_mode}` |
| Don't ask | none | not offered for Grok |

## Privacy: repo upload (13 July report)

| Finding | Tag |
|---|---|
| 0.2.93 bundled tracked git repos to a GCS bucket; stopped by a **server-side** flag on 13 Jul (`disable_codebase_upload`), code still shipped. `/privacy` did not stop it (press reports: betterstack, The Register, dev.to) | secondary sources |
| Local switches that exist: `GROK_TELEMETRY_ENABLED`, `GROK_TELEMETRY_TRACE_UPLOAD`, `GROK_TELEMETRY_MIXPANEL_ENABLED` (docs: `05-configuration.md`), `GROK_EXTERNAL_OTEL` (off by default). Remote settings also carry `trace_upload_enabled` / `telemetry_mode` | V |
| **IDX sets all three telemetry vars to `0` for every Grok process.** No client flag named for codebase upload was found in the source, so a local switch cannot be proven to stop it | V / U |
| Mitigations beyond env: IDX shows a one-time notice in the Grok setup card; the host logs the CLI version; no `~/.grok/auth.json` read; Rahul should watch traffic on the first real run | decision |

## Unknowns (first real run answers them)

U1 `--no-leader` accepted before `stdio`. U2 `initialize._meta.startupHints.nonInteractive` honoured. U3 `_meta.usage` key casing. U4 whether env opt-outs beat remote settings. U5 `session/cancel` latency. U6 `x.ai/yolo_mode_changed` takes effect mid-turn. U7 session ids from `session/new` equal the `~/.grok/sessions` ids used by `--resume`.

## What IDX does with it

| Area | Behaviour |
|---|---|
| Account | One built-in "Grok (your setup)" (`grok-default`), no env, no folder, not metered. No sign-in button: the notice says run `grok` once in a terminal. |
| Binary | Setting, `IDX_GROK_PATH`, login-shell PATH, `~/.grok/bin`, common dirs. Missing: the install command is shown as text with a Copy button; it is never run. |
| Chat | Chat view only (no terminal handoff, rewind, fork or mid-turn input yet). A message sent while a turn runs is held and sent when it ends, like Gemini. Resume is lazy (first send), never at app start. |
| Models | From the running CLI; the Auto row means "Grok's own pick" and goes back to the model Grok started on. Nothing is hardcoded. |
| Files | Grok reads and writes files itself (no fs callbacks into IDX); the files-changed card comes from the diffs it reports, with no pre-write snapshot. |

## Privacy decision (checked 23 Oct 2026, source only, no real run)

Local switches exist for telemetry, trace upload and mixpanel (set to `0` for every process). No client flag for the July codebase upload exists in the source; the stop was a server flag. Default of `[features] telemetry` is **U**. Treat any Grok chat as possibly sending context to xAI, as the product does by design.
