# Release runbook

What a release does today. The header of `scripts/release/release.mjs` and `scripts/release/parallel-policy.mjs` are the source for the coordinator. `.github/workflows-mac/release.yml` is the source for what the tagged build uploads. `docs/DEVELOPING.md` keeps the longer history and the measured speed table. When an older sentence there disagrees with this page, follow this page and the scripts.

**Live suites are switched off (IDX-1638, 3 Dec 2026).** While `LIVE_SUITES_REQUIRED` in `scripts/live-switch.mjs` is `false`, steps 7c (pre-tag live check) and 8b (regression) are skipped and the publish needs the draft's 5 assets and the `full-gate` record only. The text below describes the switch-on order.

Run it only when the owner says release. Needs git, `gh` (authenticated), pnpm, and Node 22.

## Command

```sh
node scripts/release/release.mjs <version> --ticket IDX-n [--dry-run] [--local-tests] [--serial] [--no-phone] [--no-regression] [--skip-pretag] [--skip-gate] [--date YYYY-MM-DD] [--interval 20]
```

`--dry-run` prints every step and both timelines. It writes no file, branch, pull request, or tag.

## Two switches named parallel

They are different.

1. Coordinator order, `resolveParallel` in `scripts/release/parallel-policy.mjs`. Parallel is the default. The tag is pushed right after the squash-merge. `--serial` or `IDX_RELEASE_SERIAL=1` waits for the post-merge `gate`, then tags. An explicit `--serial` wins over `--parallel`. This function does not read the GitHub variable below.
2. Repo variable `RELEASE_PARALLEL`, read by `.github/workflows-mac/release.yml`. When it is the string `true`, the Release job uploads a draft and, once the CI gate is green, dispatches `promote.yml`. Any other value, including unset, does not dispatch `promote.yml`. In that branch the job publishes the draft itself only when `release/regression` is already `success` and the CI gate is green. Otherwise it leaves the draft and exits 0. The current value of the variable was not read in this pass (`gh variable get RELEASE_PARALLEL --repo emberyard/idx`).

`regressionStartDecision` starts `scripts/release/regression.sh` after the tag push in both the parallel order and the serial order. `--no-regression` or `IDX_RELEASE_REGRESSION=off` skips that start. Nothing publishes until `release/regression` is success. The coordinator never passes `--waive`.

## Steps

Numbers match the header of `scripts/release/release.mjs`.

1. Preflight. Clean tree, `origin/main` fetched with tags, version newer than root `package.json`, tag not taken, a `// NEXT (not yet released)` entry or changelog fragments exist.
2. Branch `feat/IDX-n-release-v<version>` off `origin/main`.
3. Bump. The files in `RELEASE.bumped`, the README header line (`macOS, Apple Silicon · vX.Y.Z`), changelog NEXT folded into this version (or an entry built from fragments when the file has no NEXT marker), the previous release added to `ROLLBACK.knownSchemas`, fragment files deleted. The comment above `RELEASE.bumped`, and the matching comment in `scripts/ci/classify-changes.mjs`, still say 12. The array has 13 paths.
4. Cheap checks, always: `node scripts/check-readme-version.mjs`, `node scripts/check-rollback-schemas.mjs`, `node scripts/release-notes.ts --check`, `node scripts/compat/snapshot.mjs --check`. `pnpm typecheck`, `pnpm test` and `pnpm build` run only with `--local-tests`. `--skip-gate` forces those three off.
5. One commit `IDX-n Release v<version>: version bump`, push, `gh pr create`.
6. Actions off (IDX-1634): `scripts/release/local-proof.mjs` proves the PR head instead: a `full-gate` record for exactly that commit, or the script runs `node scripts/release/local-proof.mjs gate` now. Nothing is merged unless it is proven. Actions on: wait for `gate` and `ticket-key`. A version-bump pull request takes the fast lane in `scripts/ci/classify-changes.mjs` when the branch is `feat/<KEY>-release-v<semver>`, the title is `<KEY> Release v<semver>: version bump`, it is not from a fork, and the changed files are exactly the bump set. Then `check` and the renderer shards are skipped and `release-bump-fast` runs. `gate` is green on that lane only when `release-bump-fast` succeeded. Any failed or cancelled check stops the script. Do not wait for a CI run on `main` before this step. The script prints `phase-time <phase> <seconds>s` lines for `checks-wait`, `merge`, `tag` and `build`.
7. Squash-merge: `gh pr merge --squash --delete-branch --match-head-commit <sha>`. Never `--admin`. If that call errors because GitHub already deleted the branch, the script reads the pull request state. Merged means continue. Anything else stops. If the head moved, the checks are polled again and nothing is tagged.
7b. Phone. If phone code changed since the last release (`scripts/release/phone-policy.mjs`), `scripts/release/phone-build.sh` starts in the background and the log path is printed. `--no-phone` or `IDX_RELEASE_PHONE=off` skips it. A failed phone build does not fail the release.
8. Tag and push. Parallel (the coordinator default) tags immediately. The build uploads a draft while the post-merge `gate` runs. The live feed stays until publish is allowed. `--serial` waits for `gate` on the merge commit (`scripts/release-gate-status.sh`), then tags.
8b. Regression, both orders. `scripts/release/regression-start.sh` uses its own worktree at the merge commit. Log: `/tmp/idx-regression-<version>.log`. The one-line result is printed at the end. It never waives.
9. `scripts/release/release-watch.sh <version>` (Actions off: no Release-run rows; it checks the `pretag` local record before it promotes; `--feed-only` only verifies the published feed, hashes, staple and Gatekeeper). Parallel passes `--parallel` (`watchArguments`), which waits for the post-merge gate before promote. The watch is read-only apart from asking `promote.yml` (or `promote.sh` if that dispatch fails) once the gate is green and the regression is success. `--skip-regression` on the watch is the hand-typed waiver. It prints WAIVED. The coordinator never passes it.

`publishDecision`: publish only when the CI gate is `green` and `release/regression` is `success`. A red gate is refused. A pending gate or a pending regression waits. A failed regression is refused. `--skip-regression` is the only waiver, and it still needs a green gate.

## Files the bump touches

`RELEASE.bumped`:

- `package.json`
- `apps/desktop/package.json`
- `apps/host/package.json`
- `apps/phone/package.json`
- `apps/renderer/package.json`
- `packages/acp/package.json`
- `packages/adapter-claude/package.json`
- `packages/adapter-cursor/package.json`
- `packages/adapter-gemini/package.json`
- `packages/adapter-grok/package.json`
- `packages/adapter-opencode/package.json`
- `packages/protocol/package.json`
- `packages/tokens/package.json`

The fast-lane file set also includes the README header, `packages/protocol/src/config.ts` (a new `ROLLBACK.knownSchemas` row), `packages/protocol/src/changelog.ts`, deleted `packages/protocol/changelog.d/*.json` fragments, and one new `packages/protocol/fixtures/host/<semver>.json`. One extra file, or a changed line outside the bump lines, is the full CI lane.

Absent from `RELEASE.bumped`: `apps/mobile/package.json`, `packages/phone-core/package.json`, `packages/salvage/pty/package.json`, `packages/adapter-kimi/package.json`, `packages/adapter-codex/package.json`, `packages/adapter-dsh/package.json`, `packages/link/package.json`, `packages/mcp/package.json`, `services/relay/package.json`. The comment on `RELEASE.bumped` names the first three of those as outside the flow. The others are absent from the array as well.

Before the bump, `pnpm check:harness-versions` prints the pinned Agent SDK and the verified Claude Code, Gemini CLI and Antigravity versions next to the latest on npm or GitHub. `--strict` exits 1 when a latest stable is newer. A newer release is a prompt to re-verify, then bump the pin in its own small pull request. pnpm's `minimumReleaseAge` refuses a release under a day old.

## Pre-tag check and result reuse

`release.mjs` runs `scripts/release/pretag-check.mjs` unless `--skip-pretag` or `--dry-run`. The selector is the release-gate set against the last published tag (`publishedBase`: the feed's latest tag when that tag is reachable from the head, otherwise the newest merged `v*` tag). It sets `LIVE_PRIORITY=release` and `IDX_LIVE_SLOTS=3` unless slots were already set.

After the live run, success or failure, it writes `os.tmpdir()/idx-pretag-result.json` (`RECORD_VERSION` is 1 in `scripts/release/pretag-reuse.mjs`: commit, tree, each listed suite as `pass`, `fail` or `absent`, and `at`). Node's `os.tmpdir()` follows `TMPDIR`, so the directory is the process temp dir, not a hardcoded `/tmp`. If the write throws, the script logs that the regression will run the suites, and the suite result still stands. Exit 0 when every suite is green, or when `--list`, `--dry-run`, or an empty selection returns early. Exit 1 when a suite is red: nothing is tagged. Exit 2 on a bad argument or when no published tag is reachable. `--skip-pretag` skips the live run. The call site in `release.mjs` warns. The comment there says three green pull requests broke a release this way.

`scripts/release/regression.sh` reads that record. A suite is skipped only when the record is usable (version 1, 40-hex commit and tree, a parseable `at`, each suite `pass`, `fail` or `absent`), the commit matches, the tree matches, the tag is that commit, and that suite was recorded `pass`. A fail, an absent suite, a missing file, a schema mismatch, or a commit, tree or tag mismatch runs the suite as before. There is no flag and no environment variable that turns reuse off.

## Regression

```sh
scripts/release/regression.sh <version> [--tier both|gate|full] [--no-promote] [--dry-run] [--waive "reason"] [--relates IDX-n]
```

Run it on the merged release commit (`apps/desktop` `package.json` version must match, and HEAD must be on `origin/main`). Default tier is `both`.

- Gate. `node scripts/live/select-suites.mjs --release-gate --base <previous v* tag> --run`. Posts commit status `release/regression` (`pending`, then `success` or `failure`). On success it calls `scripts/release/promote.sh`.
- Full. The rest of the full set after the gate, or the whole set with `--tier full`. Posts `release/regression-full`.
- Exit 0 when the requested tiers are green. Exit 1 when the gate fails (nothing published). Exit 3 when the gate is green and the full set fails. Exit 2 on bad usage or the wrong checkout.
- A full-set failure runs `scripts/release/hotfix-ticket.mjs`. That needs `~/.atlassian-token`. Without it, the script prints what to open by hand. If the release is not public yet, the same failure sets `release/regression` to `failure`, so publish stays stopped.
- `--waive "reason"` posts a gate success without running (description names who waived it). A person types it.
- `--dry-run` runs and posts nothing.

The gate leaves out `RELEASE_POST_PUBLISH` (`display`, `colour`, `calm`, `consistency`). Those run in the full tier. `display` starts as `display4`. Measurements (`termmem`, `termperf`) stay out of the full set.

## Publish

GitHub Actions is off (IDX-1282): cut a stable build with `scripts/release/local-release.sh` and upload it with `scripts/release/local-publish.sh`; see [RELEASING-LOCALLY.md](RELEASING-LOCALLY.md). The workflow description below is the history of what those scripts replace.

`.github/workflows-mac/release.yml` runs on a tag `v*` on the self-hosted macOS ARM64 runner: install, typecheck, build, then tests only when CI's `gate` is not already green on that commit. It signs, notarizes, staples, and uploads to a draft on `emberyard/idx-releases`. With `RELEASE_PARALLEL=true` the upload stays a draft and a later step asks `promote.yml` when the gate is green. The release notes come from the changelog entry (`scripts/release-notes.ts`).

`workflow_dispatch` on that workflow runs only when the input `dry_run` is true. That path builds and prints step timings. It does not sign, notarize, upload, or touch the feed. The workflow says GitHub offers the input once the workflow on the default branch has it.

`.github/workflows-mac/promote.yml` and `scripts/release/promote.sh <tag>` flip the draft to published and Latest only when all 5 assets are present and `release/regression` is `success` on the tagged commit. Latest never moves backwards. An early call prints `NOT_READY` and changes nothing. Whichever of the build and the regression finishes last does the flip. Rollback of a bad regression is to leave the draft invisible and cut the next version. If a dispatch fails, run `scripts/release/promote.sh <tag>` (`--dry-run` shows the gates).

`release-watch.sh` checks the run, the signing steps, `release/regression`, the release promoted as Latest with 5 assets, the public feed `latest-mac.yml`, the DMG and zip sha512 and size, and the DMG staple, Gatekeeper and signature. Exit 0 only when every row passes. It also shows the post-publish full-set status. Knobs: `--pr <N>`, `--interval 15`, `--max-min 60`, `--no-download`.

Secrets on the repo, by name: `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `CSC_LINK`, `CSC_KEY_PASSWORD`, `GH_PAT` (write access to `emberyard/idx-releases`).

Updater: `autoInstallOnAppQuit = false`. Install only through `quitAndInstall(true, true)`.

After it publishes, `scripts/post-install-check.sh` checks the installed app read-only (version, Gatekeeper, notarization, stapling). It does not launch the app. Before a restart, look at the database read-only (`sqlite3 -readonly "$HOME/Library/Application Support/IDX/idx.db"`). Migrations run on the first start of the new version.

## Not verified in this pass

- The current GitHub value of `RELEASE_PARALLEL`.
- The body of `release.mjs` past the header, the bump helpers, and the `--skip-pretag` call. The step list above is that header plus `parallel-policy.mjs`.
- `promote.sh` and `promote.yml` past the contract stated in `regression.sh`, `release-watch.sh`, and the Release workflow comments (5 assets, regression success, never move Latest backwards, idempotent, `NOT_READY` changes nothing).
