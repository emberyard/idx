# Codex adapter (IDX-1167, wave 6 lane C0)

Codex (OpenAI, `codex`) is driven over `codex app-server`: newline-delimited JSON-RPC on stdio, one long-lived process per chat. Own driver, not ACP: `packages/adapter-codex` (`CodexDriver`). The interface (picker row, Codex card, mode menu) is lane C1.

Tested against: the generated schema of **rust-v0.167.1** (npm `@openai/codex` dist-tag `latest` = 0.167.1, read 11 Nov 2026). No `codex` binary exists on the machine this lane was built on, so nothing was run against a real Codex and no sign-in was made. The fake (`packages/adapter-codex/test/fake-app-server.ts`) replays the shapes of the schema and of the docs.

## Safety rules (what the code guarantees)

| Rule | Where it is enforced | Test |
|---|---|---|
| Every `thread/start`, `thread/resume`, `thread/fork` has `sandbox: "read-only"`, `approvalsReviewer: "user"`, policy `on-request` (or `never` for Plan only) and no `config` or `permissions` override; every `turn/start` has `sandboxPolicy {type: "readOnly", networkAccess: false}` | values come from `CODEX_CLI.safe` only; `assertSafeRequest` refuses anything else before it is written | `codex-driver.test.ts` "safety" (all six modes, start, send, mode change, resume, fork) |
| IDX sends only 12 methods (`initialize`, `thread/start\|resume\|fork\|list\|read`, `turn/start\|steer\|interrupt`, `model/list`, `account/read`, `account/rateLimits/read`). Never sign-in, sign-out, `command/exec`, `thread/shellCommand`, file or config writes, MCP tool calls | `ALLOWED_METHODS` in `codex-config.ts` | same file, "IDX only ever sends the methods on its list" |
| `experimentalApi` is always `false` | `initialize` params and the gate | same |
| What Codex reports back must equal what was asked: sandbox `readOnly`, reviewer `user`, the policy asked. Otherwise the chat is stopped before any turn (`unsafe_config`) | `#open` in `codex-driver.ts` | "a Codex that reports a writable sandbox..." |
| Every approval request is one `DriverPermission` (command = `Bash`, patch = `Edit`/`Write` with files and diff). Nothing is answered unless the person answers (card), Bypass answers through the host's `bypassAllows` (held kinds stay cards), or Accept edits answers a patch whose every path is known, inside the project folder and not sensitive (`.git`, `.codex`, `.env*`, keys, shell start-up files, workflows) | `#approval`, `editsInsideProject` | "approvals" (command, file, each mode, Accept edits table, Stop cancels, no turn = cancel); host `session-codex.test.ts` (real `ApprovalService`: publish, force-push, delete outside, write outside are cards) |
| Decisions sent: `accept`, `decline`, `cancel` only. Never `acceptWithExecpolicyAmendment` (writes a lasting rule into Codex's own policy) or a network amendment. "Always" is not offered (`acceptForSession` would stop Codex's next request reaching IDX) | `answerOf`, `CODEX_CLI.decisions` | same |
| A permission request for **file** access is declined by IDX (a grant widens the sandbox, so later writes would not come back); a network one is a card and is granted for the turn only | `#approval` | "a permission request for file access..." |
| A file change that completes with no approval is flagged (`unapproved_write`), the turn is interrupted and the chat shows an error row | `#fileChangeDone` | "a file change that completes with no approval..." |
| An unknown or unreadable message (unknown notification, unknown item type, non-JSON line, missing id or field, unknown server request, unknown turn status) stops the turn: `turn/interrupt`, every waiting request answered `cancel`, a visible error row, failure code `protocol`. A known notification IDX does not show (the schema list) is ignored | `#violation`, `KNOWN_NOTIFICATIONS`, `KNOWN_ITEM_TYPES` | "unknown and malformed messages..." and `codex-schema.test.ts` (lists equal the schema) |
| Missing data is unknown: no `thread/tokenUsage/updated` = no usage or context row; a resumed thread (unknown starting total) = no per-turn tokens; no window size = no context meter; a limit window Codex did not send is left out of the meter | `#usageParts`, `usageInfoOf` | "missing data is unknown, never zero" |
| Signed out (`codex login status` non-zero): no process is spawned; the owner is told to run `codex login` in a terminal. IDX never runs a sign-in and never reads `auth.json` | `CodexCliService.signedIn`, driver `#launch` | `codex-cli-service.test.ts`, "signed out" |

### Residual risk (named, not hidden)

- **Allow rules in the owner's own Codex config.** `~/.codex/rules/*.rules` prefix rules (also written by Codex's own "always allow" choice in a terminal) can allow a command to run outside the sandbox with no request (`exec_policy.rs`). The app-server has no flag to ignore them (`codex app-server` takes `--listen` only, rust-v0.167.1 `cli/src/main.rs`). IDX never writes such a rule. A patch is always checked after the fact (`unapproved_write`), a command is not (a command cannot be proven to write).
- **MCP tools the owner configured in Codex.** A tool that needs approval comes as `mcpServer/elicitation/request`, which IDX declines. A tool Codex runs without asking runs. Not covered by the sandbox.
- **Not proven against a real Codex.** The source reading (below) and the fake agree; the owner has to run one signed-in session to see it live (section "Needs a signed-in Codex").

## Verified facts (read 11 Nov 2026)

| Fact | Source |
|---|---|
| Transport `codex app-server --listen stdio://` (default), JSONL; no `jsonrpc` field on the wire | https://learn.chatgpt.com/docs/app-server ; `JSONRPCRequest.json` of rust-v0.167.1 has no such field |
| `initialize` {clientInfo, capabilities: {experimentalApi, requestAttestation, ...}} then notification `initialized`; response {userAgent, codexHome, platformFamily, platformOs}; repeat `initialize` = "Already initialized"; overload `-32001` | app-server docs; `InitializeParams.ts`, `InitializeResponse.ts` |
| Methods and shapes of `thread/start` (cwd, model, approvalPolicy, approvalsReviewer, sandbox mode string), `thread/resume`, `thread/fork`, `turn/start` (per-turn `approvalPolicy`, `approvalsReviewer`, `sandboxPolicy` object, model, effort), `turn/steer` (needs `expectedTurnId`, takes no policy), `turn/interrupt`, `model/list`, `account/rateLimits/read` | `fixtures/schema-0.167.1/` (trimmed copy of the generated TypeScript) |
| Approvals: `item/commandExecution/requestApproval` (decisions `accept`, `acceptForSession`, `acceptWithExecpolicyAmendment`, `applyNetworkPolicyAmendment`, `decline`, `cancel`), `item/fileChange/requestApproval` (`accept`, `acceptForSession`, `decline`, `cancel`; carries `itemId` only, the files come from the `fileChange` item that started first), `item/permissions/requestApproval` (answer {permissions: granted subset, scope turn\|session}); order: `item/started`, request, answer, `serverRequest/resolved`, `item/completed` | app-server docs (Approvals); schema |
| Item types: userMessage, hookPrompt, agentMessage, functionCallOutput, plan, reasoning, commandExecution, fileChange, mcpToolCall, dynamicToolCall, collabAgentToolCall, subAgentActivity, webSearch, imageView, sleep, imageGeneration, enteredReviewMode, exitedReviewMode, contextCompaction; `fileChange.changes[] = {path, kind {type add\|delete\|update, move_path}, diff}` | `ThreadItem.ts`, `FileUpdateChange.ts` |
| `thread/tokenUsage/updated` = {threadId, turnId, tokenUsage {total, last, modelContextWindow \| null}}, each a breakdown {totalTokens, inputTokens, cachedInputTokens, cacheWriteInputTokens, outputTokens, reasoningOutputTokens}. No cost anywhere | `ThreadTokenUsage.ts`, `TokenUsageBreakdown.ts` |
| Rate limits: `account/rateLimits/read` and the sparse `account/rateLimits/updated`: {limitId, primary \| null, secondary \| null {usedPercent 0..100, windowDurationMins, resetsAt Unix seconds}, rateLimitReachedType, ...} | `GetAccountRateLimitsResponse.ts`, `RateLimitSnapshot.ts`, `RateLimitWindow.ts` |
| Plan limit reached: a failed turn whose `error.codexErrorInfo` is `usageLimitExceeded`, `rateLimitExceeded` or `sessionBudgetExceeded`; unauthorized = `unauthorized` | `CodexErrorInfo.ts`, `TurnError.ts` |
| Image input: `{type: "localImage", path}` in `UserInput`; a model lists `inputModalities` | `UserInput.ts`, `Model.ts` |
| A thread id is the id in the rollout file name: `rollout-<timestamp>-<conversation_id>.jsonl` (after `thread/revert`: `..._<rollout_id>`) | `codex-rs/rollout/src/recorder.rs` of rust-v0.167.1 |
| `item/commandExecution/requestApproval.kind` is `command`, `humanCommand` or `writeStdin`; the last two need client capabilities IDX never declares, so IDX cancels them | `CommandExecutionApprovalKind.ts`; app-server README |
| Native plan collaboration mode exists (`ModeKind` plan/default in `ThreadSettings`), but `TurnStartParams` has no `collaborationMode` on the stable surface | `ModeKind.ts`, `TurnStartParams.ts` |
| Patch rule: under `on-request` a patch outside the writable paths of a read-only policy is `AskUser`; under `never` it is rejected | `codex-rs/core/src/safety.rs` of rust-v0.167.1 |
| Command rule: under `on-request` with a restricted sandbox a command that does not ask to leave it runs inside it with no request (reads such as `ls`, `rg`, `cat` run; writes are blocked by the sandbox); one that asks to leave it is a `Prompt` | `codex-rs/core/src/exec_policy.rs` (`render_decision_for_unmatched_command`) |
| Install (shown with Copy, never run): `curl -fsSL https://chatgpt.com/codex/install.sh \| sh` | README of github.com/openai/codex at rust-v0.167.1 |
| Resume in a terminal: `codex resume <id>`; sign-in `codex login`; `codex login status` exits 0 when signed in | CLI reference https://learn.chatgpt.com/docs/developer-commands?surface=cli |

## Resolution of the spec's "unverified" list (WAVE6-SPEC 0.2)

| # | Item | Result |
|---|---|---|
| 1 | Exact shapes of every method | Confirmed from the generated schema of rust-v0.167.1 (copy in `fixtures/schema-0.167.1/`). **Still unverified against the build on this Mac**: the owner can run `codex app-server generate-ts --out <dir>` and diff against the fixture. A difference shows as "Codex <v> is not supported yet" (unknown message) or a stopped chat, never a guess. |
| 2 | read-only + on-request raises a request for every write | Confirmed by source for patches (`safety.rs`) and commands (`exec_policy.rs`); the driver also flags a patch that completes unapproved. **Not proven live**; two named exceptions above (owner's allow rules, MCP tools). Ask first, Accept edits, Plan only and Bypass are enabled on that basis. |
| 3 | Item type names and fields | Confirmed (`ThreadItem.ts`). |
| 4 | Token usage payload and window | Confirmed: `modelContextWindow` is nullable; null = no context meter. |
| 5 | Plan-limit error shape | Confirmed names (`CodexErrorInfo`: `usageLimitExceeded`, `rateLimitExceeded`, `sessionBudgetExceeded`). The message wording and `RateLimitReachedType` values are not read; IDX shows Codex's own message and keys on the name. `LIMIT_CARD.codes.codex = ['rate_limit']`. |
| 6 | `thread.id` equals the rollout id | Confirmed from `recorder.rs`; a reverted thread's file has a `_<rollout_id>` suffix, which the existing Past chats reader (`H/recall/sources.ts`, not changed here) would carry into its id. The adoption reader added here uses `session_meta.payload.id`. |
| 7 | Image input shape | Confirmed (`localImage`). Sent only when the model's `inputModalities` includes `image`; otherwise the picture stays on the message with a note. |
| 8 | Minimum version | Set to **0.167.1** (the schema read). An older build shows "Update Codex to use it in IDX". Earlier builds may work; not verified. |
| 9 | Native plan mode | A plan item and `turn/plan/updated` exist and a plan item is shown as text; a native plan collaboration mode is not startable from the stable `turn/start`. Plan only = `never` + read-only as in the spec. The plan card stays dimmed (lane C1). |
| 10 | Read-only commands run without a request | Confirmed (`exec_policy.rs`). Ask first is therefore quiet for reads. |

Also unverified: the exact output of `codex --version` (the pattern takes any `x.y.z` on the line), the format of `initialize.userAgent` (used only to refuse a known-old build), and the exit-code semantics of `codex login status` beyond the CLI reference's "exits with 0 when logged in".

## How it maps onto IDX

| IDX | Codex |
|---|---|
| Ask first | `read-only` + `on-request`; every request is a card. |
| Accept edits | same; IDX answers a patch itself when every file is inside the project and not sensitive; everything else is a card. |
| Plan only | `read-only` + `never` (Codex cannot write and asks for nothing). |
| Bypass | `read-only` + `on-request`; every request goes through `bypassAllows`; held kinds are cards. Codex's own bypass (`--yolo`, `danger-full-access`, `approvalPolicy never` with a writable sandbox) is never used. |
| Auto, Don't ask | Not offered (dimmed: "Codex has no reviewed auto mode in IDX yet.", "Codex has no deny-by-default mode."). A chat that holds one runs as Ask first and says so. |
| Mode change mid-chat | The next `turn/start` carries the new policy; no restart. |
| Send while a turn runs | `turn/steer` (falls back to the next turn when Codex refuses). |
| Stop | `turn/interrupt`; waiting requests are cancelled. |
| Resume / fork | `thread/resume {threadId}` / `thread/fork {threadId}`; the thread id is the chat's provider id. |
| Models, efforts | `model/list` (hidden models skipped); an effort is offered only when the model lists it (and IDX has a name for it). |
| Limits | `account/rateLimits/read` after start and every turn, `account/rateLimits/updated` pushes, merged into the account meter as `unifiedWindows`. |
| Tokens, context | Per-turn difference of the thread's running totals (only when the starting total is known); context = last prompt size over `modelContextWindow` (when reported). |
| Cost | Not reported by Codex. The schema-required `costUsd` is written as 0 (the Kimi convention) and the CLI feature table says "not reported"; IDX keeps no price table for it. |
| Past chats | Codex rollouts are listed per folder and can be adopted (`outside.open`), then resumed with `thread/resume`. |

## Needs a signed-in Codex (owner, about 15 minutes)

1. `codex --version` and `codex login status` (note the output) and `codex app-server generate-ts --out /tmp/codex-schema`, then diff against `fixtures/schema-0.167.1/`.
2. A scratch folder, Ask first: ask Codex to create a file, to edit one, to run `touch x` and `git status`. Expect a card for the file edits and for `touch`, none for `git status`. If a write happens with no card, the chat stops with `unapproved_write`; report it and keep Ask first and Accept edits off.
3. Check `~/.codex/rules/` for allow rules.
4. Record one short session (the JSONL of the app-server stdio) into `packages/adapter-codex/fixtures/` so the fake can replay real bytes.

## Files

`packages/adapter-codex/src` (`codex-driver.ts`, `codex-rpc.ts`, `codex-guards.ts`, `codex-map.ts`, `codex-config.ts`, `codex-usage.ts`, `codex-probe.ts`, `codex-types.ts`), `packages/adapter-codex/test` (`fake-app-server.ts`, driver and schema tests), `packages/adapter-codex/fixtures/schema-0.167.1`, `apps/host/src/codex/codex-cli-service.ts`, `CODEX_CLI` and `codexPermissionModes` in `packages/protocol/src/config.ts`.
