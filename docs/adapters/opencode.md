# OpenCode adapter (IDX-970)

OpenCode (`opencode`, MIT, opencode.ai) runs on the shared ACP harness base (`packages/acp/src/harness/`, guide in [README.md](README.md)). Driver = `AcpHarnessDriver` + `OPENCODE_HARNESS` (`packages/adapter-opencode/src/opencode-config.ts`). Tags: **S** read from the installed 2.5.1 binary (strings of its embedded source, not run), **C** captured on opencode 2.2.5 (5 Nov 2026, fixtures in `packages/adapter-opencode/src/fixtures/`), **H** `opencode --help`, **I** the installer script (read before use), **U** unverified.

## Install and isolation (how the captures were made)
- Installer: `curl -fsSL https://opencode.ai/v2/install | bash` (I): downloads the platform package `@opencode/cli-darwin-arm64` from the npm registry and writes `~/.opencode/bin/opencode` plus an `opencode2` shim; edits the shell rc unless `--no-modify-path`. IDX never runs it; the Start card shows the line with Copy.
- The v2 channel installed **2.2.5** (C). The older plan notes said 1.19.5; the version differs by channel.
- Captured with `HOME` and `XDG_*` pointed at a scratch folder, the script run with `--no-modify-path`, so nothing touched the real home. Its state lives in `<XDG data>/opencode/opencode.db` (SQLite).

## Facts
| Fact | Value | Tag |
|---|---|---|
| Version line | `opencode v2.2.5` | C |
| ACP | `opencode acp` over stdio; `--login` flag runs auth instead | H |
| `initialize` | `loadSession: true`; `promptCapabilities` image + embeddedContext; `sessionCapabilities` list, resume, fork, close, delete, additionalDirectories; `authMethods` = "Login with opencode" (terminal) | C |
| Models | `configOptions` select `model`, ids like `opencode/big-pickle` (`provider/model`). `session/new` lists 8 cached rows; a **`config_option_update` about 1.5 s later carries the full list** (every provider the user has set up, including local ones). The base driver and the probe both take the late list | C |
| Effort | `configOptions` select `effort` appears with the late update (opencode 1.19.5, 21 Nov 2026: low, medium, high, max, default for the default model) | C; IDX-1269: the composer offers Low, Medium, High, Max and sends `session/set_config_option {configId: effort}` (answered with `currentValue` set, live) |
| Modes | `configOptions` select `mode` = agents `build` (default) and `plan` (read-only) | C |
| Free models | `opencode/*-free` and `big-pickle` answer with no key and no login | C |
| Permissions | In the default config the shell tool ran **without asking**. With `OPENCODE_CONFIG_CONTENT={"permission":{"bash":"ask","edit":"ask"}}` OpenCode sends `session/request_permission` (options `once` / `always` / `reject`, kinds allow_once / allow_always / reject_once); an edit request carries a diff (oldText null for a new file) | C |
| Tool calls | `tool_call` kind `execute` (rawInput.command) or `edit` (rawInput.path/content), then `tool_call_update` in_progress and completed | C |
| Usage | `usage_update { used, size, cost { amount, currency } }` (size 200000, cost 0 on free models) and the prompt result `usage { inputTokens, outputTokens, totalTokens, thoughtTokens?, cachedReadTokens }` | C |
| Stop | `session/cancel` ends the open prompt at once with `stopReason: cancelled` | C |
| Second prompt during a turn | `session/prompt` is refused: "Session already has an active ACP prompt: <id>" (read from the opencode 2.5.1 binary, IDX-1774) | S |
| Mid-turn input (IDX-1811) | opencode 2.5.1 answers `initialize` with `_meta: { steering: { supported: true } }` and takes the request `_session/steering { sessionId, prompt: ContentBlock[] }` -> `{ outcome: "injected" }` (delivery `steer`: read at the next step) or `{ outcome: "promptRequired", reason: "noRunningTurn" }`. Read from the binary's embedded source, not run live. 2.2.5 has no such flag | S |
| Resume | `session/load` | I from `loadSession`; run on the fake only (U on the real CLI) |
| Sign-in | none needed for free models; a provider key is added with `opencode auth` in a terminal. IDX never signs in. A send on a model without a key fails with the CLI's own message (shape U, see the fake) | H, U |

| A failed turn (2.6.6, IDX-1906) | Error -32603 `Internal error: <the provider's words>` with `data { service, errorName: "provider.<kind>", status? }`; a refused key is -32000 `Authentication required: ...`; a content filter is a RESULT with `stopReason: "refusal"` and no words | C |
| OpenCode's own retries (IDX-1906) | On 429, 5xx and a dropped network it tries again by itself (10 times, 2 to 10 s apart; much longer while the Mac is offline) and says so only in `session_info_update { _meta: { "opencode/retry": { attempt, nextRetryAt, error } } }`, `null` when it runs again | C (waits: S) |
| Compacting (IDX-1906) | `session_info_update { _meta: { "opencode/compaction": { status: started, completed or failed, reason } } }` | C |
| Questions (IDX-1906) | The `question` tool arrives as `elicitation/create` (form: `q0` with the choices, `q0_custom` for own words), only when the client sent `clientCapabilities.elicitation.form`. Without it OpenCode tells the model the question could not be shown and goes on | C |
| Sub-agents (IDX-1906) | The `subagent` tool answers `running` at once. With `clientCapabilities._meta["opencode/child-session-updates"]` its steps and its end arrive as `opencode/session/child_update`; without it as ordinary updates with `_meta["opencode/child-session"]` and no end. When it is back OpenCode runs a turn on its own and streams the answer with no prompt open | C |

## What IDX does
- **Failures (IDX-1906).** Every failure is one plain sentence (`OPENCODE_FAILURE` in config; the driver stores it, `openCodeFailureOf` reads it back, also after a restart). A busy provider, a server error, a cut answer and a dropped network carry on by themselves (`passing-retry.ts`). No balance, no key, a model that is gone, a chat too long and a refusal offer **Try with another model**, on the card and in the look beside the column: it opens the model list, and the model picked there gets the message once. IDX never changes the model or sends by itself.
- **The chat's own model.** If OpenCode does not offer it any more the start fails with that reason. Before, the chat ran on OpenCode's default model without a word.
- **Turns OpenCode starts itself** (a sub-agent or a background command came back) are a turn of their own: working, then done after a silence (`OPENCODE_CLI.wakes`), because nothing says when they end.
- **Modes.** Ask, Accept edits and Bypass run `build`; Plan runs `plan`. Auto and Don't ask are dimmed (OpenCode has neither).
- **Permission rules.** Because OpenCode asks nothing by default, IDX starts it with `OPENCODE_CONFIG_CONTENT` = bash and edit "ask" in every mode, Plan included (the environment is fixed at process start and a chat can change mode later). The requests then reach IDX like any other CLI's (cards in Ask, edits auto-answered in Accept edits, everything answered in Bypass with the held list on top). This env var wins over the user's own `opencode.json` for that chat.
- **Context meter and usage row** from `usage_update` and the prompt result. No plan limit: "No plan limit from this CLI".
- **Capabilities, honest:** stop yes, resume `session/load`, images yes, fork no (dimmed), mid-turn messages go into the running turn through `_session/steering` when the CLI advertises it (shown as queued until a step finishes after `injected` or the turn ends well, returned on Stop; no Send now) (IDX-1811; the harness `midTurn: 'steers'`), otherwise held by IDX; a steering request that is refused or answers promptRequired goes as the next prompt, never lost, MCP/skills: OpenCode's own.
- **Past chats (recall), read-only.** `<XDG data>/opencode/opencode.db`, tables `session_v2` (directory, title, parent_id, times) and `session_message` (type user / assistant, JSON data with text / reasoning / tool parts). Opened `readonly`; sub-agent sessions (parent_id set) and unused sessions are skipped.
- **Settings.** Off until switched on (Settings > Agents and accounts > OpenCode), then the path field. Defaults and reset like the other CLIs.
- **Marks.** A plain frame mark drawn by IDX in the foreground ink; no vendor colour.

- **Known gap:** the diff of an edit arrives only in the permission request, not in the completed tool update, so the end-of-turn summary lists no changed files for OpenCode (the approval card shows the diff).

## Not verified
- A real send through a **paid provider** (no key was used; free models only). The no-key error text is assumed.
- A second prompt while a turn runs; `session/load` on the real CLI; fork (OpenCode lists `fork`, IDX does not use it).
- Whether `OPENCODE_CONFIG_CONTENT` also overrides a user's explicit `permission` rules for other tools (only bash and edit were tried).
- Reasoning effort over ACP (`effort` option present; set call not tried).
