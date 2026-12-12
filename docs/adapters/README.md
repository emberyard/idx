# Adapters: one table for the tools the app can run

IDX drives six agent CLIs (the big feature table below covers the first five; Kimi's column is in [kimi.md](kimi.md)). This page is the index and the CLI by feature table. Facts come from `packages/protocol/src/config.ts` (`CLI_FEATURES`, `PERMISSION_MODES`, `GEMINI_CLI`, `GROK_CLI`, `CURSOR_CLI`, `TERMINAL_START`), the adapter notes below and the changelog. Tags: V = read in code or the adapter notes, U = unverified. Last checked against `main` after v0.1.39 plus the two v0.1.40 changes already merged (IDX-473, IDX-476).

| CLI | Driver | Design note |
|---|---|---|
| Claude Code | `packages/adapter-claude`: Agent SDK on your installed `claude` | none here; `docs/DEVELOPING.md` |
| Gemini CLI | `packages/adapter-gemini`: ACP, terminal as fallback | none here; `docs/DEVELOPING.md`, `GEMINI_CLI` in config |
| Antigravity (`agy`) | `packages/adapter-gemini`: chat view by default (IDX-1705), terminal as a per-account choice | none here; `docs/DEVELOPING.md` (Google FAQ checked 13 Dec 2026: wrapping the unmodified harness is permitted) |
| Grok Build | `packages/adapter-grok`: `grok agent --no-leader stdio` over ACP | [grok.md](grok.md) |
| Cursor | `packages/adapter-cursor`: `cursor-agent acp` over ACP (`packages/acp`) | [cursor.md](cursor.md) |
| Codex | `packages/adapter-codex`: `codex app-server` (JSONL JSON-RPC on stdio), own driver; always read-only, every write is an IDX approval | [codex.md](codex.md) |
| Kimi Code | `packages/adapter-kimi`: `kimi acp` over ACP on the shared base (`packages/acp/src/harness/`); off until Settings > Agents and accounts > Kimi Code is on | [kimi.md](kimi.md) |
| OpenCode | `packages/adapter-opencode`: `opencode acp` on the shared ACP harness base | [opencode.md](opencode.md) |
| DeepSeek Harness (`dsh`), preview | `packages/adapter-dsh`: `dsh acp` over ACP on the shared harness base | [deepseek-harness.md](deepseek-harness.md) |
| Coordinator fresh start (CEO, Team Lead) | Claude only: `SessionService.startFresh` clears the provider conversation id and the next message starts a new session. Every other agent keeps its coordinator as it is (no verified way to start a new conversation inside the same chat). | `docs/DEVELOPING.md` "Coordinator memory" |
| Usage ledger (all CLIs) | `apps/host/src/usage` | [usage.md](usage.md): what each CLI reports per turn |

## CLI by feature (as shipped)

| Feature | Claude | Gemini | Antigravity | Grok | Cursor |
|---|---|---|---|---|---|
| Picked with | CLI chip, first in the toolbar (CLI, Model, Effort, Mode, Chat settings); fixed after the first send | same | same | same | same |
| Chat settings chip (ticket 504) | lists CLI, account and plan, model, effort, mode, fast mode, output style, context; changes the first five and fast mode / style in place | same list; fast mode and output style dimmed with the reason | same list in the chat header (no composer); everything the terminal owns says so | same list; fast mode and output style dimmed; the model row quotes the CLI's own description (Fast variant: "Fast variant. 2x the price.") | same list; fast mode and output style dimmed |
| Auto label | model name until resolved, then the model | Auto | none (terminal) | Auto | Auto; "Auto · included" while an included model is listed |
| Model list | the CLI's own | the CLI's list plus custom | in the terminal | from the running CLI; Auto only until it lists them | grouped Included in your plan / Billed per token; billed model asks once per project |
| Latest first (IDX-710) | Newest of each family first, the rest in the same list; a search box filters it | same | none (terminal) | same, plus an Effort row when the model lists levels | same families as `MODEL_MENU.families.cursor`; Billed tag kept; Included then Billed in the one list |
| Effort | per model | dimmed with reason | dimmed with reason | dimmed with reason (levels exist, not settable mid-chat yet) | dimmed with reason |
| Modes (IDX-711: all six listed everywhere, a missing one dimmed with its reason; Auto tagged Caution) | 6 (Ask first, Accept edits, Auto, Don't ask, Plan only, Bypass) | 4; Auto and Don't ask dimmed (Gemini CLI 0.65 has default, auto_edit, plan, yolo) | none in the chat UI; a resumed terminal passes `--mode auto` for Auto (agy 1.4.12) | 5; Don't ask dimmed (only a `grok --permission-mode dontAsk` terminal flag; ACP form unknown) | Ask first, Accept edits, Auto (Smart Auto, `--auto-review` at start), Plan, Bypass; Don't ask dimmed |
| Plan | live | live | none | `session/set_mode plan` (live switch U) | launch flag only; cannot change on a running chat |
| Bypass (IDX-739: one held list for every chat CLI) | native bypassPermissions + IDX PreToolUse callback that answers `ask` for held calls | Gemini `default`, IDX answers every ask | none (terminal: agy decides) | Grok `ask`, IDX answers every request | IDX answers every request; `--force` never passed in a chat |
| Modes done by IDX | Bypass held list (callback) | Bypass | none | Accept edits, Bypass | Ask, Accept edits, Bypass |
| Mode and model on CLI switch | kept if the new CLI supports it, else the safer one, with a one-line note; one memory per CLI | same | same | same | same |
| Resume | yes (`claude --resume`); restart types the note after SessionStart, or by itself when Auto-continue is on | yes: chat view `gemini --acp` then `session/load`; a terminal uses `gemini --resume <uuid>` (0.65.0 `--help` lists latest and an index; the installed resolver also matches a full UUID). A restart does not type into it | in the terminal (`agy --conversation`); a restart only resumes | `session/load` in the chat view; a terminal uses `grok --resume` and is not typed into after a restart | `--resume <chat id>` in the chat view and the terminal; a restart does not type into the terminal |
| Chat \| Terminal switch | yes | yes (print-mode resume not run) | always a terminal | yes (print-mode resume run live) | yes (print-mode resume run live) |
| New chat in terminal (⌥⌘T) | yes, with hooks | chat view only, said on the Start card | always | v0.1.40: real TUI, status from terminal output | v0.1.40: real TUI, status from terminal output |
| Message mid-turn | Send now / Redirect | Send now refused; queued, sent when the turn ends | none | held, sent when the turn ends | held, sent when the turn ends |
| Code Mode (IDX-1540, Labs `claude.code-mode`, Off) | Claude terminal chats only: the terminal sets `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1` on a new start and on every resume of a chat that began in it; Claude Code asks its own question and the app never answers. Chat view: no (the SDK `settings` env route did not add the REPL tool on 2.1.332) | not offered | not offered | not offered | not offered |
| Context meter | yes | "Not reported by Gemini" | none | yes | "Not reported by Cursor" |
| Context map (IDX-537: what fills the window) | yes: the SDK's `/context` data, read when opened | "Not reported by Gemini" (unverified, no source) | none (terminal) | total only; `/context` is advertised but its output is not captured yet | "Not reported by Cursor" (unverified, no source) |
| What the CLI loaded (IDX-239: Details panel) | memory files, hooks, skills, agents, commands (SDK; hooks via the runtime-only `get_hooks_listing`) | slash commands only; memory, hooks, skills, agents "Not reported" (`/memory`, `/extensions`, `/hooks` output not captured) | none (terminal) | slash commands only (`available_commands_update`); the rest "Not reported" | slash commands only; the rest "Not reported" |
| Usage and cost | plan meter; per-turn row in the usage ledger | none (tokens in the ledger) | none (tokens in the ledger, if reported) | tokens and cost; cache and reasoning in the ledger | none reported over ACP (see [usage.md](usage.md)) |
| Fork / rewind | yes | dimmed with reason | none | dimmed with reason | dimmed with reason |
| MCP and skills | yours | yours | yours | lean by default; Settings turns your Claude Code setup on | Cursor's own |
| Working rules (IDX-547) | system prompt (SDK `appendSystemPrompt`, every launch) | hidden first-message block (no file-free channel: `GEMINI_SYSTEM_MD` replaces the whole prompt) | hidden first-message line (no documented channel) | hidden first-message block (`--rules` is a `grok` flag, not a `grok agent stdio` one) | hidden first-message block (no `session/new` field; `.cursor/rules` is a file in the project) |
| Missing / signed-out notice | inline | inline | card | inline | inline |
| Whose turn it is (ticket 502) | exact in the chat view and in a terminal (hooks): Your turn after a reply, approval, question or error; AI working | exact in the chat view; in a terminal only working / quiet, so a quiet one says Not sure | terminal only: working / quiet, so a quiet one says Not sure | exact in the chat view; in a terminal working / quiet (and an approval screen reads as Your turn) | same as Grok |
| End-of-turn summary card (IDX-402) | files (+/-), failed steps, jobs still running | files and failed steps | files and failed steps | files and failed steps (no worker events yet, so nothing "still running") | failed steps only unless Cursor sent a diff |
| Mark on chat lists | a small mark on every row, except for the CLI of your default account (`ui/CliMark.tsx`) | same | same | same | same |

Notes on cells: whose turn it is comes from `TURN.signal` / `TURN.cli` in config.ts (one sentence per CLI and cause) and `store/turn.ts`; the "Chat | Terminal" and ⌥⌘T cells come from `docs/adapters/grok.md`, `cursor.md` and the changelog; Fork is from `CLI_FEATURES.claudeOnly`, the mark from `ui/CliMark.tsx`. Not checked this pass: whether the Cursor mode menu lists Auto and Don't ask (U), Gemini print-mode resume (U), the post-reply idle screens of the Grok and Cursor terminals (U, see each note).

## Workers on each agent (IDX-1587)

What a coordinator (Team Lead or CEO) can do with a Worker on each agent. Source: the tests named below and the adapter code; nothing here was run against a real CLI. **Works** = a test on the fake drivers or the fake app shows it; **not offered** = the agent or the app refuses it, with the reason; **not tested** = the code path is the same but no test covers this agent.

Start, note and result (tested on every row): `apps/host/test/worker-agents.test.ts` starts a Worker through the orchestration service over the real session service for each agent, checks that it gets the task, that the Working rules arrive by the agent's channel (`channelFor`), that a note with a picture and a file reaches it, and that its result comes back. A coordinator reaches the same path through `idx_worker_start` only on an agent whose approvals the app controls (`APPROVAL_CONTROL`); DeepSeek Harness, added ACP agents and Antigravity are refused with the reason.

| Agent | Start by `idx_worker_start` | Note while it works | Wait and read (`idx_chat_wait`, `idx_read_chat`) | Pictures and files | Model choice | Effort |
|---|---|---|---|---|---|---|
| Claude | works | read at its next step (`midTurnInput`) | works | works: pictures as pictures (`images.ts`); files as `@` lines | works (list from the CLI; tested on the fake list) | works |
| Codex | works (test on the fake driver; Labs `agents.codex` must be on) | steered into the running turn (`turn/steer`), else the next turn | works | files works; pictures only when the model reports image input, else a notice in the chat | works (same check; not tested on a Codex list) | works (effort-only agent) |
| Gemini | works | held by the app until the turn ends | works | works (pictures as ACP images or `@` refs); an Antigravity account is not a Gemini Worker | works (same check; not tested on a Gemini list) | not offered (no thinking effort setting) |
| Grok | works | queued by Grok itself, read after the turn | works | works | works (same check; not tested on a Grok list) | works |
| Cursor | works | held by the app until the turn ends | works | works | works; a model that bills per token is refused (tested) | not offered |
| Kimi Code | works | held by the app until the turn ends (harness `midTurn: 'cancels'`) | works | works (`images: true`) | works (same check; not tested on a Kimi list) | not offered |
| OpenCode | works | held by the app until the turn ends | works | works (`images: true`) | works (same check; not tested on an OpenCode list) | works (effort-only agent) |
| DeepSeek Harness (preview) | refused: approvals unverified (`APPROVAL_CONTROL.dsh`); the host path itself works (tested) | held by the app until the turn ends | works | files works; pictures not offered (`images: false`, the driver says so in the chat) | not tested | works (effort-only agent) |
| Added ACP agent | refused: approvals unverified | not tested | works | pictures not offered by default (`images: false`) | not tested | not tested |
| Antigravity | refused: not controlled (terminal only; IDX never types into it) | not offered | not offered | not offered | not offered | not offered |

Model choice is tested on the Claude and Cursor fakes (`apps/host/test/cli-bridge.test.ts`, "choosing how a Worker runs"); the check is the same for every agent and reads the list `account.models` holds for that account. Which model ids exist is never written in the app.

## Model lists (IDX-1270)

Model lists come from each agent at run time; the only model facts written down are `MODELS.early`, `MODEL_MENU.families` (Cursor), `PRICE_TABLE` and fallback effort levels in `packages/protocol/src/config.ts`. To refresh: run `pnpm check:models` (asks every installed agent for its list with no prompt, then prints a WARN for each written-down fact that is out of date), fix each WARN from the vendor's own page, and record the date and source next to the row.

## Adding an ACP harness in an hour (IDX-968)

For a CLI that speaks the Agent Client Protocol over stdio (`<cli> acp`). The base is `AcpHarnessDriver` in `packages/acp/src/harness/`; a tool is **a config value, a fake, a capture and a table row**. Grok, Cursor and Gemini keep their own drivers (their tests pin them); new tools start on the base. The first tool on it is Kimi (`packages/adapter-kimi`, [kimi.md](kimi.md)): copy it. OpenCode ([opencode.md](opencode.md)) shows the other shapes: models that arrive in a later `config_option_update`, permission rules handed in by environment (`env`) because the CLI asks nothing by default, and usage read from `usage_update`.

**1. Capture first (10 min, no model call, no sign-in).** Run `<cli> --version`, then a scripted `initialize` + `session/new` in an empty folder (`node scripts/live/acp-capture.mjs <binary> acp` prints the raw lines) and keep the raw lines in `packages/adapter-<cli>/src/fixtures/<cli>-<version>-*.jsonl`. Never send `authenticate` and never start a login. Read three things from it: where the models are (`models` block or a `configOptions` entry with `category: model`), where the modes are, and whether `initialize` says `loadSession: true`. If you may spend a few cents, add one prompt that makes a tool call, and keep the permission request and the `session/update` kinds you saw.

**2. Write the config (20 min).** One file, `packages/adapter-<cli>/src/<cli>-config.ts`, exporting an `AcpHarnessConfig`:

| Field | Say |
|---|---|
| `kind`, `label`, `clientName` | the chat kind, the name in messages (from `<CLI>_CLI.copy.provider`), the name announced in `initialize` |
| `args({ mode, resumeId })` | everything after the binary (`['acp']`; root flags for a mode go before it) |
| `env?` | extra environment (never a secret the user did not set) |
| `timing` | handshake, kill grace, quiet hint (copy Kimi's) |
| `capabilities` | `midTurn` (`cancels` = IDX holds a second message; `queues` = the CLI does), `interrupt`, `resume` (`session/load` \| `flag` \| `none`), `images`, `acceptsContext`. Set each to what the capture showed |
| `models` | `from` (`models-block` \| `config-option` \| `auto`), `switchWith` (`session/set_config_option`, `session/set_model`), `describe?`, `hidden?` |
| `modes` | `via` (`config-option` \| `session/set_mode` \| `none`), `native` (IDX mode to the CLI's mode id), `idxAnswers` (per IDX mode: `none` / `edits` / `all`, who answers permission requests), `unavailable` (modes with no equivalent: one plain line each; they are dimmed with it) |
| `approvals?` | only when the option kinds are not the ACP ones |
| `usage?` | `fromPrompt` / `fromUpdate` read tokens and context from what the CLI sends; `afterTurn` reads them from the CLI's own store when ACP carries none (Kimi); `estimateCostUsd` from a table in shared config. Absent = "Not reported" |
| `copy` | quiet hint, sign-in hint, update hint, `emptyTurn` |
| `classifyError?`, `blockedReply?` | map messages to causes (`not_signed_in`, `network`, `rate_limit`) |

Rule: a flag is `true` only if the capture or the CLI's own docs say so; otherwise write the cautious value and a comment naming what is unverified.

**3. Register the kind (20 min).** `packages/protocol`: add the kind to `SessionDriver['kind']` (driver.ts), the `Provider` / `SessionKind` / `OutsideCli` enums (schemas), a `<CLI>_CLI` block and the `CLI_FEATURES` row in `config.ts`; `apps/host`: a DB migration widening the two `CHECK` lists (copy v24), a `<cli>-cli-service.ts` (find the binary, `--version`; copy the Cursor one), the driver factory in `start-host.ts`, the model-probe in `drivers.ts`. `apps/renderer`: the mark in `ui/CliMark.tsx` and the brand file, the picker row and the Settings switch. Run `tsc`; it lists every `Record<Kind, …>` you missed.

**4. Fake + live check (10 min).** `scripts/live/fake-<cli>.mjs` answers the captured bytes and **rejects wrong shapes** (a `session/new` without `cwd` and `mcpServers` is an error, an unknown method is `-32601`); the driver test compares its `initialize` answer to the fixture byte for byte. Register `live:<cli>` in `scripts/live/suite-map.mjs`.

**5. Docs and fragment (10 min).** `docs/adapters/<cli>.md` (facts with tags: C captured, D docs, U unverified), a row in the table above, a changelog fragment with a headline.

Not yet in the base (add when a tool needs it): `session/list`, terminal methods, tool diffs written by IDX (`fs/*`), elicitation, plan cards.

## Bypass held list (IDX-739)

One classifier (`packages/protocol/src/bypass-policy.ts`, table `BYPASS_HELD` in `config-bypass.ts`) decides for every chat CLI. Held = a normal card that says "Held in Bypass: <reason>"; everything else runs with no card (a quiet "Allowed by Bypass" row for non-trivial ones). Learning: after `BYPASS_HELD.learnAfter` (3) Allows of one learnable kind in a project, one offer row; Yes stores the key in host settings `approvalBypassAllowed` (Settings ▸ Trust and permissions lists it with Ask again and Reset). Never learned: spend, secrets, deletes outside the project, "Always ask" kinds.

| CLI | How it is enforced | Evidence (31 Oct 2026) |
|---|---|---|
| Claude (chat view) | CLI in `bypassPermissions`; an SDK PreToolUse callback (no matcher, in-process, nothing written to settings) answers `ask` for a held call; `ask` reaches `canUseTool`, so the card is IDX's usual one | M: one-word prompt `pwd`, SDK 0.3.302 + CLI 2.1.295, model alias haiku: callback fired with `permission_mode: bypassPermissions`, an awaited 4 s hold held the call, `ask` → `canUseTool` called (the SDK still prints a "canUseTool shadowed" warning). Cost $0.013 (plan). Docs: callback timeout default 600 s; a timed-out PreToolUse callback blocks the call |
| Gemini | ACP session stays in `default`; IDX answers every `session/request_permission` | D: geminicli.com policy engine: default mode asks for write tools and shell, reads allowed; yolo would never reach IDX |
| Grok | ACP session in `ask` (no `_meta.yoloMode`); IDX answers every request | D: docs.x.ai permissions: ask = "Prompt for anything not already allowed"; always-approve skips the request. Not run against the real CLI (no sign-in in agents) |
| Cursor | unchanged transport: IDX answers every request (`approve: 'none'` in Bypass) | M (existing fake with captured bytes) |
| Antigravity, every terminal chat | not enforceable: the CLI decides its own approvals in its TUI | M |

## Working rules delivery (IDX-547)

Verified 24 Oct 2026 against `--help`, the vendors' docs and one tiny capture per CLI in an empty scratch folder (`claude` 2.1.295, `grok` 1.0.67, `cursor-agent` 2026.10.22-27dcf5f, `gemini` 0.64.0, `agy` 1.3.5). Only Claude Code has a native, file-free channel on the transport IDX uses; the rest take the pack once, hidden, ahead of the first message (`SendInput.context`). The pack is a request to the model: it can be ignored, and IDX does not check that it was followed. Rule texts live in `WORKING_RULES` (`config.ts`).

## Rules every adapter follows

- Never sign in for the user, never run a real CLI in tests: fakes live in `scripts/live/fake-*.mjs`.
- Nothing is written into the CLI's own config folders (`~/.grok`, `~/.cursor`) by IDX.
- Status of a terminal chat without hooks comes from the terminal's output and says so on hover.
- Live checks per CLI: `live:agy`, `live:grok`, `live:cursor`, `live:termstart`, `live:switchcarry`, `live:terminals`; the full list is in `docs/DEVELOPING.md`.

## Correct course (IDX-507, Labs `chats.correct-course`, Limited)

One composer action for every chat CLI (`packages/protocol/src/config-correct-course.ts`): `composeBrief` turns the typed text into "Correction from the user… / Stop: … / Instead: …" (rules only), `correctionPlan(kind)` picks the strongest SAFE method, never Redirect: Claude `now` (Send now: read in the same turn, a running tool moves to the background), Grok `queue` (its own queue; ACP steer/interject is unverified, see grok.md), Gemini and Cursor `queue` (held by IDX, sent when the turn ends), Antigravity not offered (terminal only, IDX never types into it). `CorrectionChip` shows Queued → Seen → Applied from the row's flags and whether the agent produced output after it (IDX cannot know it obeyed). Live check not yet written: extend `live:sendnow` with a Correct course click per CLI (fake CLIs).

- Background work after a chat stop or restart, per CLI (IDX-566): [background-work.md](background-work.md)
