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
| 13 | CI `gate` check on the commit | `release-gate-status.sh` | replaced by step 5 and the local gate; promote.sh still reads `release/regression` |
| 14 | Regression on the tag, then draft to Latest | `regression.sh`, `promote.yml` | `regression.sh` and `promote.sh` are shell scripts, not Actions; they still need the tag on `emberyard/idx` |
| 15 | Phone build (TestFlight) | release.mjs 7b | unchanged, separate |

Shipped assets (arm64 only, as before): `IDX-<v>-arm64.dmg`, `.dmg.blockmap`, `IDX-<v>-arm64-mac.zip`, `.zip.blockmap`, `latest-mac.yml`. Exit codes: 0 ready, 3 signed but not notarized, 4 cannot sign, 5 a check failed.

## Credentials

- Signing: the "Developer ID Application: Rahul Soni (83QS27FD9B)" identity is in the login keychain (the Nightly build already uses it). The vault holds a backup as `dev-apple-developer-id-p12`.
- Notarization: the App Store Connect API key (`asc-api-key-id`, `asc-api-issuer-id`, `asc-api-key-p8`, the same key `apps/mobile/scripts/testflight.sh` uses) works with `xcrun notarytool` (checked with `notarytool history`, which Apple accepted). electron-builder and `finalize-dmg.ts` both take it (`APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`). The vault also holds an Apple ID plus app-specific password (`dev-apple-notarize`) as a fallback that `finalize-dmg.ts` still understands. The key file is written to a temporary file with mode 600 and removed on exit.
- Upload: the Mac's `gh` login can push to `emberyard/idx-releases` (public repo), so `gh release create` from the Mac is enough. No Actions are involved.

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
