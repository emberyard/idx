# Releasing a stable IDX locally (no GitHub Actions)

Ticket IDX-1282. GitHub Actions is off for good. The stable build is cut on the owner's Mac with two commands. Nothing here runs by itself.

```
scripts/release/local-release.sh [--commit <ref>] [--version <x.y.z-dryrun>] [--out <dir>] [--no-notarize] [--live-checks]
scripts/release/local-publish.sh <version> [--yes-publish]
```

`local-release.sh` builds, signs, notarizes, staples, packages and writes the update feed into `~/Library/Caches/idx-release/<version>/` (outside the repo). It never uploads, tags or pushes. `local-publish.sh` is the only step that uploads: without `--yes-publish` it prints what it would do and stops; with it, it creates a DRAFT on `emberyard/idx-releases` and uploads the five files. Making the draft Latest (what users receive) stays `scripts/release/promote.sh <version>`.

Set `IDX_HEAVY_GATE` to a slot script (for example the night `slot.sh`) so installs, builds and tests share the Mac politely.

## What it does, in order

| # | Step | Old workflow | Local today |
|---|---|---|---|
| 1 | Pick commit and version (`apps/desktop/package.json` at that commit; `--version X-dryrun` for trials) | tag = version check | yes |
| 2 | Clean detached worktree at that commit, `pnpm install --frozen-lockfile` | checkout + install | yes |
| 3 | Credentials: Developer ID identity from the login keychain, notarization key from the vault | repo secrets | yes (see below) |
| 4 | `pnpm typecheck` and `pnpm build` | same | yes |
| 5 | Unit suites in the background (`pnpm -r test`; `--live-checks` adds `live:affected --full`) | "Tests" step, skipped when CI gate was green | yes; replaces the CI gate |
| 6 | `electron-builder --mac --arm64 --publish never`: sign (Developer ID, hardened runtime), notarize and staple the app | `package:release` | yes |
| 7 | `finalize-dmg.ts`: notarize and staple the DMG, rebuild blockmap and `latest-mac.yml` entry | same | yes |
| 8 | Release notes into `latest-mac.yml` (`scripts/release-notes.ts`) | same | yes (needs a changelog entry for real releases) |
| 9 | Copy the five files, write `SHA256SUMS`, validate the feed against the files | (not done) | yes |
| 10 | Verify the shipped zip and DMG: codesign, spctl, stapler, DMG mounts, app starts on a private data dir | `post-install-check.sh` after publish | yes |
| 11 | Write `manifest.json` (commit, version, notarized, ready, step times) | (not done) | yes |
| 12 | Create the draft release and upload five assets | `gh release create --draft` + `upload` | `local-publish.sh --yes-publish` (owner) |
| 13 | CI `gate` check on the commit | `release-gate-status.sh` | replaced by step 5 and the local gate; IDX-1634: `release.mjs`, `promote.sh` and `release-watch.sh` read the local proof record (`scripts/release/local-proof.mjs`) when Actions is off; promote.sh still reads `release/regression` |
| 14 | Regression on the tag, then draft to Latest | `regression.sh`, `promote.yml` | `regression.sh` and `promote.sh` are shell scripts, not Actions; they still need the tag on `emberyard/idx` |
| 15 | Phone build (TestFlight) | release.mjs 7b | unchanged, separate |

Shipped assets (arm64 only, as before): `IDX-<v>-arm64.dmg`, `.dmg.blockmap`, `IDX-<v>-arm64-mac.zip`, `.zip.blockmap`, `latest-mac.yml`. Exit codes: 0 ready, 3 signed but not notarized, 4 cannot sign, 5 a check failed.

## Credentials

- Signing: the "Developer ID Application: Rahul Soni (83QS27FD9B)" identity is in the login keychain (the Nightly build already uses it). The vault holds a backup as `dev-apple-developer-id-p12`.
- Notarization: the App Store Connect API key (`asc-api-key-id`, `asc-api-issuer-id`, `asc-api-key-p8`, the same key `apps/mobile/scripts/testflight.sh` uses) works with `xcrun notarytool` (checked with `notarytool history`, which Apple accepted). electron-builder and `finalize-dmg.ts` both take it (`APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`). The vault also holds an Apple ID plus app-specific password (`dev-apple-notarize`) as a fallback that `finalize-dmg.ts` still understands. The key file is written to a temporary file with mode 600 and removed on exit.
- Upload: the Mac's `gh` login can push to `emberyard/idx-releases` (public repo), so `gh release create` from the Mac is enough. No Actions are involved.

### Environment variables to export first (no defaults; each script stops with a clear line when one is unset)

| Variable | Used by | What it is |
|---|---|---|
| `IDX_VAULT_PROJECT` | `scripts/release/local-release.sh`, `apps/mobile/scripts/testflight.sh`, `apps/mobile/scripts/nightly-build.mjs` | The GCP project that holds the secret-manager entries named below |
| `IDX_VAULT_GCLOUD_CONFIG` | the same three | The gcloud config folder (becomes `CLOUDSDK_CONFIG`) signed in to that project |

## What stable still needs

1. A commit with the real version. `dev` carries 0.1.85 in `apps/desktop/package.json`; the version bump and changelog entry are made by `release.mjs` on `main`. A real build refuses a version override and needs a changelog entry for its version.
2. `main`. A real build must be a commit on `origin/main` (or `--allow-off-main`). `main` requires `gate` and `ticket-key`, with admins enforced, and those never report now. Options (not applied here):
   - A: owner temporarily removes the two required checks, merges one promotion PR, restores them.
   - B: a local script posts `gate` and `ticket-key` commit statuses after the local gate passes (statuses are not Actions); no protection change.
   - C: skip `main` for this release: make the bump commit on `dev` through the local gate, build it with `--allow-off-main`, tag that commit on `emberyard/idx`. Fastest; `main` falls behind.
3. The tag `v<version>` on `emberyard/idx` and the `release/regression` commit status, which `promote.sh` reads. Tags and statuses are plain git and API calls, not Actions.
4. Hosting: GitHub Releases on `emberyard/idx-releases` is both the download page and the updater feed (`electron-updater` reads the Latest release's `latest-mac.yml`). The tracked releases repo is public. For a prospect, link `https://github.com/emberyard/idx-releases/releases/latest` once a release is promoted.

## Owner-only

- Choose the `main` option above and the commit to ship.
- Run `local-publish.sh <version> --yes-publish`, then `promote.sh <version>` when satisfied.
- Anything that asks for a password or Apple 2FA (none is needed today).

## GitHub Actions on the owner's Mac Studio only (prepared, off)

**IDX-1423 (1 Dec 2026): the repo is public, so these workflows moved to `.github/workflows-mac/`, a folder GitHub never reads. This whole section describes that disabled folder and is the record of the old Mac-only plan; do not follow its switch-on steps. The public repo's checks and the switch-on steps are in docs/WORKFLOW.md "Hosted checks".**

Ticket 1386. Actions is OFF on `emberyard/idx` and on the org (`enabled_repositories: none`) since 21 Nov. The workflow files are ready for the day it is switched on, and then every job runs on the self-hosted runner `mac-studio-emberyard` (org runner group "Default", labels `self-hosted, macOS, ARM64`), never on a GitHub-hosted machine. Self-hosted runner minutes are free per GitHub's billing page (read 24 Nov 2026: https://docs.github.com/en/billing/concepts/product-billing/github-actions).

| Workflow | Trigger | Jobs (check names) | What runs |
|---|---|---|---|
| `workflows-mac/ci-dev.yml` | PR into `dev` (not docs-only) | `ticket-key`, `gate` | seconds-long checks only: the no-hosted-runners guard, the changelog fragment, the docs pack. Typecheck and tests stay in the local merge gate (`scripts/dev/gate.mjs`) so the Mac does not run them twice |
| `workflows-mac/ci.yml` | PR into `main`, push to `main` | `ticket-key` (PR), `gate` | the full suite: static release checks, typecheck, build, headless smoke, every test suite; promotion checks on a PR |
| `release.yml`, `promote.yml`, `nightly.yml` | `workflow_dispatch` only, `confirm=run` | as before | inert: releases are `local-release.sh` / `local-publish.sh` / `promote.sh`, the Nightly is the launchd updater |

Rules, enforced by `scripts/ci/no-hosted-runners.mjs` (gate always set, `pnpm lint`): `runs-on` exactly `[self-hosted, macOS, ARM64]`; no reusable-workflow jobs, runner matrices, containers or services; no artifacts, no actions cache, no `actions/setup-*` or `pnpm/action-setup` (`scripts/ci/mac-toolchain.sh` uses nvm's node and corepack's pnpm with the network off); a `timeout-minutes` on every job; top-level `permissions: contents: read`; no `pull_request_target`; no secrets in PR jobs. Heavy steps go through `scripts/ci/heavy.sh` (nice 10, capped workers, HOME and TMPDIR in the job's temp folder, refuses to run outside the runner's work folder or in `~/idx-wt/nightly`; set `IDX_SLOT_SH` in the runner's `.env` to share the heavy-job slots). One runner runs one job at a time: CI waits while another job holds it.

No dialogs on the owner's screen: the runner runs as the owner's login user on his desk Mac, so anything a job starts can draw on it. PR jobs run no live suites and open no app window (`IDX_HIDE_WINDOWS=1`, no Electron binary is fetched); headless Chrome in checks starts with `--use-mock-keychain --password-store=basic` (#1341; without it a check put "Keychain Not Found" dialogs up on 24 Nov). The only full guarantee is a runner registered under a separate macOS user with no GUI session (owner decision, not done).

The guard only checks the files on the branch. A pull request that edits a workflow back to `ubuntu-latest` would run that edit before any check fails it, so the org setting in step 1 below is the real lock.

### Switch on, in order (each with its undo)

| # | Step | Command or place | Undo |
|---|---|---|---|
| 1 | Org: disable standard GitHub-hosted runners | Org Settings, Actions, General, "Standard hosted runners": Disable for all repositories (Team and Enterprise plans; emberyard is on Enterprise). Changelog 25 Jun 2026: https://github.blog/changelog/2026-06-25-more-control-over-your-github-hosted-runners | same page, enable |
| 2 | Budgets at $0 with a hard stop: Actions, and Packages (shares the storage allowance) | Org (or enterprise) Billing & Licensing, Budgets and alerts, New budget, Product-level, Actions, $0, tick "Stop usage when budget limit is reached"; same for Packages. https://docs.github.com/en/billing/how-tos/set-up-budgets | delete the budget |
| 3 | Delete the old Linux caches (21 entries, 11.3 GB, all `node-cache-Linux-x64-pnpm-*` from 20-21 Nov) | `gh cache delete --all -R emberyard/idx` | none needed |
| 4 | Runner group: only this repo, never public repos | `gh api -X PATCH orgs/emberyard/actions/runner-groups/1 -f visibility=selected -F allows_public_repositories=false` then `gh api -X PUT orgs/emberyard/actions/runner-groups/1/repositories/1413548678` | `-f visibility=all` |
| 5 | Org: allow Actions for this repo only | `gh api -X PUT orgs/emberyard/actions/permissions -f enabled_repositories=selected -f allowed_actions=selected` then `gh api -X PUT orgs/emberyard/actions/permissions/repositories/1413548678` | `gh api -X PUT orgs/emberyard/actions/permissions -f enabled_repositories=none` |
| 6 | Repo: enable, GitHub-owned actions only (the workflows use `actions/checkout` only) | `gh api -X PUT repos/emberyard/idx/actions/permissions -F enabled=true -f allowed_actions=selected` then `gh api -X PUT repos/emberyard/idx/actions/permissions/selected-actions -F github_owned_allowed=true -F verified_allowed=false` | `gh api -X PUT repos/emberyard/idx/actions/permissions -F enabled=false` |
| 7 | Prove it: open a small PR into dev, then `gh run list -R emberyard/idx -L 3` and `gh api repos/emberyard/idx/actions/runs/<id>/jobs --jq '.jobs[] \| [.name,.runner_name,.conclusion]'`: every job must name `mac-studio-emberyard` | | step 6 undo |

Turn off at any time with the step 6 undo (or step 5 for the whole org). Nothing else needs changing.

Never make this runner available to a public repository: a public repo's pull request can run any code on the owner's Mac. `emberyard/idx-releases` is public. Check: `gh api orgs/emberyard/actions/runner-groups --jq '.runner_groups[] | [.id,.name,.visibility,.allows_public_repositories]'` must show `false` for every group (24 Nov 2026: group 1 "Default", visibility `all`, `false`, holds `mac-studio-emberyard`; group 3 inherited from the enterprise, `false`, no runners).

### What can still cost money once it is on

| Item | How it stays at $0 |
|---|---|
| Hosted runner minutes | none in the files (guard); step 1 blocks the labels; step 2 stops usage at $0 |
| Actions cache storage (10 GB per repo included, $0.07/GB-month above, only when the repo limit is raised above 10 GB) | no `actions/cache` or `cache:`; old caches deleted in step 3; repo limit stays 10 GB |
| Artifact storage (shared with Packages, $0.25/GB-month above the allowance) | no `upload-artifact` (guard); budget in step 2 |
| GitHub Packages | none published (0 packages, 24 Nov); budget in step 2 |
| Logs | not billed storage on the billing page |
