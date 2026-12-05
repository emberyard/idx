# How work lands (IDX-1113)

`dev` is where lanes land. `main` is what an official release is cut from. The nightly app is a third install, with its own data folder, so it cannot open or migrate the stable conversations database.

## Branches

- Start a lane from `dev`: `feat/<KEY>-<name>`.
- Open the pull request into `dev`.
- Promote `dev` into `main` with a hand-built branch and a squash (the repo allows squash merges only; a plain merge gives 355 conflicts). Title: `<KEY> Promote dev to main`. The steps are under "Promotion" below.
- Official releases run only from `main` (`scripts/release/release.mjs`, tag `v*`). While GitHub Actions is off, nothing waits for a GitHub `gate`: the proof is the local record under "Local proof" below.

## The dev gate

Required check names stay `gate` and `ticket-key` on both branches.

| Pull request | What runs |
| --- | --- |
| Into `dev`, every file inside a workspace package (docs, changelog fragments and `scripts/live/*` may ride along, IDX-1207) | Fast lane, target 3 to 4 minutes. `changelog-fragment` (the ticket's fragment exists, every fragment is well formed), `light` (lint, `live:stale`, live script syntax, and the related tests of the changed packages: tests that import the changed files, every file-reading test of those packages, tests that name a changed doc, fragment or live script; `scripts/ci/related-tests.mjs`), `light-build` (typecheck and build of the changed packages and their dependents), `guards` (tests in other packages that read the changed files, `scripts/ci/guard-map.json`), `renderer-test-light` (the related renderer tests in 4 shards, when the renderer changed). Not the whole suites and not `appearance`: those run after the merge. |
| After a merge into `dev` (push) | Full lane on the new head: `check`, `check-build`, `renderer-test`, `appearance`, then `dev-health` (commit status `dev/health`, run summary, the pinned issue "dev health", label `dev-red` while red). Blocks nobody. A run in progress finishes; only the newest waiting head runs next. Read it: `node scripts/dev/dev-health.mjs`. |
| Into `dev`, but a lockfile, a root script, or a workflow changed | Full lane. Doubt stays full. |
| Docs only | Notes lane, as before. |
| Release version bump | Fast lane, as before, including when the base is `dev`. |
| Into `main`, ordinary work | Full lane: `check` plus the renderer shards. |
| Promotion (`dev` into `main`) | Full lane, then `promotion-regression`: changelog, README version, personal strings. It prints the live regression command and does not run it. The live regression stays on the tag, where it already runs. |

The rules are `scripts/ci/classify-changes.mjs`. Tests: `packages/protocol/test/ci-classify.test.ts`.

## Promotion

**Promotion `dev` into `main` (the real procedure, one place; checked 3 Dec 2026).** The repo allows squash merges only (`allow_merge_commit` false), and a plain merge of `dev` into `main` gives 355 conflicts because every earlier promotion was a squash. So the promotion is a hand-built branch, squash-merged:
1. `git switch -c chore/<KEY>-promote-v<next> origin/dev`, then `git merge -s ours origin/main` (main's history becomes a parent; the tree stays `dev`'s).
2. Put back what only `main` has and `dev` lacks: the host fixtures and `ROLLBACK.knownSchemas` rows of the shipped versions, their changelog entries, the `version` fields and README header line of the last release, and delete the `packages/protocol/changelog.d/` fragments that already shipped. Recipe and an example: pull request 1379.
3. Run the checks that name those files: `node scripts/release-notes.ts --check`, `node scripts/check-readme-version.mjs`, `node scripts/check-rollback-schemas.mjs`, `node scripts/compat/snapshot.mjs --check`, then the full gate: `node scripts/release/local-proof.mjs gate`.
4. Pull request into `main` titled `<KEY> Promote dev to main`, squash-merged (the extra parent is dropped by the squash; the tree is what counts). `main` has no required checks while Actions is off; the local gate record is the proof. Rollback = revert the squash commit.

## Local proof (IDX-1634)

GitHub Actions is off, so no check named `gate` can appear on a commit. `scripts/release/local-proof.mjs` answers "is this commit proven?" from a record in the user's cache folder (`IDX_PROOF_DIR`, else `~/Library/Caches/idx-release-proof/<sha>.json`; never in the repo, never committed).

- The record is written only by a real check that ran on exactly that commit with a clean tree before and after: `node scripts/release/local-proof.mjs gate` (typecheck, test, build; check name `full-gate`) and `node scripts/release/pretag-check.mjs` (the affected live suites; `pretag`). It holds the sha, tree, check, exit code, start and end time, counts and the two clean-tree flags.
- A record for another sha, a dirty tree, a non-zero exit or no record is NOT proven. The tool prints one line and the command that proves it.
- One override: `--override-proof "<reason>"` (`release.mjs`, `promote.sh`, `release-watch.sh`, or `local-proof.mjs check <sha> --override`). It prints a loud banner and writes an override record with the reason. There is no silent skip.
- Mode is read once: `node scripts/release/local-proof.mjs mode` prints `local` when Actions is off or unreadable and `github` when it is on; `IDX_RELEASE_GATE=local|github` forces it. With `github`, the three scripts behave as before.

| Step | Needs | Where |
| --- | --- | --- |
| Merge the bump pull request | `full-gate` on the PR head | `release.mjs` step 6 runs the gate itself when there is no record |
| Tag (`--serial`) and publish (`promote.sh`, `release-watch.sh`) | `full-gate` on the tagged commit (IDX-1638: no `pretag` while the live switch is off; with it on, `pretag` too) | `release.mjs` step 7c checks out the merge commit; with the switch on it also runs `pretag-check.mjs` there |

**Live suites are switched off (IDX-1638, 3 Dec 2026).** One switch, `LIVE_SUITES_REQUIRED` in `scripts/live-switch.mjs`; set it to `true` to bring the old requirement back (`IDX_LIVE_SUITES_REQUIRED=1|0` overrides it for one run). While it is `false`, promotion needs the draft's 5 assets and the `full-gate` record only: `pretag-check.mjs` and `regression.sh` print `live suites are switched off (IDX-1638)` and exit 0, `release.mjs` skips step 7c and 8b, and `promote.sh`, `publish-draft.sh` and `release-watch.sh` neither read nor wait for `release/regression`. With the switch on again, `release/regression` is a commit status, not an Action, and is required before promotion. After promotion, `scripts/release/release-watch.sh <version> --feed-only` verifies the published feed, the DMG and ZIP hashes, staple, Gatekeeper and signature without any GitHub run.

## IDX Nightly

| | Stable | Nightly |
| --- | --- | --- |
| Product name | IDX | IDX Nightly |
| App id | `dev.emberyard.idx` | `dev.emberyard.idx.nightly` |
| Data folder | `~/Library/Application Support/IDX` | `~/Library/Application Support/IDX-nightly` |
| Update channel | `latest` (default) | `nightly` prereleases |
| Window title | unchanged | prefixed `Nightly ·` |
| Sidebar | none | none. The first chat in a project names the nightly, stable and dev folders. Settings, About, shows the nightly folder. |

Identity lives in `appIdentity('nightly')` (`packages/protocol/src/config.ts`). Packaging: `pnpm --filter @idx/desktop package:nightly` (`--publish never` on that script). Nightly has its own icon (`APP_ICON.nightly`, IDX-1259): the stable bubble on a midnight-blue field with a crescent moon behind it, so stable, Nightly and Dev differ in shape as well as colour. The same 1024 artwork is the iPhone Nightly icon.

If `IDX_DATA_DIR` points the nightly app at the stable folder or the dev folder, or at a folder inside either, the app throws before it opens the database. A publish also refuses a channel file whose version is not the packaged nightly version.

Copy, do not move, stable data into the nightly folder:

```bash
COPY_STABLE_SOURCE=/path/to/scratch/IDX COPY_STABLE_DEST=/path/to/scratch/IDX-nightly pnpm --dir apps/desktop exec tsx scripts/copy-stable-data.ts
```

With neither path set, the tool exits and does not read the real chats folder. `--real-folders` is the opt-in. `--replace` overwrites names already in the nightly folder. The source is never deleted. The destination must be the nightly folder.

## Hosted checks (public repo, IDX-1423)

`emberyard/idx` is public. GitHub Actions is still off; this is how it works once the owner switches it on.

**What runs where.** `.github/workflows/` holds one file, `checks.yml`, on GitHub-hosted Ubuntu. It has no secrets and a read-only token. The five Mac workflows (`ci.yml`, `ci-dev.yml`, `release.yml`, `promote.yml`, `nightly.yml`) are in `.github/workflows-mac/`, a folder GitHub never reads, so switching Actions on cannot queue a job for the owner's Mac. An outside pull request never runs on the Mac: nothing in `.github/workflows/` targets it, and runner group "Default" (id 1) has `allows_public_repositories: false` (read 1 Dec 2026). Releases are built, signed and notarized by the local scripts, never in Actions.

**`checks.yml`.** Triggers: `pull_request` into `dev` and `main`, and `push` to `dev` and `main`. Never `pull_request_target`. Top-level `permissions: contents: read`. A newer run on the same ref cancels the older one (a push to `main` is never cancelled: the commit that gets a release tag needs its own finished `gate`).

| Job (check name) | Runs | Time cap |
|---|---|---|
| `ticket-key` (pull requests only) | the title must contain a ticket key; the title is read from the event payload through an env var, never put in the shell line | 2 min |
| `gate` | frozen-lockfile install; `scripts/ci/hosted-workflows.mjs` and `scripts/ci/no-hosted-runners.mjs`; docs pack, changelog entry, README version, personal strings; the three lint rules (raw controls, motion, icons); the CI script tests; `pnpm typecheck`; `pnpm -r test` for every package except `@idx/desktop`; host and protocol run on their own with 5 test files left out (below) | 45 min |

Left out of `gate`, because it needs the Mac or a window (and, in the first group, a probe on a Linux box on 1 Dec 2026 showed them failing): host `host-git-guard`, `phone-pairing-folders`, `phone-review2-attacks` (loads a darwin-only native binary) and `project-memory-links` (macOS drive links), and protocol `fake-lifeline` (process timing). Also left out: the Electron binary and the `@idx/desktop` vitest suite, every `pnpm live:*` suite, the iOS simulator and Xcode, signing and notarizing, the headless host smoke, `pnpm drift:fakes`, the compat snapshot, and the secret scan (gitleaks). They stay in the daily and pre-stable tiers on the Mac (`scripts/dev/daily.sh`, `scripts/dev/pre-stable.sh`). The per-change merge gate for `dev` (`scripts/dev/gate.mjs`) is unchanged and still runs on the Mac.

**Fork pull requests.** `pull_request` from a fork gets a read-only token and no secrets. With the approval setting below, the run waits until a person with write access approves it. Never add `pull_request_target`, `workflow_run`, a secret or a self-hosted label to `.github/workflows/`: `node scripts/ci/hosted-workflows.mjs` fails on each (it runs in `gate` and in the always set).

**Allow-list.** Only two actions are used, both pinned to a full commit SHA (read 1 Dec 2026, latest release of each):

| Action | Version | SHA |
|---|---|---|
| `actions/checkout` | v7.0.1 | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-node` | v7.1.0 | `949feb2413d6458794dcd2491c4babbbce0c15c1` |

pnpm comes from `corepack` (version from `package.json` `packageManager`); there is no `pnpm/action-setup`. Both actions are GitHub-owned. The org already allows GitHub-owned actions and no others (`github_owned_allowed: true`, `patterns_allowed: []`, read 1 Dec 2026), so no pattern needs adding. Optional extra lock: `sha_pinning_required` (repo and org, now `false`) makes GitHub refuse any action not pinned to a full SHA.

**Owner steps, in this order. Each has an undo. Do not skip ahead; nothing below has been run.** The API refuses the allow-list call while Actions is off (HTTP 409), so the allow-list and the enable go together as one step.

| # | Step | Command | Undo |
|---|---|---|---|
| 1 | Fork approval: require approval for all outside contributors (now `first_time_contributors`, which a person with one merged change bypasses) | `gh api -X PUT repos/emberyard/idx/actions/permissions/fork-pr-contributor-approval -f approval_policy=all_external_contributors` (or Settings, Actions, General, "Approval for running fork pull request workflows from contributors"). If GitHub refuses it while Actions is off, do it straight after step 2, before step 3 | same call with `first_time_contributors` |
| 2 | Allow-list and enable, in one go: only selected actions | `gh api -X PUT repos/emberyard/idx/actions/permissions -F enabled=true -f allowed_actions=selected` then `gh api -X PUT repos/emberyard/idx/actions/permissions/selected-actions -F github_owned_allowed=true -F verified_allowed=false` (add `-F sha_pinning_required=true` to the first call to also force full-SHA pins). The two actions above are GitHub-owned, so nothing else is listed | `gh api -X PUT repos/emberyard/idx/actions/permissions -F enabled=false` |
| 3 | Optional second lock: take this repo out of the Mac's runner group, so not even a stray `runs-on: self-hosted` could be picked up | `gh api -X DELETE orgs/emberyard/actions/runner-groups/1/repositories/1413548678` | `gh api -X PUT orgs/emberyard/actions/runner-groups/1/repositories/1413548678` |
| 4 | Let `checks.yml` run once on a branch in this repo: push a branch (or open a pull request from a branch of this repo) and read the result: `gh run list -R emberyard/idx -L 3`, then `gh api repos/emberyard/idx/actions/runs/<id>/jobs --jq '.jobs[] \| [.name,.runner_name,.conclusion]'`: every runner name must start with `GitHub Actions`, never `mac-studio-emberyard`. Fix whatever it shows (the first run is the proof; see "Unproven" below) | close the pull request |
| 5 | Only after a green run: add `gate` and `ticket-key` back as required checks on `main` (restore from `main-protection-before.json`, the saved copy kept outside the repo, or Settings, Branches) | remove the two required checks |

Fork approval, the allow-list and enabling Actions are repo settings: only the owner changes them.

**What `promote.sh` needs.** With Actions off (today) it needs the local `pretag` record for the tagged commit ("Local proof" above) and the `release/regression` commit status, which the local regression script sets and which has nothing to do with Actions. Once Actions is on and step 5 is done, it reads the check runs of the tagged commit instead and takes the newest one named exactly `gate` (`completed success` = green); the hosted job is named `gate`, has no `name:` override and runs on every push to `main`, so it satisfies the script as it is.

**Unproven.** `checks.yml` has not run on GitHub. It passed `actionlint`, a YAML parse and the guard tests. A probe of the test step on a throwaway Linux box (1 Dec 2026, per package, uncommitted tree) passed 17 of 20 packages including renderer (10,363 tests), phone, mobile and all adapters; the failures are the five files named above plus `@idx/tokens` `meaning.test.ts`, which failed only because that box lacked `docs/` (a full checkout has it). The git-identity fix for `host-git-guard` was not the cause proven, so it is excluded, not fixed. Only the first hosted run proves the rest. If a package fails there for a Mac-only reason, exclude it in `checks.yml` and list it here; do not make `gate` required until step 4 is green.

## nightly.yml

File: `.github/workflows-mac/nightly.yml` (a disabled folder; see "Hosted checks").

- Schedule `30 18 * * *` UTC (midnight IST) and `workflow_dispatch`.
- Checks out `dev` on the self-hosted Mac builder.
- The scheduled run does not start while `NIGHTLY_PUBLISH` is off, so it does not take the release Mac. A dry run is the manual button. Signing uses the same secrets as `release.yml`, and only when that variable is `true`.
- Uploads a GitHub **prerelease** whose tag is `v<next-patch>-nightly.YYYYMMDD` (one patch above the desktop package version) on `emberyard/idx-releases` only when `NIGHTLY_PUBLISH` is `true`. electron-updater ignores a tag that is not semver, and a prerelease of the same patch is older than stable, so the packaged version and the tag share that next-patch form. The upload does not set Latest. The channel file is `nightly-mac.yml`. The stable file name is not uploaded, because a missing nightly file makes the updater ask for it on the same release.
- Dry run (`workflow_dispatch` with `dry_run: true`, the default): unsigned build, step timings, no publish. A manual run with `dry_run: false` still refuses to publish while `NIGHTLY_PUBLISH` is not `true`.

Do not run this workflow as part of landing the design. Do not set `NIGHTLY_PUBLISH` until a dry run has been looked at.

## Branch protection

Read and saved on 21 Nov 2026 before the change (IDX-1207):

- `main` requires status checks `gate` and `ticket-key`. Strict up-to-date is off. Admins are included. No required review count. Unchanged.
- `dev` had no protection (the API returned 404). It now requires `gate` and `ticket-key` (on a pull request into `dev`, `gate` is the fast lane), admins included, no force push, no deletion:

```bash
gh api --method PUT repos/emberyard/idx/branches/dev/protection --input - <<'EOF'
{
  "required_status_checks": { "strict": false, "contexts": ["gate", "ticket-key"] },
  "enforce_admins": true,
  "required_pull_request_reviews": null,
  "restrictions": null
}
EOF
```

Undo: `gh api --method DELETE repos/emberyard/idx/branches/dev/protection` (back to no protection). Check: `gh api repos/emberyard/idx/branches/dev/protection --jq '.required_status_checks.contexts'`.

Promotion pull requests still need `gate`, and `gate` is green on a promotion only when the full jobs and `promotion-regression` succeeded.

## What was rejected

- A merge commit for the promotion. The repo setting allows squash only, and a plain merge of `dev` into `main` gives 355 conflicts, so the promotion is a hand-built branch that is squashed.
- Publishing the nightly onto the `latest` feed, or reusing the stable app id. Either one can replace `/Applications/IDX.app` or open the real database.
- Running the nightly migration against the stable database and "just not writing". A newer schema on that file locks the stable app out. Separate folders are the fix.
- Making the light lane the default for `main`. Official releases need the full gate on the commit they tag.
