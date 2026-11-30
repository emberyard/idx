# Mac workflows (disabled)

GitHub never reads this folder: only `.github/workflows/` is read. These five workflows target the owner's Mac (`runs-on: [self-hosted, macOS, ARM64]`) or sign, notarize and publish with secrets, so they must never be where GitHub can queue them on a public repository.

| File | What it was | Why it moved |
|---|---|---|
| `ci.yml` | full suite on the Mac for pull requests into `main` and pushes to `main` | self-hosted; replaced on GitHub by `.github/workflows/checks.yml` |
| `ci-dev.yml` | light checks for pull requests into `dev` | self-hosted; same replacement |
| `release.yml` | signed, notarized release build | self-hosted, Apple and release secrets |
| `promote.yml` | publishes a release draft | self-hosted, release token |
| `nightly.yml` | Nightly build | self-hosted, Apple and release secrets |

Releases run locally (`scripts/release/`). `node scripts/ci/no-hosted-runners.mjs` still checks these files. Bringing one back to `.github/workflows/` needs a new ticket and the owner's yes.
