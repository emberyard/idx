# Live suites

How a hidden-app suite is chosen, how many run at once, and what a red result means. What each suite asserts is the table in `docs/DEVELOPING.md` under "Live checks". These runs start a scratch copy of the app. They do not touch the installed data folder.

**Switched off (IDX-1638, 3 Dec 2026):** no caller starts a suite while `LIVE_SUITES_REQUIRED` in `scripts/live-switch.mjs` is `false`. This page is history until the suite is reworked (IDX-1635).

## Selection

`pnpm live:affected` is `node scripts/live/select-suites.mjs --run`.

The diff is `git diff <base>...HEAD` plus uncommitted files. The default base is `origin/main` (`--base` changes it).

When `scripts/live/coverage-map.json` is under 30 days old, a changed file selects the suites whose recorded set contains that file. A file in no set (docs, tests, tools) selects nothing. A source file the map has never seen, or a map older than 30 days, uses `scripts/live/suite-map.mjs` for that file. The first matching row wins. A path that matches no row is the full set.

`BASE_SHARE` in `select-suites.mjs` is `0.9`. A source file recorded for at least 90% of suites is a base file. A change that touches only base files, plus docs and tests, selects `scripts/live/smoke-suites.json`: `lifecycle`, `switch`, `sidebar`, `dock`, `approvals`, `terminals`, `browsertabs`, `phone`, `usagepage`, `accounts`, `bgjobs`, `layout`.

Flags read in `select-suites.mjs`: `--full` (the release set, measurements left out), `--release-gate` (shared core counts as smoke, implies `--with-smoke`, then drops `RELEASE_POST_PUBLISH`), `--no-coverage` (force the suite-map table), `--base`, `--explain`, `--list`, `--run`, `--except`, `--with-smoke`, `--no-worktree`, `--files`, `--serial` (one suite at a time), `--queue` (wait if another affected-runner holds the lock). An unknown flag exits 2.

Constants at the top of `scripts/live/suite-map.mjs`:

| Name | Suites |
|---|---|
| `SMOKE` | `layout` (added for a runtime renderer change) |
| `RELEASE_SMOKE` | `lifecycle`, `whatsnew`, `layout`, `switch` |
| `RELEASE_POST_PUBLISH` | `display`, `colour`, `calm`, `consistency` |
| `META` | `affected`, `display4`, `batch` (not suites; the loader skips them) |
| `RUN_AS` | `display` starts as `display4` |
| `MEASUREMENT` | `termmem`, `termperf` (never in the full set) |
| `RELEASE_ONLY` | the measurements, plus `chatdogfood`, `chatstream`, `chatworking` |

`packages/protocol/test/live-suites.test.ts` fails when a `live:*` script is unreachable from this table.

Refresh the coverage map with `node scripts/live/record-coverage.mjs --all` (or `--suites a,b`) after `pnpm build`. It refuses when the load is above 8.

## Slots

`scripts/live/slots.mjs` and `scripts/live/live-lock.sh`. How many suites start at once, in order: `IDX_LIVE_SLOTS`, then `SLOTS`, then `scripts/live/live-slots.conf`, else 6. The checked-in conf is `SLOTS=6` and `EXCLUSIVE_MAP=""`. State dir is `/private/tmp/idx-live-slots` (`IDX_LIVE_STATE_DIR` is for tests). The queue is FIFO. `LIVE_PRIORITY=release` jumps ahead of normal waiters and does not preempt a suite that is already running. `--status` prints slots and waiters. Do not copy the lock script under `/tmp`.

One `live:affected` runner at a time (`scripts/live/runner-lock.mjs`, a `mkdir` claim under the state dir). A second `--run` or `--full` exits 1 and names the owner pid. `--queue` waits. A lock whose owner pid is dead, or whose pid was reused by a process that is not the runner, is reaped (`reapStaleRunner`). The same check guards the live step in `scripts/batch/land.mjs`.

## Load guard

`scripts/live/load-guard.mjs`. Before each suite the runner waits while the 1-minute load average is above `LIVE_MAX_LOAD` (default 12). If the load stays above three times that for 60 seconds it throws `LOAD_ABORT`, stops launching, leaves suites that are already running to finish, and the affected run exits 1. `refuseIfBusy` (default max 8, exit 2) is what the coverage recorder and `scripts/live/nightly.sh` use. Each suite command starts with `taskpolicy -b` when `/usr/bin/taskpolicy` exists, otherwise `nice -n 10`. Read each suite's `N/N passed` line. The summary is not only the process exit code.

## Batch

`pnpm live:batch` is `scripts/live/batch-affected.mjs`.

```sh
pnpm live:batch 120 121 feat/foo [--base origin/dev] [--out result.json] [--bisect] [--no-fetch]
```

A number is fetched as `pull/N/head`. Anything else is a local ref or `origin/<name>`. It makes a temporary worktree from the base (default `origin/dev`), merges each ref in order, and leaves out a ref that conflicts (`merge --abort`, reported under `excluded`). The combined diff is selected once, with the same `select()` as `live:affected`. It builds once in that worktree. Each selected suite runs once through `scripts/live/live-lock.sh` (`RUN_AS` applies, so `display` runs as `display4`). A failed suite stays red for every included input whose own diff selects it. If none do, it stays red for every included input. `--bisect` reruns a failed suite with one owning input removed and names a culprit when that removal passes. That pass does not clear the original failure. `waived` is false. A failed build marks the suites `not-run` with reason `build failed`.

`runBatch` writes JSON with `base`, `baseCommit`, `baseTree`, `integration`, `inputs`, `excluded`, `files`, `rule`, `suites`, `results` (each `suite`, `rc`, `status`, `owners`, `waived`, and `reason` when set), `bisect`, `build`, `waived`. `--out result.json` also writes `result.txt` beside it. `finish` removes the worktrees. `parseArgs` has no `--keep` flag. A caller that passes `opts.keep` can leave them.

## Stale processes

There is no `pnpm live:stale` script in the root `package.json`. Three sweeps exist:

- `reapStaleRunner` drops a runner lock whose owner is gone or whose pid was reused.
- The slot queue reaps abandoned slot directories.
- `scripts/live/sweep.mjs --tag <tag> [--kill]` runs after the locked command. `live-lock.sh` sets `IDX_LIVE_TAG` and calls the sweep. Leftover processes fail the run even when the suite itself exited 0.

`scripts/live/stop-all.sh` signals the runner-lock owner and its descendants (SIGTERM, then SIGKILL), removes their slot dirs, and reaps orphans whose command line names this worktree. It prints each pid it killed.

A coverage map older than 30 days is also called stale. Selection then uses the suite-map table.

## Linux

No script in this tree starts a live Electron suite on Linux. The Linux and Windows workflow (`platform.yml`) was removed with the ban on GitHub-hosted runners (ticket 1386).

## Writing a suite

- Get around the app with `scripts/live/nav.mjs` (`nav.chat`, `nav.settings`, `nav.newChat`, `nav.pane`, `nav.projects`, `nav.where`). It acts through the Dev window's store, not visible words, so a rename or a new layout does not break every suite at once. `apps/renderer/src/app/liveNavDom.test.tsx` runs the same page functions in a unit test.
- Read a protocol word table other than `config.ts` with `protocolModule('<name>')` from `scripts/live/protocol-import.mjs`. A plain `import` crashes when that file imports its neighbours as `./x.js`.
- Every run ends with a `coverage:` line: checks run, failed, and the named checks that never ran. A suite is green only with 0 never ran.

## What a failure means

| Result | Meaning |
|---|---|
| `FAIL live:<name>` | That suite's assertions failed. Read the `N/N passed` line in its log. |
| Sweep exit 1 | Processes were still alive after the suite. The lock makes the run red. |
| `LOAD_ABORT` | Load stayed above the abort line. Launching stopped. The affected run exits 1. |
| Runner lock, exit 1 | Another `live:affected` holds the lock. The message names the pid. Stop it with `scripts/live/stop-all.sh`, or pass `--queue`. |
| Unknown `select-suites` flag | Exit 2. |
| `refuseIfBusy` | Exit 2. Load was already above 8, so nightly or coverage recording refused to start. |
| Batch row | Never waived. The inputs that own a red suite stay red until a later full run of that suite. |
| Regression gate, exit 1 | `release/regression` is failure. The draft stays invisible. |
| Regression full set, exit 3 | The gate was green and a later suite failed. `hotfix-ticket.mjs` opens a ticket (or prints the hand steps). If the release is not public yet, `release/regression` is also set to failure. |
| Regression, exit 2 | Usage, the desktop `package.json` version, or HEAD not on the merged release commit. |

A release run sets `LIVE_PRIORITY=release`. `scripts/release/regression.sh` and the pre-tag check set `IDX_LIVE_SLOTS=3` unless the variable is already set. Normal `live-lock` use stays at 6.

## Nightly

`scripts/live/nightly.sh` checks out `origin/main` in `~/idx-nightly`, runs `pnpm install --frozen-lockfile` and `pnpm build`, then `pnpm live:affected --full`, and reruns each failure once alone. The report is `~/Library/Caches/rahul-reset/idx/nightly/<date>.md`. The script exits non-zero only for a suite that fails twice. It refuses when the load is above 8. The LaunchAgent sample in `docs/DEVELOPING.md` must name `scripts/live/nightly.sh` in the checkout that nightly should test.
