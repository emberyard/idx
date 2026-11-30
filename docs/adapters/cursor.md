# Cursor adapter (IDX-459)

Design note. Sources read 23 Oct 2026: cursor.com/docs/cli/acp, /docs/cli/reference/parameters, /docs/cli/reference/authentication, /docs/cli/headless, /docs/models-and-pricing, /help/models-and-usage/available-models; the shipped bundle of `cursor-agent 2026.01.23-916f423` (read, not changed); live `--version`, `status`, `acp` `initialize`, `session/new` and `session/set_mode` on this Mac, signed out and signed in (captures by the coordinator, 23 Oct 2026). **No real prompt has been captured yet** (streaming, tool calls, permission requests, usage): those rows stay S/D/U until Rahul's real chat test. Tags: **L** live, **S** read in the shipped source, **D** vendor docs, **U** unverified. **C** = verified by capture (coordinator captures of 24 Oct 2026, `cursor-agent 2026.10.22-27dcf5f`, fixtures in `packages/adapter-cursor/src/fixtures/`); **H** = from `cursor-agent --help` / `models` output (2026.10.22), not exercised in a chat. Every fact below names the CLI build it was seen on.

## Decision: ACP, one long-lived `cursor-agent acp` process per chat

| Option | Verdict |
|---|---|
| `acp` (JSON-RPC 2.0, newline-delimited, stdio) | **Chosen.** Same shape as `adapter-gemini`: one process per chat, `session/prompt`, `session/cancel`, `session/request_permission`. Idle/working/needs-you come from turn start, turn end and permission requests, never from screen parsing. |
| `-p --output-format stream-json --stream-partial-output` per turn | Rejected for chat. One process per message, no permission requests (it proposes only without `--force`, writes everything with it), no cancel except kill. Kept as a fallback idea only. |

Generic ACP code is its own package, `@idx/acp` (connection with an agent label, wire types). `adapter-gemini` still has its own copy; moving it (and Grok, IDX-458) onto `@idx/acp` is a follow-up, not done here to avoid touching files the Grok branch edits.

## Facts

| Topic | Fact | Tag |
|---|---|---|
| Binary | `cursor-agent` and `agent` (docs say `agent`). **On this Mac `agent` is Grok Build's** (`~/.local/bin/agent` -> `~/.grok/bin/agent`, `--version` = `grok 1.0.67`). IDX searches `cursor-agent` first and accepts `agent` only if `--version` is a Cursor build id (`YYYY.MM.DD-hash`). | L |
| Versions | PATH has `cursor-agent 2026.01.23-916f423` (Jan 2026, older than the docs). The Cursor app ships a newer `2026.10.22-27dcf5f` under `~/Library/Application Support/Cursor/User/globalStorage/anysphere.cursor-agent-worker/agent-cli`. IDX shows the detected version (Settings account status, failure messages) and, on an unexplained failure, says to run `cursor-agent update` itself. **IDX never updates the CLI and never uses the app's copy.** | L |
| Start | `cursor-agent [root flags] acp`. Root flags go before `acp`. | D, S |
| `initialize` | `{protocolVersion:1, agentCapabilities:{loadSession:false, promptCapabilities:{image:true}}, authMethods:[{id:"cursor_login"}]}`; no `agentInfo`. | L |
| Auth | Logged-in CLI (signed in: `session/new` works with no `authenticate`), `CURSOR_API_KEY` or `CURSOR_AUTH_TOKEN` are authenticated at start-up. `authenticate{cursor_login}` **opens a browser login when nothing is stored**, so IDX never sends it. Signed out, `session/new` answers `-32000 "Authentication required"` with the hint in `data.message`. | L, S |
| `status` | Signed out prints `Not logged in` after spinner escape codes. Signed-in text and `status --format json` (docs) are not captured / not in this build. | L, U |
| `session/new` (2026.01.23) | Signed in: `{sessionId, modes:{currentModeId:"default", availableModes:[{id,name}…]}}`, then `available_commands_update` (`copy-request-id`). **The "modes" are the models**; the first is `default`, named `auto` (Cursor's router). `session/set_mode{modeId:"composer-2.5"}` answers `{}` (after re-sending the commands update) and works. | L |
| `session/new` (2026.10.22) | `{sessionId, modes:{currentModeId:"agent", availableModes:[agent, plan, ask]}, configOptions:[{id:"mode",category:"mode",…},{id:"model",category:"model",currentValue,options:[…]}], models:{currentModelId:"composer-2.5[fast=true]", availableModels:[{modelId,name}×46]}}`. Modes are real modes now; models are a separate block. The router row is `default[]` (name `Auto`). Model ids carry options: `grok-4.7[context=256k,reasoning_effort=high,fast=true]`, `claude-opus-5[thinking=true,context=300k,effort=high,fast=false]`, `kimi-k3[reasoning=max]`, `gemini-3.1-pro[]`. Option keys seen: `context`, `effort` / `reasoning_effort` / `reasoning`, `fast`, `thinking`. `initialize` now answers `loadSession:true` and `sessionCapabilities.list`. | C |
| `session/set_mode` (2026.10.22) | Takes `agent` / `plan` / `ask` only. A model id fails: `-32603 Internal error`, `data.details` = "Invalid mode ID: composer-2.5. Valid modes: agent, plan, ask". This is why the 2026.01.23 call can never switch a model on this build. | C |
| Switching the model (2026.10.22) | **Not proven on Cursor.** `configOptions` advertises a `model` select whose option values equal the `availableModels` ids, and Grok Build's capture (`session/set_config_option {configId:"model", value}`) proves that call on a sibling ACP agent. IDX tries `session/set_config_option` first, then `session/set_model` (the ACP `models` call), and counts a way only when it answers without error and, if the answer lists the select, that shows the wanted id. If neither works the pick is refused out loud and the running model is kept. Starting is never blocked by this: when Cursor already runs an included model (it does by default) no switch call is made. | U |
| Second prompt mid-turn (2026.10.22) | Cancels the running turn (`stopReason: cancelled`) and then runs: confirms IDX's host-side hold. | C |
| Models | 2026.01.23, ids seen signed in: `composer-2.5[-fast]`, `cursor-grok-4.5-high[-fast]`, `cursor-grok-4.6-*`, `grok-4.7-*` (included); `gpt-*`, `claude-*`, `gemini-*` (billed per token). Fixture: `packages/adapter-cursor/src/fixtures/cursor-2026.01.23-signed-in-acp.jsonl` (first 89 entries; the capture cut the line at 6000 characters). 2026.10.22 (capture): 46 rows, included by name: `grok-4.7`, `grok-4.6`, `composer-2.5`, `grok-4.5`; billed: `claude-*`, `gpt-*`, `gemini-*`, `kimi-*`, `glm-*`, `muse-*`. Fixture `cursor-2026.10.22-session-new.json`. | L, C |
| `cursor-agent models` | 2026.10.22 prints `Available models`, a blank line, then `id - Name` lines (`auto - Auto (default)`, `composer-2.5 - Composer 2.5 (current)`, `cursor-grok-4.5-high - Grok 4.5`, …) with the OLD style ids (no option suffix), some names ending in zero-width marks. `--model` accepts these and quoted bracket overrides (`--help`). A list command: no prompt, no spend. | H |
| Modes (2026.10.22) | `--mode` takes `plan` / `ask` (`--help`). | H |
| Session updates | This build sends only `agent_message_chunk`, `tool_call`, `tool_call_update`, `available_commands_update`. No thought chunks, no plan, no usage/tokens. Newer docs add `cursor/*` extension methods (`create_plan`, `ask_question`, `update_todos`, `task`, `generate_image`). IDX-949: `cursor/ask_question` now shows as a question card and is answered with option ids (response shape from cursor.com/docs/cli/acp, 5 Nov 2026; not yet seen live). | S, D |
| Permissions | `session/request_permission`, options `allow-once`/`allow-always`/`reject-once` (kinds `allow_once`, `allow_always`, `reject_once`). `allow-always` writes the user's Cursor allowlist. Unanswered = the tool blocks. | S, D |
| `--force`/`--yolo` | Print mode: without it changes are only proposed. In `acp`: auto-approves unless a team admin disabled run-everything. | D, S |
| Resume | `loadSession:false`, so no `session/load`. `--resume <chatId>` before `acp` loads that chat's store; for a new chat the chat id is the first session id. | S |
| Mid-turn input | A second `session/prompt` cancels the running one (same as Gemini): IDX holds the message until the turn ends. | S |
| Reported errors | A blocked account (sign in, upgrade, payment, settings) arrives as ordinary reply text with `end_turn`. | S |

## Plan usage (IDX-747, 31 Oct 2026, cursor-agent 2026.10.22-27dcf5f)

`cursor-agent` has no usage command. Ticket 795 reads `accessToken` from `~/.cursor/auth.json` (older cursor-agent) or, when that file is missing, the macOS Keychain item `cursor-access-token` / account `cursor-user` (cursor-agent 2026.10.22 keeps its sign-in only there). The Keychain is read whenever Settings > Agents and accounts > Cursor > "Read plan usage" is on (the default), with a 5 s timeout. It then asks `https://cursor.com/api/usage-summary` and, for a unified plan or a summary whose percents are all zero, POSTs `https://cursor.com/api/dashboard/get-current-period-usage` (a read). Pools are Plan, Cursor Models, Other Models (only when reported) and On-demand (only when enabled). Fixtures: the public unified-ultra shapes plus the 21 Nov 2026 live shapes (values replaced); this repo's tests do not call cursor.com.

IDX-1263 (21 Nov 2026, live on the owner's Mac, same calls as Orca 1.4.263 `out/main/index.js`):
- The cookie must be `WorkosCursorSessionToken=<url-encoded JWT sub>%3A%3A<JWT>`. The bare token gets 401 `not_authenticated`.
- The POST needs `Origin: https://cursor.com` and `Referer: https://cursor.com/dashboard`; without them it is 403 `Invalid origin for state-changing request`.
- The current-period reply gives `billingCycleStart/End` as epoch-millisecond strings and may leave out `apiPercentUsed`; its cycle is 7 days.

## How it maps onto IDX

| IDX | Cursor |
|---|---|
| Ask | IDX shows an approval card for every `request_permission`. |
| Accept edits | IDX answers edit/delete/move requests `allow-once` itself; others ask. |
| Bypass | Every request goes to the host, which answers `allow-once` except the Bypass held list (IDX-739: publish, spend, force-push to main, deletes outside the project, sudo, …, shown as a card). `--force` is never passed, so the mode switches live and Cursor's allowlist is untouched. |
| Plan | Launch flag `--mode plan` (read-only). 2026.10.22: switches live with `session/set_mode plan` / `agent` (ids named valid by the captured error). 2026.01.23 has no modes: the status line says a new chat is needed. Cursor's `ask` mode (Q&A, read-only) is reported by `supportedModes()` but has no IDX mode yet (U: follow-up). |
| Auto | IDX-711: Cursor's Smart Auto, the root flag `--auto-review` before `acp` (`cursor-agent --help` 2026.10.22: "a server classifier auto-runs safe tool calls and prompts for the rest"; `--auto-review acp` parses and exits 0 on EOF, an unknown flag exits 1). A launch flag: switching a running chat says it applies the next time its process starts. IDX answers nothing by itself in Auto. Whether ACP then sends `request_permission` only for the calls the classifier holds: U (no real Auto chat run yet). |
| Don't ask | No equivalent. IDX-562: the Mode menu lists it dimmed with the reason (`CURSOR_CLI.modes[..].detail`); it cannot be picked. A chat that somehow holds it behaves as Ask, with a status note (never more permissive). |
| Mode menu (IDX-562) | `cursorPermissionModes(reported)` in `config.ts`: Ask first, Accept edits and Bypass always (IDX answers Cursor's `session/request_permission`, no CLI support needed, live on a running chat because the driver reads its mode per request); Plan when Cursor reports `plan` or reports no modes. Cursor reports its OWN ids (`agent` / `plan` / `ask`), not IDX's, so the old Gemini filter (`geminiPermissionModes`, which matches Gemini ids) hid Bypass and Accept edits. Shift+Tab cycles the same list. Not offered: Cursor's `ask` (Q&A) mode. `--force` is still never passed. |
| "Always" on a card | Remembered by IDX for the chat; Cursor is answered `allow-once`. |
| Stop | `session/cancel`; the turn ends `cancelled` -> idle. |
| Resume | `--resume <providerSessionId>`; no fork. |
| Chat \| Terminal (IDX-468) | Header switch as for Claude; the terminal runs `cursor-agent --resume <chat id>` (+ `--mode plan` for Plan; never `--force`, so the terminal asks like Ask). The chat's `acp` process is stopped first. See the section below. |
| Status dot | idle / working / needs_you (a card is open) / done / error, as for Gemini. |
| Missing binary | `CursorNotFound` with the install hint (cursor.com/docs/cli/installation). IDX never runs the installer. |
| Not signed in | "Run `cursor-agent login` in a terminal, then send again." IDX never logs in. |
| Files changed | `fileWillChange` is emitted when an edit tool starts (Cursor writes files itself), so turn snapshots see the old content. |

## Models and plan caveat (constants: `CURSOR_CLI` in `packages/protocol/src/config.ts`)

Grok and Composer draw on the included Cursor Models pool; Claude, GPT, Gemini and the rest bill per token from a prepaid balance (D). Cursor publishes no CLI ids, so a model counts as included when its **name** (the id without its `[..]` options, or the listed name) **starts with `composer` or contains `grok`** (`includedModelPatterns`; the real Grok ids are `cursor-grok-4.5-*` and `grok-4.7-*`). The router row (`default` / `auto`, and `default[]` on 2026.10.22) is never included and never listed in the picker. Among included models the plain one wins over its fast twin (`-fast` suffix on 2026.01.23, `fast=true` on 2026.10.22). The id Cursor listed is kept whole (option suffix included) for the switch call and for `--model`; the options are only parsed to show them (`256k context · high effort · fast · thinking`) beside the name.

- 2026.01.23: a new session starts on the router row, so right after `session/new` IDX switches to the preferred included model (Composer, then Grok) with `session/set_mode`, before any prompt, and the status line says so. 2026.10.22 starts on `composer-2.5[fast=true]` (included): nothing is switched. If a build starts on a billed model or the router, IDX switches as above using the 2026.10.22 call order. The chat's model chip then shows the model that really runs.
- If the account lists no included model, the chat starts but **refuses to send** ("Pick one in the model menu"). A terminal-first chat says the same and appends what Cursor does list, billed ones marked `(billed)` (IDX-515). A terminal start fails with the shared failure screen (kind `no-model`, ticket 531): the reason in plain words, an inline model picker, and the exits Retry · Switch to Chat · Choose another CLI · Back · Copy details.
- A model the user picks on purpose is applied; the status line warns it bills per token. The model menu has two groups, "Included in your plan" and "Billed per token" (billed rows tagged). The first row reads "Auto · included" (IDX-470: only while an included model is listed, else plain "Auto"); Auto never lets Cursor's router pick.
- If a CLI reports no model list, IDX cannot check: status says "Cursor did not report which model it runs" (U; not the case on 2026.01.23).

## IDX-515: "Cursor listed no included model" on a new terminal chat (cursor-agent 2026.10.22)

| Question | Answer | Tag |
|---|---|---|
| Does the classifier choke on `[..]` suffixes? | No. The old patterns (`^composer`, `grok`) match `composer-2.5[fast=true]`; the real capture classifies as 4 included rows and 41 billed. Hardened anyway (match on the name, `default[]` is the router). | C |
| Does the ACP chat fail on this build? | No. `models.availableModels` was already read and the build starts on an included model, so no switch call is made. | C + test |
| What failed? | A new TERMINAL chat (`freshCursorModel`) reads the account's remembered model list. Only a running ACP chat's picker query wrote it, and `captureModels` skipped Cursor. A Cursor account that never ran an ACP chat had no list, so every new terminal chat hit `noIncludedModel`. Measured on Rahul's Mac: `~/Library/Application Support/IDX/accounts/account-meta.json` holds lists for Claude, Gemini and Grok and none for Cursor. | M (read-only) |
| Fix | A Cursor chat now records its list and modes on the account at start; a terminal-first chat with no list asks `cursor-agent models` (list command) once and remembers the answer; the failure names what Cursor lists. | tests |

The 2026.01.23 call (`session/set_mode` with a model id) does fail on 2026.10.22 (capture above); IDX used it only for the old shape.

## Processes and secrets

The Cursor app runs its own `cursor-agent … worker start` processes with an API key on the command line. IDX never reads, copies or logs process command lines for Cursor: it tracks only the process groups it started itself (by pid), the registry logs `kind:pid` only, and the version check logs the binary name only (test: `apps/host/test/cursor-no-argv.test.ts`). IDX never reads `~/.cursor`.

## Real vs fake

The fake (`scripts/live/fake-cursor-acp.mjs`) speaks both shapes (`FAKE_CURSOR_SHAPE=new` is the 2026.10.22 capture: its 46 model rows, modes, `configOptions`; `session/set_mode` REJECTS a model id with the captured error; which model call works is `FAKE_CURSOR_SWITCH`; it also answers `models`). For the old shape it copies the captured bytes: `--version`, `status` (signed out), the `initialize` result, the signed-out `session/new` error, the signed-in model ids and names, the router default and the `set_mode` behaviour (fixtures in `packages/adapter-cursor/src/fixtures/`, session ids and paths scrubbed). Still **not captured live**: streaming text, tool calls, permission requests, usage, `--resume`, signed-in `status` text. Those follow the shipped source and the docs until Rahul's real chat test.

## Chat | Terminal (IDX-468)

| Topic | Fact | Tag |
|---|---|---|
| Resume | `cursor-agent --resume [chatId]` (`--help` 2026.01.23; subcommands `ls`, `resume` = latest, `create-chat`). The ACP session id of a new chat IS the chat id: the bundle creates the session as `randomUUID()` and keeps the chat in `<cursor config>/chats/<md5 of process.cwd()>/<id>/store.db`; with `--resume <id>` the store dir is `<id>` and the ACP session id is a fresh random one (so IDX keeps the FIRST session id as the chat id). The TUI and `acp` both read `resumeChatId` from the same option | S |
| Same folder | The store path hashes the process folder, so the terminal runs in the project folder, as the ACP process does | S |
| One writer | The chat's `cursor-agent acp` process is stopped before the terminal starts (SQLite WAL store, two writers would clash); Return to chat closes the terminal; the next send is `--resume <id> acp` again | tested with the fake CLI |
| Read-back | **Not possible without reading `~/.cursor`** (a SQLite blob store IDX does not read and whose format is not documented). One "Updated from terminal" marker says the turns are not shown here. Cursor remembers them | gap |
| Verified live (print-mode resume) | 23 Oct 2026, cursor-agent 2026.01.23: an ACP session (session/new, `session/set_mode composer-2.5`, one prompt "Remember the word PINEAPPLE") ended `end_turn` with `agent_message_chunk` "OK"; then `cursor-agent --resume <that ACP sessionId> --model composer-2.5 -p "What word did I ask you to remember?"` in the same directory answered PINEAPPLE. So the ACP session id is the resumable chat id. The interactive TUI itself was not opened | L |
| `--model` and usage | `--model composer-2.5` works on the CLI. The ACP prompt result has no usage field (confirms the 'no usage' row above) | L |

## New chat in terminal (ticket 476)

| Topic | Fact | Tag |
|---|---|---|
| Fresh TUI | `cursor-agent --model <included model> [--mode plan] [--force]` in the project folder, no id (no flag picks it). Model: the chat's pick, else `pickIncludedModel` of the account's remembered list, else the start is refused (never a billed model on IDX's own initiative). `--force` only for Bypass | S (cursor.com/docs/cli/reference/parameters) |
| Chat id | Read from the NAMES under `<config>/chats/<md5 cwd>/` after the start (one new uuid; two = ambiguous = not guessed). That folder did NOT exist after `create-chat` or after the trust screen: it appears only after content, so the id can take a while (give-up 120 s, then the chat reopens as a new conversation, with a note) | L / U |
| `create-chat` | `cursor-agent create-chat` prints a bare UUID (real capture, 23 Oct 2026). Whether the TUI accepts it as `--resume <that id>` for a brand new chat is UNVERIFIED (print mode stops at the trust screen in an untrusted folder, so it could not be tried). Not used; a candidate to replace the folder-name read | L / U |
| Trust screen | In an untrusted folder: "Workspace Trust Required ... Do you trust the contents of this directory? ▶ [a] Trust this workspace / [q] Quit". IDX never answers it: the chat reads Needs you until the user types. (ACP `session/new` does not stop at it; `-p` does.) | L |
| Reopen | `--resume <id> --model <included> [flags]` | tested with the fake |

## IDX-532: model list before the first message (promptless probe)

A brand-new Cursor chat shows the real model list at once. How: `probeCursorCatalog` (`packages/adapter-cursor/src/cursor-probe.ts`) starts `cursor-agent acp`, sends `initialize` and `session/new` in an empty folder under the data root (`cursor-probe`), reads `models.availableModels` and `modes.availableModes` (C, 2026.10.22, `captures/cursor-acp-session-new-2026.10.22.json`; the 2026.01.23 shape is read too), then kills the process group by its own handle. It never sends `session/prompt`, `authenticate`, a model switch, never touches a project folder, never signs in.

| Part | Behaviour |
|---|---|
| When | At host start for an account with no list, a list older than `ACCOUNTS.usage.modelsTtlMs` (6 h), or one taken with another CLI version; and on the first `account.models` call when nothing is remembered (the menu shows "Loading models…" while it waits). |
| Skipped | CLI missing or signed out (`cursor.check: not found / signed out`): nothing is started; the reason is the menu text. |
| Cache | The account's `models` entry (`account-meta.json`) with `at` and `cliVersion`. A running chat also refreshes it. |
| Menu | The remembered list shows at once. Older than the time-to-live or another CLI version: marked `stale` ("List from 3h ago, may be out of date") and a background probe starts. While it runs: `refreshing` ("Refreshing…"), the open menu asks again every `MODELS.refreshPollMs` (max `MODELS.refreshPollMax`). A failed refresh keeps the old list, says why, and is not retried for `MODELS.probeRetryMs`. |
| Empty | "No models listed" only when the CLI answered and truly lists none. A failed probe with no list shows its reason (not signed in, CLI missing, timeout). |

Evidence: the 2026.10.22 capture: `session/new` returns 46 models and the agent / plan / ask modes with no prompt. Tests: `cursor-probe.test.ts` (fake CLI: no prompt, process gone, signed out, timeout), `apps/host/test/accounts-agent-models.test.ts`, `apps/renderer/src/composer/agentModels.test.tsx`, `live:cursor`.
