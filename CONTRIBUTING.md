# Contributing to IDX

Thanks for helping. Bug reports, small fixes and focused features are all welcome.

## Before you start

- **Bugs:** open an issue with the bug template. Say what you did, what you expected and what happened, plus the IDX
  version (Settings ▸ About) and the agent CLI and version.
- **Features:** open an issue first so we can agree on the shape before you write code.
- **Security problems:** never in a public issue. See [SECURITY.md](SECURITY.md).

## Set up

See "Build from source" in the [README](README.md) and the full guide in [docs/DEVELOPING.md](docs/DEVELOPING.md).
Tests never use a real sign-in: every agent CLI has a fake under `scripts/live/` and fixtures in the adapter packages.
Never run a real `claude /login`, `gemini`, `agy` or any other sign-in from a test.

## Pull requests

1. Branch off `dev` and open the pull request into `dev`. `main` only takes release promotions.
2. Keep it small: one change per pull request.
3. Add or update a test that fails before your change and passes after.
4. Run `pnpm typecheck`, `pnpm test` and `pnpm lint` before you push.
5. Follow the house rules the checks enforce: design values come from `packages/tokens` (no hard-coded colours or
   sizes), every user-visible word lives in `packages/protocol` config, and the agent is named "Claude", not
   "Claude Code".
6. Write a plain-words description: what changed, how you proved it, and how to roll it back.

GitHub Actions is off for this repository, so you will see no automatic checks on your pull request. The maintainer
runs the full gate on their own machine before a merge, so run `pnpm typecheck`, `pnpm test` and `pnpm lint` yourself
first. The maintainers track work with ticket keys (IDX-n); when we merge your pull request we may add its key to the title.

## Sign your commits (DCO)

Please sign off every commit with a `Signed-off-by` line; we check for it before merging. It certifies the
[Developer Certificate of Origin 1.1](https://developercertificate.org/): that you wrote the change, or otherwise have
the right to submit it under the project's MIT licence.

```sh
git commit -s -m "Fix the sidebar count after a restart"
```

This adds `Signed-off-by: Your Name <you@example.com>` with the name and email from your git config. To sign commits
you already made on your branch: `git rebase --signoff origin/dev`.

## Licence

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
