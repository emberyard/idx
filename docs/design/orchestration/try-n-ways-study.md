# IDX-597: "Compare run": same task to N agents, compare, keep the winner

Agent-facing. Research only, no build. Fetched 2026-10-31. Tags: **D** vendor doc/changelog/repo read today · **F** vendor forum/staff post · **S** secondary (blog/aggregator) · **U** not found/unverified. Plans read: IDX-704 plan, IDX-625 right-way, IDX-705 landscape, IDX-717 register.

## 0. Answer to Rahul

| Question | Answer |
|---|---|
| Do Cursor / T3 / Codex do it? | **Cursor: yes, with caveats** (`/best-of-n`, models x worktrees; surface support shifting). **Codex: not in the app** (docs silent); a cloud `--attempts 1-4` flag is reported by blogs only **S/U**. **T3: no** (no fan-out in README/composer docs). **Orca: manual recipe**, no compare UI. **GitHub Agent HQ: yes** (assign one issue to Copilot + Claude + Codex, compare draft PRs). |
| Can IDX? | Yes. IDX already owns every session, worktrees (IDX-625) and delegation (IDX-704). A compare run is "N delegates with the same task + a compare view". Nobody does it across **different CLIs, accounts and non-code tasks** with snapshot-safe cleanup. That is the gap. |

## 1. Who does it

| Tool | Same task on N agents/models at once? | Isolation | How compared | Losers cleaned how | Non-code / research | Cost / limits / complaints | Source |
|---|---|---|---|---|---|---|---|
| **Cursor** | **Yes**: `/best-of-n sonnet, gpt, composer <task>`; same task, multiple models in parallel **D** | One git worktree per model; `.cursor/worktrees.json` for setup **D/S** | Parent agent comments on results; pick one or merge parts into one commit **F** | Not documented for best-of-n; related: archiving deleted a dirty worktree without confirm; 50 GB / 25-count cap deletes oldest even if in use (IDX-705 §1.3) **F** | No: Git-backed workspaces only **F** | Status shaky: 3.0 "deprecated the previous worktree and best-of-n selection from the Editor" **D**; staff 2026-06-18: checkbox gone, `/best-of-n` needs Git-backed editor workspace, "isn't currently exposed" in Agents view **F**; bugs: no Plan mode, falls back to single agent (2026-04) **F**; "burns unnecessary tokens" (Opus), no worktree indicator **F** | [changelog 3.0](https://cursor.com/changelog/3-0), [forum 161255](https://forum.cursor.com/t/has-the-use-multiple-models-best-of-n-feature-been-removed/161255), [forum 156507](https://forum.cursor.com/t/cursor-3-worktrees-best-of-n/156507) |
| **GitHub Agent HQ / Copilot** | **Yes**: assign one issue to Copilot, Claude, Codex, or all three; each opens a draft PR **D** | Each agent in its own Actions-run environment, own PR **D/S** | Human compares draft PRs; follow-ups via @mention **D/S** | PRs closed by you | No: issue/PR based | One premium request per session (preview); Claude/Codex need Pro+/Enterprise (later Business/Pro) **D**; admin must enable | [changelog 2026-02-04](https://github.blog/changelog/2026-02-04-claude-and-codex-are-now-available-in-public-preview-on-github/), [2026-02-26](https://github.blog/changelog/2026-02-26-claude-and-codex-now-available-for-copilot-business-pro-users/) |
| **Orca** (stablyai) | **Manual recipe**: three worktrees, three different CLIs, "paste the same prompt into all three" **D** | Git worktree each | Split panes to watch; review each diff side by side by eye; "Annotate AI Diff" **D** | **Delete the two other worktrees: "one click removes the worktree and branch"** (no snapshot mentioned) **D** | Code only | Says parallel is cheaper than sequential retries; agreement = likely right, disagreement = hard parts **D**; no limits listed | [recipe](https://www.onorca.dev/docs/recipes/parallel-agents), [repo](https://github.com/stablyai/orca) |
| **OpenAI Codex app** | **No built-in** (worktree page silent) **D**. Cloud CLI `--attempts 1-4`, `codex cloud diff/apply` reported by a blog and a source mirror **S/U**; official cloud page has no mention **D** | Worktree per chat (keeps 15 newest); cloud container per task | Manual diff | **Snapshot before deleting a managed worktree**, restore on reopen; pinned/in-progress never auto-deleted **D** | Cloud is repo-based | Attempts = N x tokens, no published per-attempt price **S** | [worktrees](https://learn.chatgpt.com/docs/environments/git-worktrees), [cloud](https://learn.chatgpt.com/docs/cloud), [blog](https://codex.danielvaughan.com/2026/04/01/codex-cloud-exec-best-of-n-attempts/) |
| **T3 Code** | **No** found: README, composer doc, handoff doc say nothing on fan-out **D**. Has outside-agents MCP (start/message threads) and portable handoff (switch provider, bounded history) **D** | Worktree per thread | n/a | n/a | n/a | "Very very early" **D** | [repo](https://github.com/pingdotgg/t3code), `docs/user/composer.md`, `portable-handoffs.md` |
| **Claude Code** | **No same-prompt fan-out.** Agent view: each prompt starts its own session; no "send to many" **D**. Agent teams (experimental): parallel teammates on **different angles**; "competing hypotheses" debate is the closest **D** | Agent view: auto worktree in `.claude/worktrees/` before edits; outside git no isolation **D** | Lead synthesizes; for hypotheses teammates challenge each other **D** | `claude rm` keeps worktree if uncommitted or unsaved commits; agent view delete removes it incl. uncommitted **D** | **Yes** (teams "strongest for research and review") | "significantly more tokens"; start 3-5; each session bills subscription quota independently **D** | [agent-teams](https://code.claude.com/docs/en/agent-teams.md), [agent-view](https://code.claude.com/docs/en/agent-view.md) |
| **Conductor** | **No** feature; docs: separate workspaces suit side-by-side attempts; shared workspace can "compare approaches" but agents edit same files **D** | Branch + working tree per workspace | Manual | "After choosing a result, you can archive the other attempts or copy useful context into the winning workspace" **D** | Code | n/a | [parallel-agents](https://www.conductor.build/docs/core/parallel-agents) |
| **Augment Intent** | **No** compare; coordinator + implementors + **verifier** against spec **D** | Worktree per workspace | Verifier vs spec | n/a | Code | n/a | [blog](https://www.augmentcode.com/blog/intent-a-workspace-for-agent-orchestration) |
| **Devin** | Parallel sessions (Feb 2026), proposes sessions for approval, `wait for all`; docs examples = same task across **modules**, not competing attempts **S** | VM per session | Manual PR review | n/a | Code | ACU billing multiplies by N **S** | [advanced mode](https://docs.devin.ai/enterprise/features/advanced-mode), [agentmarketcap](https://agentmarketcap.ai/blog/2026/04/10/devin-parallel-sessions-multi-agent-concurrency) |
| **Factory / Jules** | No best-of-N found **U** (Jules V2 announced I/O 2026, secondhand only) | cloud VM | n/a | n/a | n/a | n/a | searches 2026-10-31 |
| **LMArena family** (Code Arena, WebDev Arena, Copilot Arena) | **Yes, but evaluation, not work**: one prompt, two anonymous models, community votes; Copilot Arena = paired completions in VS Code **D/S** | E2B microVM per generated app | Human vote (Bradley-Terry) | Discarded | Web apps | Not a workflow | [arena.ai webdev](https://arena.ai/blog/webdev-arena), [e2b](https://e2b.dev/blog/how-lmarena-collaborated-with-e2b-to-build-llm-web-development-evals) |

## 2. What works / what fails (evidence)

| Works | Evidence |
|---|---|
| Different CLIs on the same prompt to learn where the hard parts are | Orca recipe (agreement = confident, disagreement = hard); Willison "scout" (IDX-705 §3.1) |
| One parent group that comments on results and can merge parts | Cursor design **F** |
| Snapshot before delete | Codex **D** |
| Research tasks fit parallel better than code edits | Claude agent-teams doc ("start with research and review") **D** |

| Fails / complaints | Evidence |
|---|---|
| Feature churn: Cursor removed/hid it twice in 2 months | forums **F** |
| Cleanup deletes live work | Cursor forum threads (IDX-705 §1.3) **F** |
| Token burn x N, no estimate before run | Cursor forum **F**; Claude teams doc **D** |
| Review is the bottleneck: N diffs = N reviews | IDX-705 §3.2 (Superset 5-7, Willison) **D/S** |
| No visual cue which chat is a worktree/variant | Cursor forum **F** |
| Non-git tasks unsupported by most | Cursor, Codex cloud, Copilot **F/D** |
| Auto "winner" hides disagreement | Orca treats disagreement as signal **D** |

## 3. Recommended IDX design: "Compare run"

| # | Piece | Design |
|---|---|---|
| 1 | Start | Composer action "Compare": one prompt, pick N (default **3**, max 5) lanes; each lane = CLI + model + account. Presets: "my 3 CLIs", "same CLI, 3 models". Shows **expected quota use per lane** before send. |
| 2 | Lanes | Each lane is a normal IDX child chat (IDX-704 `delegate`) under one **parent group** "Compare: <task>". One sidebar row, expandable; nothing scatters. Label "Compare 2/3" on each. |
| 3 | Isolation | Code: IDX-625 worktree per lane. Research / non-git: **shared read-only** (no edit tools) is the default and costs nothing; if lanes must write, APFS clone (0.4 s measured for 2k files, IDX-625). One writer per folder rule kept. |
| 4 | Compare view | Columns per lane: final answer (verbatim), files changed + diff, test result, wall time, tokens/turns (cost shown only when known, never 0), status. Highlight **agreement / disagreement** (shared claims vs unique claims; computed from text overlap only, no model). Optional **judge** = a read-only extra chat (other CLI) Rahul starts by a click; its verdict is labelled "opinion", never auto-picks. |
| 5 | Pick winner | "Keep this": winner continues as the parent's main chat/branch (PR with ticket key per existing rules). Others archived (chats never deleted), **snapshot of each copy taken, then copy removed only on Rahul's click** (Codex pattern); branches kept until he deletes. Undo = restore snapshot. |
| 6 | Quota guard | Subscription accounts only, automatic. Gate by account 5 h / 7 d meters (IDX-704 §4.4). Metered / API / Bedrock never automatic; click per lane. Banner: "N lanes = about N x one run". Fan-out guard: counts against the 4/8 caps; lanes queue past them. A compare run always asks first; never auto-triggered by a main chat. |

## 4. Phases (agent hours; expected = gut x 0.3-0.5)

| Phase | Scope | Gut h | Expected agent h | Rahul min | Depends on |
|---|---|---|---|---|---|
| P0 Capture | Check each CLI can run read-only headless with same prompt; confirm worktree/clone create+snapshot timings; read-only enforcement per CLI | 2 | 0.7-1 | 0 | IDX-625 P1 (worktree + shadow snapshot) |
| P1 Group + lanes (research-first MVP) | Parent group row, N lanes via `delegate`, shared read-only, quota meter preview, queue | 6 | 2-3 | 10 | **IDX-704 P2** (parent_id, delegate, caps, gate) |
| P2 Compare view | Columns, time/tokens, agreement highlight, keep-winner, archive losers | 6 | 2-3 | 15 | P1 |
| P3 Code lanes | Worktree per lane, diff + test column, snapshot-before-remove, restore | 5 | 1.5-2.5 | 10 | IDX-625 P1-P2, P2 |
| P4 Judge lane | Optional read-only judge chat, labelled opinion | 2 | 0.7-1 | 5 | P2 |
| P5 Live test | Sandbox: 3 CLIs x research prompt; 3 lanes x small code task; cleanup + restore | 3 | 1-1.5 | 15 | P3 |
| **Total** | | **24** | **8-12** | **~55** | wall-clock ~5-6 h with 2 agents once IDX-704 P2 and IDX-625 P1 land |

Order tip (Rahul-first): P1+P2 give research compare (his stated example) without waiting for worktrees.

## 5. Decisions (default first)

| # | Decision | Default |
|---|---|---|
| D1 | Start with research (shared read-only) before code lanes? | **Yes**: P1-P2 first, code lanes P3 |
| D2 | Default N and cap | **3 default, 5 max**, counts against 4/8 caps |
| D3 | Judge lane | **Optional click, never automatic, never picks the winner** |

## 6. Unknowns

| Unknown | Settle |
|---|---|
| Codex cloud `--attempts` is not in official docs (blog + mirror only) | `codex cloud exec --help` once installed (not on this Mac) |
| Cursor best-of-n current state in latest build | Test in Cursor if installed; forum says editor-only, Git-backed |
| T3 docs not fully read (only README, composer, handoff) | read `thread-sidebar.md`, `outside-agents.md` |
| Jules V2 / Factory / Augment multi-attempt | vendor changelogs; searches found nothing |
| Per-CLI read-only enforcement in headless mode | P0 |
| Real quota cost per lane | measure in P5 with the usage ledger |
