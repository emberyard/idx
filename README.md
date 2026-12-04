<div align="center">

# IDX

**A Mac cockpit for people who run agent CLIs all day.**
One window per project, chat and terminal side by side, every sub-agent one click from full size, and you always choose the account.

&nbsp;macOS, Apple Silicon&nbsp;·&nbsp;v0.1.96&nbsp;·&nbsp;open source, MIT

[Download](https://github.com/emberyard/idx-releases/releases/latest) · [What's new](https://github.com/emberyard/idx-releases/releases) · [Landing page](https://idx.irahulsoni.com) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

Built by Rahul Soni · [irahulsoni.com](https://irahulsoni.com) · [LinkedIn](https://www.linkedin.com/in/irahulsoni/)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="https://idx.irahulsoni.com/assets/img/app-light-2880.webp">
  <img src="https://idx.irahulsoni.com/assets/img/app-dark-2880.webp" alt="IDX: a project window with a chat, the sidebar of projects and chats, and the Files panel" width="100%">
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
| Gemini CLI | Chat (ACP); terminal after the first reply |
| Grok Build | Chat (ACP) or terminal |
| Cursor CLI | Chat (ACP) or terminal |
| Codex CLI | Chat (`codex app-server`) |
| Antigravity | Terminal by default; the chat view is an opt-in switch per account (business accounts open in chat) |
| Kimi Code, OpenCode | Chat (ACP) |
| DeepSeek Harness | Chat (ACP), preview |
| Any ACP agent | Chat, with a command you set |

IDX never signs in for you and never rotates accounts by itself. Each agent's usage is billed by its vendor to your own
account. Any agent can be switched off in Settings, and agents that are not installed stay out of the way.

## Install

1. Download the latest `.dmg` from [Releases](https://github.com/emberyard/idx-releases/releases/latest).
2. Open it and drag IDX to Applications. Builds are signed with a Developer ID and notarized by Apple.
3. Install and sign in to at least one agent CLI in a terminal (for example `claude` once).

IDX checks the same release feed for updates and installs one only when you click **Restart to update**.

**Platform:** macOS 13 or newer on Apple Silicon only, for now.

**Bring your own agent CLI.** IDX does not include or install any agent. Install and sign in to the CLI you want (for example `claude`) first; IDX starts it with your account and cannot run without one.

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
- **Anonymous usage counts, on by default, one switch to turn them off.** Once a day IDX sends one small document of
  counts (which features were opened, chats started and replies finished per agent, error counts, minutes in front,
  app version, macOS version, chip, language) with a random install id, to `https://idx.irahulsoni.com/s`. It never
  contains prompts, replies, titles, file or project names, paths, accounts, emails or model names. Every field is
  listed in [TELEMETRY.md](TELEMETRY.md); Settings > Data and privacy shows today's document before it is sent.
  Turn it off in that page, or with `DO_NOT_TRACK=1` or `IDX_SIGNALS=0`. No crash reports or analytics service are
  used. The usage and time ledgers are separate: they are local, can be switched off, and leave the Mac only when you
  click Export.
- **What goes over the network by default:**
  - each agent CLI talks to its own vendor, as it does without IDX;
  - the daily anonymous usage counts go to `idx.irahulsoni.com` (see above);
  - the app's update check reads the public release feed on GitHub;
  - the agent version check reads `downloads.claude.ai` and `registry.npmjs.org` (20 s after start, then every 6 h);
  - the usage meters ask each vendor with your existing sign-in: Anthropic (through the Agent SDK), xAI
    (`cli-chat-proxy.grok.com`, `auth.x.ai`), Cursor (`cursor.com`), Kimi (`api.kimi.com`, `api.moonshot.ai`), and
    Antigravity through `agy` itself;
  - **phone access is ON by default on a Mac.** It listens on 127.0.0.1 only (a phone reaches it through
    `tailscale serve`, which you set up yourself), announces the Mac's name on your local network over Bonjour, and
    accepts only phones you pair with a one-time code. Nothing reaches it from the internet by itself. Turn it off in
    Settings ▸ Phone.
- **Only when you turn them on:** phone alerts (through Apple, Google, Mozilla or Microsoft push services, carrying only
  the project, chat and state), a phone relay you host yourself (`services/relay`, a Cloudflare Worker), voice notes
  through AssemblyAI with your key, email alerts through Resend, the Jira connector, and the Browser panel (Google is
  the default start and search page).
- **Check it yourself:** every outbound host is a literal in the source:

  ```sh
  git grep -nIoE "https://[a-zA-Z0-9.-]+" -- 'apps/*/src/**' 'packages/*/src/**' ':!*.test.ts' ':!*.test.tsx' ':!**/fixtures/**'
  ```

**Safety on a new install.** A brand-new data folder starts chats in **Edits only**: file edits are approved, anything else
asks first. **Run without asking** is a mode you choose yourself (even then, a short held list such as publishing, spending
money or force-pushing still asks).

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: every commit needs a DCO
sign-off (`git commit -s`). Report security problems privately, as described in [SECURITY.md](SECURITY.md). This
project follows the [Contributor Covenant](CODE_OF_CONDUCT.md).

## Licence

[MIT](LICENSE). Copyright © 2026 Rahul Soni. All earlier versions in this repository's history are also available under the MIT licence. Third-party packages bundled in the app and their licences are listed in
the app under Settings ▸ About ▸ Third-party notices. Claude, Gemini, Antigravity, Grok, Cursor, Codex, Kimi, OpenCode
and DeepSeek are trademarks of their owners; IDX is an independent project and is not endorsed by any of them.
