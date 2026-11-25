# Public CI template (disabled)

`ci.yml` is for the future public repo only. It is not in `.github/workflows/`, so it never runs here. To use it, copy it into the public repo's `.github/workflows/`. Never copy it into this private repo (hosted runners are banned here, ticket 1386).

Set up in the public repo:

- Settings > Actions > General > "Require approval for all outside collaborators" (first-time contributor approval is a repo setting, not YAML).
- Add no repo secrets.
- Keep the org runner groups at `allows_public_repositories: false`, so a fork can never reach a self-hosted runner.
- Adapt the Jira-key PR title check and the no-hosted-runners guard: neither applies as is to a public repo.

The workflow runs on `pull_request` and manual dispatch only: no `pull_request_target`, no `push`, no secrets, `contents: read`, every action pinned by commit SHA. `scripts/ci/public-ci.test.mjs` checks these.
