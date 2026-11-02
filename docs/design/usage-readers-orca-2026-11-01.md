# How Orca reads CLI usage (1 Nov 2026)

Facts for ticket 770. Each line is marked **measured** (this Mac, read-only, no sign-in), **from Orca code** (`stablyai/orca` `main`, files named below; the installed app is `/Applications/Orca.app`), or **guess**.

Installed here: `grok` 1.0.70, `agy` 1.4.12, `cursor-agent` 2026.10.22-27dcf5f, `gemini` 0.65.0. `codex` is not on `PATH` (**measured**).

## Grok

- **From Orca code.** `src/main/rate-limits/grok-fetcher.ts` reads `~/.grok/auth.json` (via `grok-auth.ts`: `accessToken` from the `key` field, plus `user_id` / `email`). It does not run `grok login`.
- It GETs `https://cli-chat-proxy.grok.com/v1/billing?format=credits` with `Authorization: Bearer` and `X-XAI-Token-Auth: xai-grok-cli`. If that view has no weekly percent, it GETs `https://cli-chat-proxy.grok.com/v1/billing`.
- It shows a weekly percent from `creditUsagePercent` when the period type is weekly, else a monthly used/limit. The label includes the email and `subscriptionTier`.
- **Measured.** `grok usage` only prints token and cost totals for one session id (`grok usage --help`). It does not print a plan window. Ticket 795 later captured the credits billing view once; see the last section.

## Antigravity (`agy`)

- **From Orca code.** `src/main/rate-limits/antigravity-usage-fetcher.ts` and `antigravity-usage-command.ts`. Orca runs `agy --version`, then `agy -p /usage --output-format json --print-timeout 20s`, with `AGY_CLI_DISABLE_AUTO_UPDATE=true`. It does not open the Google credential store itself. Minimum `agy` it accepts is 1.1.11. It shows weekly and session buckets from the JSON (`remaining` fraction, reset time), per model group.
- **Measured.** `agy` 1.4.12 is installed. This session did not run `/usage` (Orca's own comment says a too-old CLI treats `/usage` as a billed prompt). IDX already has a redacted capture at `apps/host/src/usage-readers/fixtures/agy-1.4.12-usage.json` (groups "Gemini Models" and "Claude and GPT models", weekly and 5-hour, `remaining_fraction`, `reset_time`). No account email in that capture.

## Cursor (`cursor-agent`)

- **From Orca code.** `src/main/rate-limits/cursor-fetcher.ts`. Orca reads the CLI or desktop sign-in (`cursor-auth.ts`: `auth.json` access token, or macOS Keychain service `cursor-access-token`, or the desktop state DB). It does not run `cursor-agent login`.
- It GETs `https://cursor.com/api/usage-summary` with the session cookie. For unified plans (or a summary that is all zeros) it POSTs `https://cursor.com/api/dashboard/get-current-period-usage` with body `{}`. Older plans fall back to `GET https://cursor.com/api/usage?user=<subject>`.
- It shows plan pools (Cursor Models, Other Models) and an On-demand bucket, plus `membershipType` / plan name. Unlimited plans show the plan with no bar. **From Orca code** (issue comment on the fetcher, not re-run here): a `unified_ultra` account's summary can say 0% on a monthly cycle while the current-period call reports the real weekly percent.
- **Measured.** `cursor-agent status --help` only describes authentication status. `cursor-agent --help` has no usage subcommand (same as the 31 Oct note in `docs/adapters/cursor.md`). This session did not call cursor.com and did not read the Keychain.

## Gemini

- **From Orca code.** `src/main/rate-limits/gemini-usage-fetcher.ts`. Only if the setting "Gemini CLI OAuth" is on. It reads OAuth from Gemini's auth file or `~/.gemini` credentials, may refresh the access token and write the new token back, loads a Google project id, then POSTs `https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota` with `Authorization: Bearer` and `{ project }`. Buckets are `remainingFraction`, `resetTime`, `modelId`. It shows those as session-style bars. Weekly is null.
- **Measured.** `gemini` 0.65.0 is installed. This session did not pass `--help` output into the doc beyond the version, and did not call the quota URL. **Guess:** an API-key-only setup (no OAuth file) has nothing for that POST to use.

## Codex

- **From Orca code.** `src/main/rate-limits/codex-fetcher.ts`. Orca checks that a Codex home is signed in, then runs a short-lived `codex` app-server RPC (`readCodexRateLimitsViaRpc`) for the 5-hour and weekly windows. If that fails, or a state DB rebuild is in progress, it calls Codex's HTTP usage backend with the account token (`fetchCodexRateLimitsViaBackend`) and can add reset-credit counts. It does not type into an interactive login.
- **Measured.** `codex` is not installed on this Mac, so none of that was run.

## What IDX does with this

2 Nov 2026: that choice is reversed for Grok and Cursor. IDX reads the sign-in each CLI already saved and asks that vendor for plan usage, read-only. One credits response was captured on this Mac (`fixtures/grok-1.0.70-billing.json`, grok 1.0.70): weekly `creditUsagePercent` and the period end. Cursor shapes come from Orca's public unified-ultra example; this session did not call cursor.com and did not read the Keychain (the Keychain service is used only when the person presses Re-check). Antigravity still runs `agy -p /usage` after a version check (minimum 1.1.11, same as Orca) so an old CLI cannot treat `/usage` as a billed prompt. Gemini still has no reader: its quota call would refresh and write a token.
