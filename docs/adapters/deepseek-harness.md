# DeepSeek Harness (`dsh`), preview

Chat view over `dsh acp` on the shared ACP base (`packages/adapter-dsh`, config in `DSH_CLI` and `DSH_HARNESS`). Tags: C = captured from dsh 0.2.2-rc.1 on 5 Nov 2026 (`src/fixtures/dsh-0.2.2-rc.1-handshake.jsonl`, no model call, no key), D = the harness's docs (`packages/acp/acp/README.md`, `docs/cli-help.md` in github.com/deepseek-ai/deepseek-harness, MIT), U = unverified (needs a DeepSeek key, which agents never use).

## Status
- **Preview.** Every published build is a pre-release (npm `latest` 0.2.1-rc.5, `next` 0.2.2-rc.1) and the README warns of compatibility-breaking changes. The picker, Settings and the account row say **Preview** and one plain line: "DeepSeek Harness is a preview. It may change or break between versions."
- **Off until you turn it on.** Settings switch `dshEnabled` (absent = off). It also needs a DeepSeek API key that **you** add (`DEEPSEEK_API_KEY` or the harness's `.credentials.yaml` under `$DSH_HOME`, default `~/.dsh`). IDX never asks for, reads or stores the key; it only checks that the variable is set or the file exists.
- The harness's own safety notice says it is not audited and runs model-written code. IDX answers its permission requests (Ask, Accept edits, Bypass); the Bypass held list still applies.

## Install (shown as text, never run by IDX)
`npm install -g @deepseek-ai/dsh` (C: package name verified on npm; Node 24.9 or newer per its `engines`). `dsh --version` prints the bare version (C).

## What the capture showed (C)
| Item | Value |
|---|---|
| `initialize` | `agentInfo` deepseek-harness-acp 0.0.1; `authMethods: []`; `promptCapabilities` image / audio / embeddedContext all false; `sessionCapabilities` close, list, resume; `mcpCapabilities.http` true; **no `loadSession`** |
| `session/new` | `configOptions` only: `model` (category `model`, value is a JSON pair such as `["deepseek-official","deepseek-v4-flash"]`, name the model) and `reasoning_effort` (category `thought_level`: off, low, high, max). No modes block, no mode option |
| First start | boots a profile under `$DSH_HOME/profiles/acp` (a small pnpm workspace) in about 5 s; the handshake timeout is 60 s |

## CLI by feature
| Feature | dsh |
|---|---|
| Models | the one select from `session/new`; switched with `session/set_config_option` (C) |
| Effort | listed by the CLI (Off, Low, High, Max); setting it from IDX is not wired, so the chip is dimmed with the reason |
| Modes | Ask first, Accept edits, Bypass, all done by IDX answering `session/request_permission` (D). Plan, Auto, Don't ask are dimmed with a plain line |
| Resume | not offered. dsh resumes with `session/resume` (C), which the base does not call yet; the base only knows `session/load` or a launch flag |
| Images | no (`promptCapabilities.image` false) |
| Mid-turn message | held by IDX (D: one prompt at a time per session) |
| Stop | `session/cancel` (D) |
| Usage | context only: `usage_update { used, size }` after a reply (D). No token split and no cost over ACP; no price table, so no estimate (U for `dsh headless --json`) |
| Context map, loaded files | not reported |
| Terminal chat | none (chat view only) |
| Fork, fast mode, output styles, MCP list, phone | not available |

## Fake and checks
`scripts/live/fake-dsh.mjs` answers the captured bytes and rejects wrong shapes (relative `cwd`, missing `mcpServers`, unknown method, image block, a second prompt while one runs, unlisted model). `packages/adapter-dsh/src/dsh.test.ts` drives the real `AcpHarnessDriver` against it; `pnpm live:dsh` checks the fake itself over stdio. Not captured (needs a key): a real prompt, the real permission request, the real missing-key error text, `usage_update` bytes, `dsh headless --json` output.

## Thinking effort (IDX-1269)

The composer offers Low, High and Max and sends `session/set_config_option {configId: reasoning_effort}`, like the model pick. The levels are the ones the recorded `session/new` listed (Off is left out: it is not an effort level in the app). The set call has not run on a real dsh yet (no dsh on the build Mac).
