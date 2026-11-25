<div align="center">

# IDX

**A Mac cockpit for people who run agent CLIs all day.**
One window per project, chat and terminal side by side, every sub-agent one click from full size, and you always choose the account.

&nbsp;macOS, Apple Silicon&nbsp;·&nbsp;v0.1.85&nbsp;·&nbsp;open source, MIT

[Download](https://github.com/emberyard/idx-releases/releases/latest) · [What's new](https://github.com/emberyard/idx-releases/releases) · [Landing page](https://emberyard.github.io/idx-site/) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="https://emberyard.github.io/idx-site/img/hero-light-2560.webp">
  <img src="https://emberyard.github.io/idx-site/img/hero-dark-2560.webp" alt="IDX: a project window with a chat, the sidebar of projects and chats, and the Files panel" width="100%">
</picture>

</div>

## What it is

IDX is a desktop app that sits on top of the agent CLIs you already use. It does not replace them and it does not hold
your keys: it starts your own signed-in CLI with your own account, shows the work as a calm chat, and keeps a real
terminal one click away for the moments you want the raw TUI.

It is built for a working day with many agents: several projects open, a dozen chats running, two of them waiting on you.
IDX keeps each project in its own window, tells you which chat needs you, and brings everything back after a restart.

**Not for (yet):** anyone looking for a hosted service, a team product, or a Windows or Linux app.

## Supported agents

| Agent | How IDX runs it |
|---|---|
| Claude | Chat (through the Agent SDK, on your installed `claude`) or terminal |
| Gemini CLI | Chat (ACP) |
| Grok Build | Chat (ACP) or terminal |
| Cursor CLI | Chat (ACP) or terminal |
| Codex CLI | Chat (`codex app-server`); can be switched off per agent |
| Antigravity | Terminal only (Google does not allow wrapping it on consumer plans) |
| Kimi Code, OpenCode, DeepSeek Harness | Chat (ACP), preview |

IDX never signs in for you and never rotates accounts by itself. Each agent's usage is billed by its vendor to your own
account. Agents that are not installed stay out of the way.

## Install

1. Download the latest `.dmg` from [Releases](https://github.com/emberyard/idx-releases/releases/latest).
2. Open it and drag IDX to Applications. Builds are signed and notarized by Apple.
3. Install and sign in to at least one agent CLI in a terminal (for example `claude` once).

IDX checks the same release feed for updates and installs one only when you click **Restart to update**.

**Platform:** macOS on Apple Silicon only, for now.

## Build from source

Needs Node 22 (`.nvmrc`), pnpm 12 (the exact version is `packageManager` in `package.json`; `corepack enable` picks it
up) and Xcode command line tools.

```sh
git clone https://github.com/emberyard/idx.git
cd idx
pnpm install --frozen-lockfile
pnpm build
pnpm dev          # the Electron dev app, with its own data folder (IDX-dev)
```

Checks: `pnpm typecheck`, `pnpm test`, `pnpm lint`. The full developer guide (packages, scripts, data layout, live
checks with fake CLIs) is [docs/DEVELOPING.md](docs/DEVELOPING.md); the architecture is
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

| Path | What it is |
|---|---|
| `apps/desktop` | Electron main process, windows, menus, updater |
| `apps/renderer` | The React UI |
| `apps/host` | Long-lived local service: projects, chats, SQLite, JSON-RPC over a local socket |
| `apps/phone`, `apps/mobile` | The phone remote (web app and native iPhone app) |
| `packages/adapter-*`, `packages/acp` | One driver per agent CLI |
| `packages/protocol` | Shared types, config and every user-visible word |
| `packages/tokens` | Design tokens |

## Privacy

- **No IDX server.** IDX has no account, no backend and no cloud service of its own. Projects, chats and settings stay
  in a SQLite file on your Mac.
- **No telemetry.** IDX sends no analytics, crash reports or usage data anywhere. The usage and time ledgers it keeps
  are local, can be switched off, and are exported only when you click Export.
- **What does go over the network:** each agent CLI talks to its own vendor, as it does without IDX; the update check
  reads the public release feed on GitHub; the usage meters for Grok, Cursor and Kimi ask that vendor with your existing
  sign-in. The phone remote, when you turn it on, is a direct connection from your phone to your Mac (Tailscale is
  recommended).
- **Check it yourself:** every outbound host in the app's source is a literal you can list:

  ```sh
  git grep -nIoE "https://[a-zA-Z0-9.-]+" -- apps/host/src apps/desktop/src/main 'packages/*/src' ':!*.test.ts' ':!*fixtures*'
  ```

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: every commit needs a DCO
sign-off (`git commit -s`). Report security problems privately, as described in [SECURITY.md](SECURITY.md). This
project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).

## Licence

[MIT](LICENSE). Copyright © 2026 Rahul Soni. Third-party packages bundled in the app and their licences are listed in
the app under Settings ▸ About ▸ Third-party notices. Claude, Gemini, Antigravity, Grok, Cursor and Codex are trademarks
of their owners; IDX is an independent project and is not endorsed by any of them.
