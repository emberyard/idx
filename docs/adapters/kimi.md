# Kimi Code adapter (IDX-969)

Kimi Code (Moonshot, `kimi`) is the first CLI on the shared ACP harness base (`packages/acp/src/harness/`, guide in [README.md](README.md)). Driver = `AcpHarnessDriver` + `KIMI_HARNESS` (`packages/adapter-kimi/src/kimi-config.ts`). Tags: **C** captured on kimi 0.20.1 (5 Nov 2026, fixtures in `packages/adapter-kimi/src/fixtures/`), **H** from `kimi --help`, **D** vendor docs, **U** unverified. Kimi is MIT licensed (github.com/MoonshotAI/kimi-code); the older `kimi-cli` is archived.

## Facts

| Topic | Fact | Tag |
|---|---|---|
| Start | `kimi acp` (stdio, newline JSON-RPC). Installer puts the binary in `~/.kimi-code/bin/kimi` (not on PATH by default on this Mac); `IDX_KIMI_PATH`, the Settings path, the login-shell PATH and that folder are searched. | C, H |
| `initialize` | `protocolVersion 1`, `agentCapabilities {loadSession: true, promptCapabilities {image, embeddedContext}, mcpCapabilities {http, sse}, sessionCapabilities {list, resume}}`, `authMethods [{id: "login", type: "terminal", args ["--login"]}]`, `agentInfo {name "Kimi Code CLI", version}`. | C |
| Auth | Signed in with a provider key in `config.toml` or a saved login, `session/new` works with no `authenticate`. IDX never sends `authenticate` and never runs `kimi login` (a device-code flow). No status command: IDX checks that a login file or a provider key is present (presence only, never read). | C, H |
| `session/new` | `{sessionId: "session_<uuid>", configOptions: [model, thinking, mode]}`, then `available_commands_update`. **No `models` or `modes` block**: all three are `select` options. Model ids are `provider/model` (`moonshot-ai/kimi-k2.7-code-highspeed`). | C |
| Switch model / thinking / mode | `session/set_config_option {sessionId, configId, value}` answers the full `configOptions` and also sends a `config_option_update`. Not tried: `session/set_model`, `session/set_mode`. | C |
| Modes | `default` (manual approvals), `plan` (read-only, no tools), `auto` (approves safe operations), `yolo` (approves everything). | C |
| Updates | `agent_thought_chunk`, `agent_message_chunk`, `tool_call` (title `Bash`, kind `execute`, status pending), `tool_call_update` (arguments streamed as text, then `title "Running: pwd"`, `rawInput`, then `completed` / `failed` with `rawOutput`), `available_commands_update`, `config_option_update`. No `plan`, no `usage_update`. | C |
| Permission | `session/request_permission` with options `approve_once` (allow_once), `approve_always` (allow_always, "for this session"), `reject` (reject_once). The `toolCall` is thin: id, title, one text line. **No `kind`** (it came on the earlier `tool_call`) and **no command** (`title` is `Bash` until a later `tool_call_update` sends `rawInput.command`). IDX does not treat that title as the command, and does not remember "always allow Bash". The real command updates the step; in Bypass IDX still runs the placeholder (it does not ask) and reports a destructive command with the usual Bypass notice. OpenCode's first `shell` call (cwd only) and any later CLI with the same shape take the same path. | C |
| Usage | The prompt result is `{stopReason}` only; no tokens, cost or context in any ACP frame, and none in `kimi -p ... --output-format stream-json` (`{"role":"assistant",...}` then a `session.resume_hint` line). The session's own log has them: `~/.kimi-code/sessions/wd_*/<session id>/agents/main/wire.jsonl`, one `usage.record` per model call (`inputOther`, `output`, `inputCacheRead`, `inputCacheCreation`, scope `turn`). IDX reads it after the turn (read-only). | C |
| Cost, plan limit | Not reported anywhere. IDX estimates nothing (no price table kept) and the Usage page says "No plan limit from this CLI". | C |
| Context window | `max_context_size` per model in `config.toml` (262144 for the four listed models); used for the context meter. | C |
| Empty turn | After `set_config_option thinking=off` the next prompt ended `end_turn` with no chunk at all (one run; the same prompt without that call streamed normally). IDX shows "Kimi sent an empty reply". Cause unknown. | C |
| Mid-turn prompt | Not captured. IDX holds the second message until the turn ends (the cautious value). | U |
| Cancel | `session/cancel` notification is assumed to end the turn `cancelled` like other ACP agents; the fake does so. Not run against the real CLI. | U |
| Resume | `loadSession: true`: `session/load {sessionId, cwd, mcpServers}`. Not run against the real CLI (the probe sessions the capture made are in Kimi's store). Terminal resume: `kimi --session <id>` (`--help`); the CLI itself prints `kimi -r <id>`. | H, U |
| Sessions on disk | `~/.kimi-code/session_index.jsonl` (sessionId, sessionDir, workDir), `<sessionDir>/state.json` (createdAt, updatedAt, title, lastPrompt), `agents/main/wire.jsonl` (prompts in `context.append_message`, answers in `content.part` events). Titles can carry invisible tag characters (stripped). IDX reads them for Past chats and "started elsewhere" (read-only). | C |

## How it maps onto IDX

| IDX | Kimi |
|---|---|
| Ask first | Kimi `default`; every request reaches IDX's card. |
| Accept edits | Kimi `default`; IDX answers edit requests `approve_once` itself (kind taken from the earlier `tool_call`). |
| Plan | Kimi `plan`, switched live. |
| Auto | Kimi `auto`, switched live. |
| Bypass | Kimi stays in `default`; IDX answers every request except the Bypass held list. Kimi's `yolo` is not used (it would skip IDX). |
| Don't ask | No equivalent: listed dimmed with the reason; a chat that holds it behaves as Ask. |
| Always on a card | Kept by IDX for the chat; Kimi is answered `approve_once`. |
| Stop | `session/cancel`. |
| Model | The four ids Kimi lists, as `provider/model`; picking sends `set_config_option`. |
| Thinking | Kimi's own on/off select (no effort levels). Kept on: tried again on 0.20.1 (21 Nov 2026, IDX-1269), `thinking=off` then "Reply with the single word ok." ended `end_turn` with no chunk at all, while `thinking=on` streamed thought chunks and "ok". The composer shows the effort chip dimmed with that reason. |
| Context meter | On (IDX-1269): the total from the `usage.record` lines of the session's `wire.jsonl` after each turn (`kimi-usage.ts`), window from `config.toml` `max_context_size`. |
| Fork, rewind, fast mode, output style | Dimmed with the reason (Claude only). |
| Terminal chat | Not offered (`TERMINAL_START_CLIS.kimi = false`). |

## Switch

Off until the user turns it on: Settings > Agents and accounts > Kimi Code (`kimiEnabled`). The "Kimi (your setup)" account is made then and listed; with the switch off the account is hidden (existing chats keep working). The path is `kimiPath`. Real-host check: `pnpm live:kimi` (fake CLI). Fake: `scripts/live/fake-kimi.mjs`; it rejects a `session/new` without `cwd` and `mcpServers`, a malformed prompt block, an unknown config option or value, and any unknown method.
