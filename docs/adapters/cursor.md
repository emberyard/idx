# Cursor adapter (IDX-459)

Design note. Sources read 23 Oct 2026: cursor.com/docs/cli/acp, /docs/cli/reference/parameters, /docs/cli/reference/authentication, /docs/cli/headless, /docs/models-and-pricing, /help/models-and-usage/available-models; the shipped bundle of `cursor-agent 2026.01.23-916f423` (read, not changed); live `--version`, `status`, `acp` `initialize`, `session/new` and `session/set_mode` on this Mac, signed out and signed in (captures by the coordinator, 23 Oct 2026). **No real prompt has been captured yet** (streaming, tool calls, permission requests, usage): those rows stay S/D/U until Rahul's real chat test. Tags: **L** live, **S** read in the shipped source, **D** vendor docs, **U** unverified.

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
| `session/new` | Signed in: `{sessionId, modes:{currentModeId:"default", availableModes:[{id,name}…]}}`, then `available_commands_update` (`copy-request-id`). **The "modes" are the models**; the first is `default`, named `auto` (Cursor's router). `session/set_mode{modeId:"composer-2.5"}` answers `{}` (after re-sending the commands update) and works. Docs describe modes `agent`/`plan`/`ask`; IDX reads both shapes (`classifySetup`). | L, D |
| Models | Real ids seen (signed in): `composer-2.5[-fast]`, `cursor-grok-4.5-high[-fast]`, `cursor-grok-4.6-*`, `grok-4.7-*` (included); `gpt-*`, `claude-*`, `gemini-*` (billed per token). Fixture: `packages/adapter-cursor/src/fixtures/cursor-2026.01.23-signed-in-acp.jsonl` (first 89 entries; the capture cut the line at 6000 characters). | L |
| Session updates | This build sends only `agent_message_chunk`, `tool_call`, `tool_call_update`, `available_commands_update`. No thought chunks, no plan, no usage/tokens. Newer docs add `cursor/*` extension methods (`create_plan`, `ask_question`, `update_todos`, `task`, `generate_image`). | S, D |
| Permissions | `session/request_permission`, options `allow-once`/`allow-always`/`reject-once` (kinds `allow_once`, `allow_always`, `reject_once`). `allow-always` writes the user's Cursor allowlist. Unanswered = the tool blocks. | S, D |
| `--force`/`--yolo` | Print mode: without it changes are only proposed. In `acp`: auto-approves unless a team admin disabled run-everything. | D, S |
| Resume | `loadSession:false`, so no `session/load`. `--resume <chatId>` before `acp` loads that chat's store; for a new chat the chat id is the first session id. | S |
| Mid-turn input | A second `session/prompt` cancels the running one (same as Gemini): IDX holds the message until the turn ends. | S |
| Reported errors | A blocked account (sign in, upgrade, payment, settings) arrives as ordinary reply text with `end_turn`. | S |

## How it maps onto IDX

| IDX | Cursor |
|---|---|
| Ask | IDX shows an approval card for every `request_permission`. |
| Accept edits | IDX answers edit/delete/move requests `allow-once` itself; others ask. |
| Bypass | IDX answers every request `allow-once` itself. `--force` is never passed, so the mode switches live and Cursor's allowlist is untouched. |
| Plan | Launch flag `--mode plan` (read-only). Cannot change on a running chat: the status line says so. |
| Auto, Don't ask | No equivalent: behave as Ask, with a status note (never more permissive). |
| "Always" on a card | Remembered by IDX for the chat; Cursor is answered `allow-once`. |
| Stop | `session/cancel`; the turn ends `cancelled` -> idle. |
| Resume | `--resume <providerSessionId>`; no fork. |
| Chat \| Terminal (IDX-468) | Header switch as for Claude; the terminal runs `cursor-agent --resume <chat id>` (+ `--mode plan` for Plan; never `--force`, so the terminal asks like Ask). The chat's `acp` process is stopped first. See the section below. |
| Status dot | idle / working / needs_you (a card is open) / done / error, as for Gemini. |
| Missing binary | `CursorNotFound` with the install hint (cursor.com/docs/cli/installation). IDX never runs the installer. |
| Not signed in | "Run `cursor-agent login` in a terminal, then send again." IDX never logs in. |
| Files changed | `fileWillChange` is emitted when an edit tool starts (Cursor writes files itself), so turn snapshots see the old content. |

## Models and plan caveat (constants: `CURSOR_CLI` in `packages/protocol/src/config.ts`)

Grok and Composer draw on the included Cursor Models pool; Claude, GPT, Gemini and the rest bill per token from a prepaid balance (D). Cursor publishes no CLI ids, so a model counts as included when its id or name **starts with `composer` or contains `grok`** (`includedModelPatterns`; the real Grok ids are `cursor-grok-4.5-*` and `grok-4.7-*`). The router row (`default`, shown as `auto`) is never included and never listed in the picker. Among included models the plain one wins over its `-fast` twin.

- A new session starts on the router row, so right after `session/new` IDX switches to the preferred included model (Composer, then Grok) with `session/set_mode`, before any prompt, and the status line says so. The chat's model chip then shows the model that really runs.
- If the account lists no included model, the chat starts but **refuses to send**, and a terminal start fails with the shared failure screen (kind `no-model`, ticket 531): the reason in plain words, an inline model picker, and the exits Retry · Switch to Chat · Choose another CLI · Back · Copy details.
- A model the user picks on purpose is applied; the status line warns it bills per token. The model menu has two groups, "Included in your plan" and "Billed per token" (billed rows tagged). The first row reads "Auto · included" (IDX-470: only while an included model is listed, else plain "Auto"); Auto never lets Cursor's router pick.
- If a CLI reports no model list, IDX cannot check: status says "Cursor did not report which model it runs" (U; not the case on 2026.01.23).

## Processes and secrets

The Cursor app runs its own `cursor-agent … worker start` processes with an API key on the command line. IDX never reads, copies or logs process command lines for Cursor: it tracks only the process groups it started itself (by pid), the registry logs `kind:pid` only, and the version check logs the binary name only (test: `apps/host/test/cursor-no-argv.test.ts`). IDX never reads `~/.cursor`.

## Real vs fake

The fake (`scripts/live/fake-cursor-acp.mjs`) copies the captured bytes: `--version`, `status` (signed out), the `initialize` result, the signed-out `session/new` error, the signed-in model ids and names, the router default and the `set_mode` behaviour (fixtures in `packages/adapter-cursor/src/fixtures/`, session ids and paths scrubbed). Still **not captured live**: streaming text, tool calls, permission requests, usage, `--resume`, signed-in `status` text. Those follow the shipped source and the docs until Rahul's real chat test.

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
