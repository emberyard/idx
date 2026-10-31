# IDX-747 · Usage and limits: plan

Design lab: `limits-lab.html` (same folder). Code read on origin/main `7c441c6a` (v0.1.59). Research checked 31 Oct 2026.
Tags: M = the provider says it · E = IDX works it out · U = undocumented call, can break.

## 1. What IDX shows today

| Surface | Where | Data | Fresh / trust |
|---|---|---|---|
| Usage strip (IDX-626) | sidebar footer or top bar (`UsageStrip.tsx`, `stripModel.ts`) | Claude plan accounts: fullest window, %, reset, even-pace tick; popover lists all windows | M, but only as fresh as the last `rate_limit_event` in an IDX chat; no refresh; other CLIs say "Not reported by …" |
| Plan usage chip (IDX-198/632) | composer toolbar (`PlanUsageChip.tsx`) | fullest window %, only at ≥ 80% or reached | M, "as last reported" |
| In-chat usage line (IDX-78) | above composer (`UsageWarning.tsx`) | "Personal has used 93% of its weekly limit. Resets in 16 h 45 min." at ≥ 80% | M; no pace, no run-out time, no way out |
| Limit reached banner (IDX-314) | above composer (`LimitReached.tsx`) | window, account, reset; Switch account (same CLI only), remind at reset, open claude.ai usage | M; switch never automatic |
| Limit stopped row + Resume | transcript (`LimitStopped.tsx`) | "Stopped: weekly limit · resets …", manual Resume | M |
| Sidebar dot tooltip | chat row (`useLimitTip`) | limit reached + reset | M |
| Prompt-cache countdown (IDX-626) | chat header + composer (`CacheWarmChip`, `cacheWarm.ts`) | minutes left of 5m / 1h cache | E ("about"; starts at turn end) |
| Per-turn usage footer | each reply (`chat/usage.ts`) | tokens in/out, time; "≈ $" on metered accounts only | M (CLI cost) or "cost not measured" |
| Live working line (IDX-404) | while a turn runs | tokens in context / written so far (Claude only) | M |
| Settings ▸ Accounts | per account (`UsageArea`, `CapabilityFold`) | plan meters, or "tokens and cost", or "not reported" | M |
| Diagnostics ▸ Account usage | Settings (`Diagnostics.tsx`) | raw last event, "why limited" | M, debug view |
| Usage ledger (IDX-496) | host DB `usage_events`, `usage_daily` view; Export/Reset in Diagnostics | per turn: tokens, cache, cost, pool, metered, ticket key | M per turn; IDX chats only, terminal chats not read |
| Time ledger | host `time-ledger.ts` | spans per chat / project / ticket | M (IDX clock) |
| Phone app | `apps/phone`, `apps/mobile` | no usage at all; pushes exist | — |

Root limits of today's design: (1) data comes only from Claude's `rate_limit_event` inside IDX chats, so it goes stale when idle and is blank for every other CLI; (2) only the latest value is kept, so no history, pace trend or "what ate it"; (3) no refresh; (4) no money view or spend alerts; (5) switch offers only the same CLI.

## 2. What each CLI really exposes (checked 31 Oct 2026)

| CLI | Plan windows (5h / weekly) | Money | How IDX would get it | Tag |
|---|---|---|---|---|
| Claude (plan) | 5-hour, weekly, per-model weekly, extra usage | extra-usage spend vs cap | (a) `rate_limit_event` in chats (have); (b) Agent SDK `usage_report.rate_limits` on demand (experimental); (c) statusline JSON `rate_limits` (Pro/Max only, not Team); (d) OAuth `api/oauth/usage` | a–c M, d U |
| Claude (API key) | none | per-turn `total_cost_usd` (have); prepaid balance: Console page only, no API | sum ledger cost; user types the start balance; Admin API (org admin key) for exact spend across tools | cost M, balance E |
| Claude (Team) | as plan, but statusline omits limits for Team | — | (a) or (b) | M |
| Antigravity / Gemini (Google login) | model quotas, 5h + weekly buckets (third parties show them) | credits | `agy -p "/usage" --output-format json` (agy ≥ 1.1.11). Gemini CLI with Google login stopped serving Free/AI Pro/Ultra on 18 Jun 2026 | M |
| Gemini (API key) | per-day request caps (doc) | none | per-turn tokens over ACP (have) | tokens M, limit not reported |
| Grok (X Subscription) | weekly pool shared with Cursor | `costUsdTicks` per turn (have) | billing call with `~/.grok/auth.json` (ACP `_x.ai/billing` or `cli-chat-proxy.grok.com/v1/billing`) | U |
| Cursor | weekly pool (new plans) or two monthly pools (legacy) | on-demand spend | `DashboardService/GetCurrentPeriodUsage` with the cursor-agent sign-in (T3 Code and Orca do this); ACP gives nothing | U |
| Codex (not an IDX CLI yet) | 5h + weekly | credits | `codex app-server` `account/rateLimits/read` | M |

## 3. Best patterns found

| Pattern | Seen in | Use in IDX |
|---|---|---|
| Thin bottom bar, click for every CLI, refresh button, "Updated N min ago" per row, honest "cannot read, do this" | Orca (Rahul's pick) | A1 glance |
| Colour by where pace lands at reset, not by % used | OpenUsage, CodexBar burndown | bar colour + projection |
| Every number labelled official vs estimate; stale shows age | Claude-Code-Usage-Monitor, Claude `/usage` | M / E / age chips |
| Limit as chat state with Resume/Snooze at reset | T3 Code, Claude Code | C2 |
| Hand off to another CLI with a short brief | Orca handoff dialog | C2 third choice |

## 4. Gaps

| Gap | Fix |
|---|---|
| Stale or blank between chats | on-demand Re-check + 5-min poll while IDX is open (P1, P2) |
| No history | `usage_samples` table: one row per window per report (P1) |
| Non-Claude CLIs blank | per-CLI readers, each opt-in and labelled (P2) |
| No "which account now" | headroom ranking in panel and limit banner (P3, P4) |
| No money view / alerts | spend from ledger + spend-alert settings (P5) |
| Per-chat share unknown | split percent deltas by tokens per chat between samples, labelled E (P4) |
| Phone blind | usage tab + limit push (P6) |

## 5. Phased build (agent minutes; Rahul time is reviews only)

| Phase | Scope | Agent min | Rahul min | Depends |
|---|---|---|---|---|
| P0 | Capture: SDK `usage_report` on Claude Personal and Team; `agy /usage --output-format json`; Grok and Cursor billing responses (read-only, with consent). Save fixtures with versions | 60 | 5 (consent to read sign-ins) | — |
| P1 | Host: `usage_samples` table + migration; `usage.recheck(accountId?)` method; 5-min poll while open; per-row `checkedAt` / `reportedAt`; source tag M/E | 90 | 0 | P0 (Claude part) |
| P2 | Readers: Antigravity (official), Grok and Cursor (undocumented, behind a per-CLI switch "Read usage from the X sign-in", default on for Rahul, off for new users) with honest failure text | 120 | 5 | P0 |
| P3 | A1 thin bar + panel, replacing `UsageStrip`; Detailed/Compact; Re-check all and per account; Best now; settings: show/hide per CLI, used vs remaining | 120 | 10 review | P1 (P2 adds rows when ready) |
| P4 | Usage page (B1 cards, B2 burn curve, B3 what ate it); ⌘⇧U | 180 | 15 review | P1 |
| P5 | Warnings: C1 pace-aware line (replaces `UsageWarning` text), C2 ranked choices incl. metered key and other-CLI handoff, opt-in auto-resume; C3 spend alerts (day / month / per chat / action at limit) | 150 | 10 | P1, P3 |
| P6 | Phone: usage tab, limit-hit push, lock-screen widget later | 120 | 10 (on phone) | P1 |
| Total | | ~840 (~14 h agent; P2/P3/P4/P6 run in parallel after P1, so ~6 h wall-clock) | ~55 | |

Parallel plan: P0 first (one hour). Then P1. Then P2, P3, P4 and P6 together; P5 after P3.

## 6. Unknowns

| Unknown | How to settle |
|---|---|
| Does IDX's Agent SDK version expose `usage_report` / `get_usage`, and for Team accounts? | P0 capture on both accounts |
| Grok and Cursor endpoints are undocumented and can change | fixtures + reader fails to "Could not check" with the fix, never 0 |
| Reading another CLI's sign-in file: acceptable for shipped IDX? | Rahul decides; default off for other users (IDX-517 clean-machine rule) |
| API prepaid balance has no API | user enters start balance; Admin key optional |
| Per-chat share of a plan window is an estimate | label E; show method in tooltip |
| Exact Gemini (API key) daily caps | only show tokens; no percent |
| Poll rate safe for Claude's usage call (`/usage` itself can be rate limited) | start at 5 min, back off on 429 |
