# How work lands (IDX-1113)

`dev` is where lanes land. `main` is what an official release is cut from. The nightly app is a third install, with its own data folder, so it cannot open or migrate the stable conversations database.

## Branches

- Start a lane from `dev`: `feat/<KEY>-<name>`.
- Open the pull request into `dev`.
- Promote `dev` into `main` with a merge commit (do not squash). Title: `<KEY> Promote dev to main`. Head branch `dev` is enough even with another title.
- Official releases run only from `main`, the same way they do today (`scripts/release/release.mjs`, tag `v*`, `release.yml`, `promote.yml`).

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

## IDX Nightly

| | Stable | Nightly |
| --- | --- | --- |
| Product name | IDX | IDX Nightly |
| App id | `dev.emberyard.idx` | `dev.emberyard.idx.nightly` |
| Data folder | `~/Library/Application Support/IDX` | `~/Library/Application Support/IDX-nightly` |
| Update channel | `latest` (default) | `nightly` prereleases |
| Window title | unchanged | prefixed `Nightly ·` |
| Sidebar | none | none. The first chat in a project names the nightly, stable and dev folders. Settings, About, shows the nightly folder. |

Identity lives in `appIdentity('nightly')` (`packages/protocol/src/config.ts`). Packaging: `pnpm --filter @idx/desktop package:nightly` (`--publish never` on that script). The Dock glyph is the existing non-prod icon. A second painted icon was rejected because it would commit about 4 MB to say what the name already says.

If `IDX_DATA_DIR` points the nightly app at the stable folder or the dev folder, or at a folder inside either, the app throws before it opens the database. A publish also refuses a channel file whose version is not the packaged nightly version.

Copy, do not move, stable data into the nightly folder:

```bash
COPY_STABLE_SOURCE=/path/to/scratch/IDX COPY_STABLE_DEST=/path/to/scratch/IDX-nightly pnpm --dir apps/desktop exec tsx scripts/copy-stable-data.ts
```

With neither path set, the tool exits and does not read the real chats folder. `--real-folders` is the opt-in. `--replace` overwrites names already in the nightly folder. The source is never deleted. The destination must be the nightly folder.

## nightly.yml

File: `.github/workflows/nightly.yml`.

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

- Squash-merging `dev` into `main`. A squash hides the lane history the promotion is supposed to carry. The promotion is a merge commit.
- Publishing the nightly onto the `latest` feed, or reusing the stable app id. Either one can replace `/Applications/IDX.app` or open the real database.
- Running the nightly migration against the stable database and "just not writing". A newer schema on that file locks the stable app out. Separate folders are the fix.
- Making the light lane the default for `main`. Official releases need the full gate on the commit they tag.
- Copying a second 4 MB icon bundle into git for the nightly badge. The product name, the title prefix and the sidebar badge are the visible mark.
