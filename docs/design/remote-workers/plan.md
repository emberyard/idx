# IDX-761: remote workers for agent CLI jobs. Design and research only, no build, no spend, no logins

Agent-facing. Researched 2026-10-31. Daytona limits corrected 2026-11-01. IDX read at origin/main `d7c8d15`. Nothing was started, created, signed in to or bought for this note.
Tags: **D** read in the vendor's own docs · **S** web-search result or third-party page (vendor page was blocked, see Sources) · **I** inferred or calculated here · **?** unknown, settled by a probe in §9. Org quota figures below are **measured 1 Nov via API**, not a tier guess.
Companion page with the same numbers as charts: `report.html` in this folder.

## 0. Answer to Rahul

| Question | Answer |
|---|---|
| Can the Mac stop being the ceiling? | Yes. Run each job on its own short-lived Linux box, start it from a prebuilt image, give it the branch by `git`, get the result back as a pushed branch plus PR. The Mac keeps only planning, review and merge. |
| Best fit | **GCE Spot VMs, one per job, 8 vCPU, from a custom image**, secrets from GCP Secret Manager, self-deleting, labelled `project=idx`. About **$0.09 to $0.15 per hour** each (S), so 12 jobs for 8 hours is **~$9 to $15 a day**. Daytona is the fast-start alternative behind the same interface (§4.1), not the first build. Reason is credits, not a 4 vCPU cap: GCP credits expire Apr 2027 and Daytona credits do not expire, so spend GCE spot first (§1.3). This org's US container pool is 100 vCPU / 200 GiB RAM / 300 GiB disk, nothing in use, per-sandbox max unset (measured 1 Nov via API). |
| Login once, use everywhere? | **Yes for all four, in different ways** (§2). Claude Code: a one-year token from `claude setup-token` in `CLAUDE_CODE_OAUTH_TOKEN` (D). Grok: `XAI_API_KEY` (S). Cursor: `CURSOR_API_KEY` (S). Gemini: API key or Vertex service account (S). Antigravity (`agy`): **no**, terminal-only on the Mac by IDX rule. |
| The catch | Terms, not tech. Anthropic's legal page separates OAuth subscription tokens ("ordinary use") from API keys ("developers building products … should use API key authentication") (D). Fifteen parallel agents on one subscription token is not "ordinary, individual usage" in any plain reading. Zero-ambiguity route: Claude on Vertex AI in the same GCP project (metered, no secret at all, §2.3). Rahul decides (D1). |
| Will it fix the load of 110 and `fseventsd` at 100 %? | Test and build load: yes, it moves off the Mac. `fseventsd` is a Mac-side cause that fewer local worktrees should reduce, but nobody measured which process drives it (§9 U8). Free checks first. |
| Build | 3 steps, **16 to 23 agent hours**, ~70 min of Rahul (§7). Step 1 alone (Claude jobs, fire-and-forget, branch + PR back) is 4 to 6 agent hours. |

## 1. Options compared (8 vCPU / 16 GB unless said)

Prices are list prices in the US region the source named, per hour, before tax. Startup and parallel limits are what the sources state; blanks are `?`, not zero.

| Option | Startup (s) | $/hr, 8 vCPU / 16 GB | Max parallel | Auth reuse | File sync | Teardown | Fit |
|---|---|---|---|---|---|---|---|
| **GCE Spot VM** (c3-standard-8, 8/32) | boot of custom image: **?** (I: 20 to 60) | **0.094 spot**, 0.403 on-demand (S, Holori, 9 Jul 2026). 16 GB shape (c3-highcpu-8) not priced: **?** | vCPU quota of the project (new projects start low, raise by request): **?** | Secret Manager → env at boot; per-VM service account | image holds Node 22 + pnpm store; `git clone` of one branch | self-delete + `max-run-duration`: **?**; janitor by label | **Recommended** |
| EC2 Spot (c7i.2xlarge, 8/16) | **?** (I: 20 to 60) | **0.12 to 0.17 spot**, 0.357 on-demand (S, DoiT, Holori, Devzero) | vCPU quota: **?** | Secrets Manager/SSM; same pattern | same | terminate on exit; janitor by tag | Same as GCE; only if AWS is preferred |
| Daytona sandbox | **~0.09** vendor claim, 1.25 stop→start in a competitor's benchmark (S, secondary) | 0.0504/vCPU-h + 0.0162/GiB-h = **0.66** for 8/16 and **0.33** for 4/8 (I, from rates measured 23 Aug 2026 by our helper; Daytona's billing page does not list per-hour prices). Not an org cap | US pool **100 vCPU / 200 GiB / 300 GiB**, in use 0, per-sandbox max **null**; EU **10 / 10 / 30**; Windows **2 / 8 / 30** (measured 1 Nov via API, `GET /organizations/<org>/usage`). Published tiers (D, https://www.daytona.io/docs/en/limits): Tier 1 10 vCPU; Tier 2 100/200/300 (credit card + $25 top-up); Tier 3 250/500/2000; Tier 4 500/1000/5000 | env vars at create; same secrets | snapshots (prebuilt image), volumes, `git clone` | `autoStop` default 15 min, `autoDelete` off by default, `ephemeral` deletes on stop; labels filter the list (S) | Fast; second provider because GCP credits expire first (§1.3). An 8/16 sandbox fits the US pool |
| Cloud Run job | **?** | 8 vCPU max, 32 GiB max per instance; Tier 1 rates 0.000018/vCPU-s + 0.000002/GiB-s = **0.634** (I from S); 1 min minimum | **?** | Secret Manager mounts natively | image; `git clone` | ends with the task; timeout default 10 min, max 7 days (preview above 24 h) (S) | OK for one-shot; no SSH, no attach |
| AWS Fargate / Batch | **?** (I: 30 to 90) | Fargate 0.04048/vCPU-h + 0.004445/GB-h = **0.395**; spot ≈ 69 % lower, ~0.12 (S, I). Batch adds no charge itself (S) | Batch queue + vCPU limits: **?** | Secrets Manager | image | job ends | No better than EC2 Spot here |
| GitHub Actions larger runner | **?** (queue) | 8-core Linux x64 **$0.022/min = 1.32/hr**, includes the $0.002/min platform charge (S). Self-hosted runner fee announced for 1 Mar 2026, later postponed; sources conflict (S) | by plan: **?** | repo/org secrets | `actions/checkout`, cache | job ends | Wrong shape: not interactive, dearest, ties jobs to PR events |
| Claude Code cloud session (Anthropic's) | "capacity is provisioned on demand", no figure (D) | **$0 for the VM**; counts toward plan limits (D) | shares plan rate limits "proportionately" (D) | automatic: your subscription; GitHub App or `/web-setup` token (D) | clones the GitHub branch; bundle upload under 100 MB without GitHub (D) | VM paused after minutes idle, reclaimed after inactivity (D) | Claude only, GitHub only, no IDX control. Good escape hatch |
| Claude self-hosted environment | n/a | your VM cost | runner `--capacity`; **one owner per runner** (D) | session-scoped token from Anthropic (D) | git clone by the runner | `--retire-at` for spot (D) | **Team/Enterprise only, public beta** (D). Plan type: **?** |

Reading the table: the money is small either way (a spot 8-core box costs less than a coffee a day). What decides is **startup, quota, and who owns the login**.

### 1.1 Cost of the owner's pattern (calculated, I)

| Load | GCE spot @ 0.094 to 0.15 | EC2 spot @ 0.12 to 0.17 | Daytona 8/16 @ 0.66 |
|---|---|---|---|
| 1 job, 1 h | $0.09 to 0.15 | $0.12 to 0.17 | $0.66 |
| 12 jobs, 8 h (one day) | $9 to $14 | $12 to $16 | $63 |
| 15 jobs, 8 h, 22 days | $150 to $240 a month | $190 to $270 | $1,742 |
| Model tokens | **Not in these numbers.** Subscription: 0 extra but quota ×N. API/Vertex: metered, the real cost (§6) | same | same |

Daytona dollars are **I** from $0.0504/vCPU-hour and $0.0162/GiB-hour, measured 23 Aug 2026 by our own helper. A 4 vCPU / 8 GiB sandbox is a smaller size at **$0.33/hr**, not a cap. The US pool (100 vCPU / 200 GiB, measured 1 Nov via API) holds about twelve 8/16 sandboxes at once; the per-sandbox maximum is unset.

### 1.2 What cannot move to a Linux worker

IDX's 125 `live:*` suites need the macOS Electron app. They drive Chrome DevTools Protocol against a built app, so they do not run on a Linux box. Linux workers can run write, typecheck, unit and build. CI already does that on `ubuntu-latest`, median **6.2 min** per PR. Moving the live suites needs the Linux port of the harness (IDX-450, about **74** estimated hours, parked) or rented Macs. An AWS EC2 Mac dedicated host has a **24 h** minimum; prices are unverified (**?**).

### 1.3 Credit routing

GCP credits expire in **Apr 2027**. Daytona credits have **no expiry**. Spend the credits that die first: **GCE spot before Daytona**, until the GCP balance is gone. Daytona stays the fast-start second provider.

## 2. How each CLI logs in without a human

### 2.1 Table

| CLI | Headless credential | Where it goes | One login for many machines? | Vendor terms (what they say) | Verdict for IDX |
|---|---|---|---|---|---|
| **Claude Code** | `claude setup-token` prints a **one-year** OAuth token; set `CLAUDE_CODE_OAUTH_TOKEN`. Needs Pro/Max/Ultra/Team/Enterprise. **Model requests only**: no Remote Control, no claude.ai connectors; local MCP works. `--bare` ignores it (D) | env var | **Yes**, same token on N machines (nothing says otherwise); rate limits shared "proportionately" (D) | OAuth "intended exclusively for purchasers of … subscription plans … ordinary use of Claude Code". Developers using the Agent SDK "should use API key authentication". Customers may provision API keys "in a secrets manager or machine image for use by the customer's own authorized users" (D). Plan limits "assume ordinary, individual usage of Claude Code and the Agent SDK" (D) | Works technically. **Grey on terms** at 10 to 15 parallel jobs and because IDX is built on the Agent SDK. Ask Anthropic (U4) before relying on it |
| Claude Code, API key | `ANTHROPIC_API_KEY` (always used in `-p`) (D); `apiKeyHelper` script for short-lived keys "fetched from a vault" (D) | env / helper | Yes | Explicitly allowed for the customer's own use, billed to the key owner (D) | Clean, metered. `--max-budget-usd` caps a run (D) |
| Claude Code, Vertex AI | `CLAUDE_CODE_USE_VERTEX` + GCP identity (D) | VM service account, **no secret** | Yes | Under the customer's Google Cloud agreement (D: "billed … under their own agreement … for third-party inference providers") | Cleanest on GCP; model access must be enabled in the project (U) |
| **Grok CLI** | `XAI_API_KEY` for scripts/CI; or `grok login --device-auth` for headless hosts; four session auth methods; enterprise SSO replaces a key at request time (S, snippets of docs.x.ai) | env var / `~/.grok/config.toml` | Yes with a key | Subscription (SuperGrok / X Premium+) vs billed API credits for a key: **not found** (S) | Use a key; confirm billing (U5). IDX never reads `~/.grok/auth.json` |
| **Gemini CLI** | `GEMINI_API_KEY`, or Vertex AI service-account JSON "in non-interactive environments, CI/CD" (S, geminicli.com snippet). Headless reuses a cached login if one exists (S) | env / JSON file | Yes with key or service account | Third-party use of the Code Assist backend is a violation; consumer Google-account OAuth reported discontinued, Gemini CLI "replaced by Antigravity CLI on June 18th, 2026" (S; the second from IDX-704 notes) | API key or Vertex only. Never a cached Google login on a worker |
| **Cursor CLI** | `CURSOR_API_KEY` with `agent -p` (S, mirror of cursor.com docs). Print mode has write access (S) | env var | Yes | Not found (S) | Key only. IDX never passes `--force` and drives `cursor-agent acp` (CLAUDE.md); a worker must do the same |
| **Antigravity (`agy`)** | none headless; terminal only | n/a | **No** | Google FAQ: wrapping or rotating accounts unsupported on consumer plans (CLAUDE.md) | Excluded. Stays on the Mac |

### 2.2 Rules for credentials on a worker

| Rule | Why |
|---|---|
| Secrets live in **GCP Secret Manager**, one secret per credential (`idx-claude-oauth`, `idx-xai-key`, `idx-cursor-key`, `idx-gemini-key`, `idx-github-push`). Never in the image, repo, IDX database, a log or the VM's metadata. | Matches the ask. The image is the one artefact that gets copied around. |
| Each VM runs as its **own service account** with `secretAccessor` on only the secrets that job's CLI needs. | One compromised worker cannot read the others' keys. |
| The boot script fetches the secrets, exports them into the **CLI process only**, then clears its own shell variables. Nothing written to disk except what the CLI itself writes. | Fewer places to leak from. |
| The GitHub credential is **branch-push only** (fine-grained token or app token limited to this repo, no merge, no admin). | A worker pushes `idx/<KEY>-<slug>`; merging stays Rahul's click. |
| Outbound firewall allow-list: the model API host, `github.com`, the npm registry, Secret Manager. | A prompt-injected repo cannot send a token anywhere else. Anthropic's own cloud keeps credentials outside the VM behind a proxy (D); we cannot copy that, so we cut egress instead. |
| **Agents and IDX never run a sign-in.** Rahul runs `claude setup-token` once, by hand, and pastes the result into Secret Manager. | CLAUDE.md standing rule. |
| Rotate the Claude token on the one-year clock and whenever a worker image is shared. | A leaked long-lived token is a whole subscription. |

### 2.3 Which Claude credential, by what Rahul wants

| Wants | Use | Cost shape |
|---|---|---|
| Cheapest, accept the terms risk | `CLAUDE_CODE_OAUTH_TOKEN` | Subscription quota, ×N sessions at once |
| No terms doubt, GCP-native | Vertex AI | Metered per token |
| No terms doubt, simple | `ANTHROPIC_API_KEY` from Secret Manager (or `apiKeyHelper`) | Metered per token |
| Zero infrastructure, Claude only | Anthropic cloud sessions (`claude --cloud`) | Plan quota, no VM charge (D) |

## 3. What IDX has today that this reuses

| Piece | Where | Use |
|---|---|---|
| Headless host (Linux), binds loopback or Tailscale only, keys in Secret Service or an owner-only file | `docs/headless-host.md`, IDX-701 B1 | Step 3: the worker runs the real host. B2 (pairing for more than one host, `HostPath {host, path}`) is **not built** |
| Per-chat folder rule `cwdFor(session)`, worktrees (IDX-625) | `docs/DEVELOPING.md` "Turn snapshots and `cwdFor`" | Where a remote chat's folder lives |
| Orchestration `delegate/status/wait/collect` and a `parent_id` child chat | `docs/design/orchestration/plan.md` (IDX-704) | A remote worker is one more place a child runs; `delegate(…, where: "remote")` |
| Usage ledger with NULL = not reported | `docs/adapters/usage.md` | Remote spend rows; cost never shown as 0 when unknown |
| Labs switch + rollback kit | `docs/DEVELOPING.md` "How to add a Labs feature" | `workers.remote` ships **Off** (starts processes, spends money, new host) |
| Fake CLIs and "never a real sign-in" | CLAUDE.md, `scripts/live/fake-*.mjs` | Live checks use fake CLIs and a fake provider; the one real probe is run by Rahul |

## 4. Recommended architecture

### 4.1 Shape

```
Mac (IDX)                         GCP project "idx-workers"
 ┌───────────────┐   start(job)   ┌──────────────────────────────┐
 │ Worker pool   │ ─────────────► │ Spot VM  (label project=idx) │
 │ + cost guard  │                │  image: Node 22, pnpm store, │
 │ + chat mirror │ ◄── events ─── │  claude/grok/cursor CLIs     │
 └──────┬────────┘   (log tail)   │  boot: secrets ← Secret Mgr  │
        │ PR / branch             │  git clone <branch> → run CLI│
        ▼                         │  push idx/<KEY>-<slug> → exit│
     GitHub  ◄────────────────────┤  self-delete (always)        │
                                  └──────────────────────────────┘
```

| Piece | Design |
|---|---|
| Provider interface | `WorkerProvider { start(job) → workerId, status(id), logs(id, since), stop(id), list(labels) }`. Step 1 ships `gce`; `fake` for tests; Daytona and EC2 are later one-file adds. |
| Image | Built from a pinned recipe, rebuilt on a schedule and on lockfile change. Holds Node 22, pnpm with a warm store for the repo's lockfile, `git`, the CLIs at pinned versions (`pnpm check:harness-versions` already tracks versions), a non-root user. **No credentials, no repo.** Version-tagged; jobs name the image tag. |
| Job input | Project id, branch, ticket key, CLI, model (from the CLI's own list, never hardcoded), prompt, `maxUsd`, `maxMinutes`, mode. Uncommitted local work is first committed to `idx/wip/<job>` and pushed (needs a git remote; a project without one cannot go remote). |
| Run | `git clone --depth 50 --branch <b>`; `pnpm install --frozen-lockfile --offline` against the image store; run the CLI non-interactively (Claude `-p --output-format stream-json`, Grok/Cursor over their ACP drivers); stream events to a log the Mac can tail. |
| Result | Push branch `idx/<KEY>-<slug>`, open or update the PR with the ticket key in the title (repo rule), write a result pack (summary, test result, exit code, tokens, minutes) as the last log line. Never merge. |
| Labels | Every VM: `project=idx`, `idx-job=<id>`, `idx-owner=<host id>`, `idx-expires=<epoch>`. The janitor and the pool view list by these only. |
| Teardown, three layers | (1) the job script deletes the VM on exit, success or fail; (2) a kernel-level `shutdown -h +<maxMinutes+5>` and, if available, the provider's max-run-duration with delete-on-terminate (**?** U9); (3) a janitor (a Cloud Scheduler job or the Mac, every 10 min) deletes any `project=idx` instance past `idx-expires`. |
| Network | VM has an external IP only for egress to the allow-list; no inbound. Step 3 adds Tailscale (ephemeral node, tagged) for the remote host. |

### 4.2 Why one VM per job

Disk and CPU isolation is the point (one runaway `vitest` cannot starve a neighbour, which is today's failure), teardown is one delete, and cost attributes cleanly to a job. The price of one idle-free hour is cents, so packing several jobs per VM only buys complexity. Revisit if boot time (U2) turns out above ~90 s.

## 5. How IDX shows and controls remote workers

| Surface | What Rahul sees | Notes |
|---|---|---|
| Worker pool view (Settings ▸ Workers, also a Home row while any run) | A table: Worker · Job/chat · CLI · State (Starting, Running, Needs you, Pushing, Done, Failed, Stopped) · Elapsed · $ so far · Cap · Branch/PR. Header: workers running of the cap, spent today of the day cap, the three caps editable with Reset. | State words from `ATTENTION_STATE`; only Needs you amber. Unknown cost shows "Not reported", never 0. |
| Chat | A remote job **is a chat**, same list, same header, with a "Remote" place tag instead of a branch badge (words from config, not in components). Step 2: transcript mirrored read-only from the event log. Step 3: a real chat on the remote host, approvals and typing as on the Mac. | CLI marks stay (`CliMark`). |
| Controls | Stop (graceful then delete, keeps the branch), Stop all, Open PR, Open log, Pull branch into a local worktree, Re-run on Mac. | A running remote job's Stop confirms, like Stop chat. |
| Delegation | `delegate(task, cli, where: "remote" \| "local")` from the orchestration plan; the quota gate and the cost gate both run first. | One board for local and remote children. |
| Needs you | Step 1 jobs run with a fixed non-interactive permission mode and **cannot ask**; a job that would need approval fails fast with the reason. Step 3 brings real approvals. | Approvals never take the keyboard (standing rule) and never come from a main chat. |
| Notices | Failed start / no quota / secret missing use the one `StartFailure` screen exits. | Standing rule IDX-531. |

## 6. Cost guard

| Layer | Rule | Default (all editable, Reset) | Enforced by |
|---|---|---|---|
| Per job, time | `maxMinutes`; the job is told and then deleted | 90 | VM `shutdown` timer + janitor + pool view |
| Per job, money | `maxUsd` = VM rate × minutes + model spend. Model spend capped with `--max-budget-usd` where the credential is metered (D); on a subscription token model spend is "quota, not dollars" and only time caps apply | $3 | CLI flag + IDX ledger; a run that reports no cost is "not measured" |
| Per day | `dailyUsd`. **Reservation before start**: estimate = rate × `maxMinutes`; if reserved + spent today > cap, the job queues with the reason, it does not start | $25 | Mac, checked at `start` |
| Parallel | `maxWorkers` | 8, never above the project's vCPU quota ÷ 8 | Mac + a **GCP vCPU quota set to that number**: the one limit that holds even if the Mac is off |
| Orphans | Anything labelled `project=idx` past its `idx-expires` is deleted; the pool view lists them | janitor every 10 min | Cloud Scheduler or Mac |
| Cloud-side alert | A GCP budget with alerts at 50 / 90 / 100 % of the monthly figure. **Alerts only**, they do not stop spending | monthly = 22 × daily | GCP |
| Kill switch | Labs `workers.remote` Off stops new starts at once and keeps data; "Stop all" deletes every labelled instance | Off | Mac |

Spend is recorded as `usage_events` rows with a `host` of the worker, cost NULL when unknown (existing ledger rule), one switch (`usageTracking`).

## 7. Build plan (estimate = gut × 0.3 to 0.5, same convention as IDX-704)

| Step | Scope | Gut agent h | Expected agent h | Rahul min | Depends on |
|---|---|---|---|---|---|
| **0 Probes** (§9) | U1, U2, U8, U9 on one scratch GCP project, $<1 | 2 | 1 | 25 | Rahul creates the project and quota |
| **1 Fire-and-forget jobs** | Image recipe + build script; `WorkerProvider` (`gce`, `fake`); boot script (secrets, clone, install, run, push, PR, self-delete); cost guard (caps, reservation, janitor); Labs `workers.remote` Off; Claude first, Grok second; result pack; unit tests + a `live:workers` check on a fake provider and fake CLIs | 12 | **4 to 6** | 20 (one `setup-token`, one GitHub token, project + quota) | Step 0 |
| **2 Pool view + chat mirror** | Settings ▸ Workers table, Home row, `delegate(where:"remote")`, remote job as a read-only mirrored chat from the event log, ledger rows, words in config, live check for layout/menus | 14 | **5 to 7** | 20 | Step 1; IDX-704 P2 for `delegate` |
| **3 Real remote chats + second provider** | Worker runs the headless host over Tailscale (needs IDX-701 B2 pairing, `HostPath`), approvals and typing on the remote chat, `daytona` provider behind the interface | 20 | **7 to 10** | 30 | Step 2; IDX-701 B2 |
| **Total** | | **48** | **17 to 24** | **~95** | wall-clock ~10 h with 3 agents after Step 0 |

Free changes before any of this (I, not tested): lower vitest workers per job and run agent jobs at low priority on the Mac; stop watchers on worktrees nobody has open. They may cut load before a single remote worker exists.

## 8. Risks

| Risk | Guard |
|---|---|
| Terms of a shared subscription token | D1 decision; ask Anthropic; API key / Vertex fallback built in from Step 1 (credential is a job field) |
| Leaked long-lived token via a hostile repo | Egress allow-list, per-VM service account, push-only GitHub token, rotation, no secrets in the image |
| Runaway spend | Layers in §6, quota as the hard stop |
| Orphan VMs | Three-layer teardown, labels, janitor, pool view lists them |
| Spot reclaim mid-job | Job pushes a WIP branch every N minutes; reclaimed job is marked "Interrupted", Continue restarts from the branch (same word as IDX-422) |
| Test suite differs on Linux | U1 first; IDX CI `gate` already runs on Linux or macOS: **?** |
| Branch-only results hide uncommitted state | Job input is always a pushed ref; WIP commit made by IDX, never rewritten |
| Remote machine reads Rahul's private repo | Token scoped to the repo; image has no repo |
| Prompt injection in results | Result pack is data, labelled "from remote worker" (IDX-704 rule) |
| Cloud account becomes a second product | Labs Off by default; one provider in Step 1 |

## 9. Decisions and unknowns

### 9.1 Decisions (default first)

| # | Decision | Default |
|---|---|---|
| D1 | Claude credential for workers | **Ask Anthropic first; build API-key/Vertex as the default path and the OAuth token as opt-in** |
| D2 | First provider | **GCE Spot** (Secret Manager is already the chosen vault, and GCP credits expire Apr 2027 before Daytona's, which do not expire, §1.3) |
| D3 | Day cap and per-job cap | **$25 / $3**, 8 workers |
| D4 | Result delivery | Branch + PR only; never merge from a worker |
| D5 | Daytona | Second provider, Step 3. Org quotas measured 1 Nov via API; published tiers read (D). Still probe startup and snapshot time (U3). Do not spend it while GCP credits remain (§1.3) |

### 9.2 Unknowns and the cheap probe for each

| # | Unknown | Probe | Cost | Who |
|---|---|---|---|---|
| U1 | Does `pnpm install && pnpm typecheck && pnpm test && pnpm build` pass on Linux 8 vCPU, and how long? Does the repo's CI `gate` already run there? | One spot VM, run the gate with the repo's own commands, record wall time and failures; read `.github/workflows` | ~$0.05 | agent |
| U2 | Real boot-to-ready time of a custom image on a spot VM, and spot availability in the chosen zone | Create and delete 5 VMs, time each to "ssh + `node -v` works" | ~$0.05 | agent |
| U3 | Daytona startup and snapshot build time. Quotas are known: US 100 vCPU / 200 GiB / 300 GiB, in use 0, per-sandbox max null; EU 10/10/30; Windows 2/8/30 (measured 1 Nov via API). Tiers are known (D). Per-hour prices are still the 23 Aug helper rates; the billing page lists none | Create one 8/16 sandbox from a snapshot, time it, delete it | free credits or <$0.10 | agent |
| U4 | May Rahul's subscription token serve ~10 to 15 parallel remote agents? What happens at the limit? | Ask Anthropic support the exact question (see §2.1 quotes). Then two VMs run `claude -p "say ok" --output-format json` at once with the token | $0 plan quota | Rahul (`setup-token`, the email) |
| U5 | Grok: does `XAI_API_KEY` drive `grok agent stdio` headless, and is it billed as API credits or SuperGrok quota? | Rahul sets a key on one VM, one tiny prompt, read the billing page | cents | Rahul |
| U6 | Cursor: same two questions for `CURSOR_API_KEY` and `cursor-agent acp`; is an Included model usable by key? | One tiny prompt on a VM with a key, no `--force` | cents | Rahul |
| U7 | Gemini: is the API-key path worth it now that the consumer OAuth route is reported gone? | Read Google's current authentication and terms pages (blocked here), one key prompt | cents | agent after allow-list |
| U8 | What drives `fseventsd` at 100 % on the Mac? | Read-only: `sudo fs_usage -w -f filesys` for 60 s during a busy period, count by process | $0 | Rahul |
| U9 | GCE `max-run-duration` with delete-on-terminate: available, and does it fire on spot? | `gcloud compute instances create … --max-run-duration=5m --instance-termination-action=DELETE`, wait, confirm gone | ~$0.01 | agent |
| U10 | Project vCPU quota for Spot in the chosen region and how long a raise takes | Console quota page; request 96 vCPU | $0 | Rahul |
| U11 | GitHub larger runner RAM, plan availability and job max (only if Actions stays in the running) | Read GitHub's runner reference (not fetched here) | $0 | agent |
| U12 | Claude on Vertex AI: models enabled in Rahul's project, tool-use feature parity with the CLI | Enable the model, run one `-p` prompt with `CLAUDE_CODE_USE_VERTEX=1` | cents | Rahul |
| U13 | Anthropic cloud sessions: CPU count of the VM (RAM 16 GB and disk 30 GB are stated, D) and whether IDX can read their status other than by `claude.ai/code` | Read the installed-tools section; `claude --cloud` is the only trigger found | $0 | agent |
| U14 | Does Rahul's Claude plan allow self-hosted environments (Team/Enterprise only, D)? | Look at the plan in claude.ai settings | $0 | Rahul |

## 10. Sources

Direct fetches that worked, read 2026-10-31 (**D**):

- Claude Code authentication (precedence, `setup-token`, `CLAUDE_CODE_OAUTH_TOKEN`, `apiKeyHelper`, cloud sessions use subscription credentials): https://code.claude.com/docs/en/authentication
- Legal and compliance (OAuth vs API key; hosting Claude Code; customer-provisioned keys in a secrets manager): https://code.claude.com/docs/en/legal-and-compliance
- Claude Code in the cloud (limits, rate limits shared, GitHub only, teleport, environment expiry, no separate VM charge): https://code.claude.com/docs/en/claude-code-on-the-web
- Cloud environments (16 GB RAM, 30 GB disk, time limits, network secrets, setup scripts): https://code.claude.com/docs/en/cloud-environments
- Self-hosted environments (Team/Enterprise beta, runner, `--retire-at`, one owner per runner): https://code.claude.com/docs/en/self-hosted-environments
- Run Claude Code programmatically (`-p`, `--bare`, stream-json, `--max-budget-usd`, permission modes): https://code.claude.com/docs/en/headless

Search results and mirrors, vendor page not readable from here (**S**; check against the vendor before relying):

- Daytona limits, read 2026-11-01 (**D**): https://www.daytona.io/docs/en/limits (Tier 1: 10 vCPU; Tier 2: 100 vCPU / 200 GiB RAM / 300 GiB disk after a credit card and a $25 top-up; Tier 3: 250/500/2000; Tier 4: 500/1000/5000). This org's live quotas are not that page: `GET /organizations/<org>/usage`, read-only, 1 Nov 2026 20:08 IST (**measured 1 Nov via API**).
- Daytona per-hour rates are not on the billing page. $0.0504/vCPU-hour and $0.0162/GiB-hour were measured 23 Aug 2026 by our helper (**I** when multiplied out: 8/16 = $0.66/hr, 4/8 = $0.33/hr). Older third-party pages, not used for the cap: https://www.daytona.io/pricing , https://www.agent37.com/blog/daytona-pricing , https://support.daytona.io/articles/7604001034-understanding-daytona-pricing-and-custom-tier-options , https://makerstack.co/reviews/daytona-review/
- Daytona sandbox settings (auto-stop 15 min, auto-delete, ephemeral, labels, volumes, snapshots): https://www.daytona.io/docs/en/typescript-sdk/daytona , https://www.daytona.io/docs/typescript-sdk/sandbox
- Daytona startup claims: https://www.startuphub.ai/ai-news/artificial-intelligence/2026/daytona-vs-e2b-vs-modal-vs-vercel-sandbox-2026.md , https://www.agent37.com/compare/daytona
- EC2 c7i.2xlarge: https://www.doit.com/compute/spot/us-east-1/c7i.2xlarge , https://calculator.holori.com/aws/ec2/c7i.2xlarge/us-east-1 , https://www.devzero.io/instances/aws/c7i.2xlarge
- GCE c3-standard-8 spot: https://calculator.holori.com/gcp/vm/c3-standard-8/us-central1 ; Google's own page: https://cloud.google.com/spot-vms/pricing
- Cloud Run limits and pricing: https://docs.cloud.google.com/run/quotas , https://cloud.google.com/run/pricing
- Fargate and Batch: https://aws.amazon.com/fargate/pricing/ , https://www.vantage.sh/blog/fargate-pricing
- GitHub Actions runner pricing and the self-hosted fee: https://docs.github.com/en/enterprise-cloud@latest/billing/reference/actions-runner-pricing , https://devclass.com/2025/12/17/github-to-charge-for-self-hosted-runners-from-march-2026/ , https://www.techzine.eu/news/devops/137396/github-bends-to-criticism-and-delays-paid-self-hosting-of-runners/
- Grok Build auth (XAI_API_KEY, device auth): https://docs.x.ai/build/enterprise , https://www.layer3labs.io/guides/how-to-use-grok-build
- Gemini CLI auth and terms: https://geminicli.com/docs/get-started/authentication , https://www.geminicli.com/docs/resources/tos-privacy , https://codenote.net/en/posts/gemini-cli-apache-license-tos-gap/
- Cursor CLI headless: https://techdevnotes.com/releases/cursor-docs/20260626-202020Z-6c7064724f5e/content/pages/cli/headless.txt , https://docs.coreweave.com/fr/products/sandboxes/serverless/agents/cursor

The limits page on `www.daytona.io` was read on 2026-11-01. Still blocked from the 31 Oct session, and not re-fetched here: `aws.amazon.com`, `docs.x.ai`, `geminicli.com`, `cursor.com`.

Local: IDX `docs/headless-host.md`, `docs/design/orchestration/plan.md`, `docs/adapters/README.md`, `docs/DEVELOPING.md` ("Where secrets live", "Headless host"), CLAUDE.md rules cited above.
