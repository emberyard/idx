# Usage ledger and what each CLI reports (IDX-496)

Local only. One row per turn in `usage_events` (host database, migration v25), counts, ids and names, never content. Settings > Data and privacy > Recorded activity: switch (`usageTracking`), Export (JSON in Downloads), Reset. Code: `apps/host/src/usage/usage-ledger.ts`; thresholds and copy: `USAGE_LEDGER` in `packages/protocol/src/config.ts`.

## What each CLI reports per turn

Captured 24 Oct 2026 in an empty scratch dir with a bundled model, or taken from the recorded fixtures named. NULL in the ledger means "the CLI did not say"; it is never 0.

| CLI (version) | Source | Input | Cache read / write | Reasoning | Cost | Fast / speed | Fixture |
|---|---|---|---|---|---|---|---|
| Claude (2.1.295) | SDK `result.usage` + `modelUsage` | `input_tokens` + both cache keys = whole prompt | both, apart (`cache_read_input_tokens`, `cache_creation_input_tokens`) | `output_tokens_details.thinking_tokens` | `total_cost_usd` (API-equivalent running total; a reply is the change in it, seeded with the stored total on resume, IDX-1519) | `usage.speed` (`standard` / `fast`) | `packages/adapter-claude/test/fixtures/claude-2.1.295-result-usage.json` |
| Grok (1.0.67 ACP) | prompt result `_meta.usage` | `inputTokens` = whole prompt | `cachedReadTokens` (subset of input); no write | `reasoningTokens` | `costUsdTicks` / 1e10 | not reported | `packages/adapter-grok/src/fixtures/grok-1.0.67-acp.jsonl` |
| Gemini (ACP) | `_meta.quota.token_count` | input, output | not reported | not reported | not reported | not reported | `packages/adapter-gemini/src/fixtures` |
| Antigravity `agy` | stream-json `result.usage` (session-cumulative) | `input_tokens` | `cache_read_tokens` (relation to input unverified) | `thinking_tokens` (also in output) | not reported | not reported | none: signed-in stream not captured |
| Cursor (2026.10.22) over ACP, what IDX drives | prompt result and notifications | **not reported** (stopReason only; re-tested on 2026.10.22) | not reported | not reported | not reported | not reported | none (nothing to record) |
| Cursor print mode `-p --output-format stream-json` | final `result` line | `inputTokens` | `cacheReadTokens`, `cacheWriteTokens` (relation to input unverified) | not reported | not reported | not reported | `packages/adapter-cursor/src/fixtures/cursor-2026.10.22-print-usage.json` |
| Terminal chats, any CLI | IDX does not read the CLI's own files | not recorded | | | | | the data sits in each CLI's own transcript; reading it is a separate ticket |

Cursor usage exists in print mode only. IDX drives Cursor over ACP, so Cursor turns have no token row; the ledger still records the chat open and every feature event.

## Live figures while a turn runs (IDX-404)

The working line (`LiveStatusLine`) shows `N in context · N written so far` after the clock, only for the parts the CLI has reported; nothing is estimated and a missing figure is never 0. Driver event `turnUsage` -> session event `turn_usage` -> `liveUsage[sessionId]` in the renderer store (never persisted, dropped when the chat leaves `working`). Words: `LIVE_STATUS.copy.liveIn / liveOut`.

| CLI | Mid-turn figures | Source |
|---|---|---|
| Claude | prompt of the newest model call, output so far (finished calls added up) | main-thread `stream_event`: `message_start.message.usage`, `message_delta.usage.output_tokens` (cumulative per call). The SDK passes the API's stream through (`includePartialMessages`); the shapes are the documented API ones, not yet confirmed by a live capture. Steps up per model call, not per word |
| Grok | none | usage arrives only in the prompt result (`_meta`), at the end of the turn (grok.md ▸ Usage) |
| Gemini, Cursor | none | nothing reported mid-turn (table above) |

No cost mid-turn for any CLI: Claude's `total_cost_usd` and Grok's `costUsdTicks` arrive in the result only. Subagent calls (`parent_tool_use_id` set) are left out.

## Row meaning

- `in_total` is the whole prompt as the CLI counts it; `cache_read` / `cache_write` are the parts reported apart. Uncached input = `in_total - cache_read - cache_write` where both exist.
- `cost_source`: `cli` (the CLI's own figure) or `none` (NULL cost). `estimated` is reserved for a dated price table; nothing writes it yet.
- `pool` = the account kind at write time (`claude-subscription`, `claude-bedrock`, `grok-default`, ...) and `metered` = billed per token. Frozen at write time. Backfilled rows leave both NULL.
- `kind`: `turn` carries tokens. `open`, `switch`, `terminal`, `search` are feature events with a dotted `feature_id` (`chat.new`, `project.switch`, `terminal.run`); free text is refused. `usage.event` lets the renderer add more with no migration.
- `ticket_key` is read from the chat title (`IDX-496`) and stored alone; no title text is kept.
- No foreign keys: deleting a chat or project keeps its usage. Ids are stable (`turn:<message id>`), so a re-read or a later sync never double-counts.
- `usage_daily` view: per day x CLI x pool x account x model x fast, with CLI-reported cost and the count of unpriced turns kept apart.
- Migration v25 backfills the usage already stored on past messages (shell chats excluded). Cache splits, pool and ticket were never kept, so they stay NULL.

## Not done here

Terminal-chat token reads (Claude transcript, Gemini chat files, Grok `usage.json`), plan-window samples over time, a cost estimate table, and a Cursor print-mode driver. Each needs its own capture and ticket.
