# Architecture

How IDX runs, which package owns what, and where state lives. Product strings read `PRODUCT_NAME` in `packages/protocol/src/config.ts` (the value today is `IDX`). The codename `idx` and the bundle id `dev.emberyard.idx` stay fixed. A new agent can start here, then use `docs/DEVELOPING.md` for scripts, `docs/RUNBOOK.md` for a release, and `docs/LIVE-SUITES.md` for a hidden-app run.

The generated one-page handover is `docs/KT.md` (`renderKnowledgeTransfer` in `packages/protocol/src/config-guide.ts`). Land rewrites that file. This page is the process map.

## Processes

Three processes on the Mac, plus two listeners that live inside the host.

| Process | Package | Role |
|---|---|---|
| Desktop | `apps/desktop` | Electron. Windows, menus, the updater, packaging. Starts the host. |
| Host | `apps/host` | Long-lived Node daemon. Projects, sessions, SQLite, and the CLI processes. |
| Renderer | `apps/renderer` | React UI loaded by every window. |

The desktop starts the built host (in dev, under Electron-as-Node). The host opens JSON-RPC with `startRpcServer` from `@idx/protocol/rpc/server` (`apps/host/src/start-host.ts`). The socket is loopback and token-protected. `HOST_PORT` is `0`, so the OS picks the port. The renderer dev server is `RENDERER_DEV_PORT` (`5733` in `packages/protocol/src/config.ts`). Leave whatever is already listening there alone.

A chat turn crosses that socket. The host `SessionService` (`apps/host/src/sessions/session-service.ts`) runs a driver. `defaultDrivers` (`apps/host/src/drivers.ts`) registers Claude. `IDX_FAKE_DRIVER=1` swaps Claude for the in-memory `FakeDriver`. The same file's comment says Gemini is added inside `startHost`. Newer ACP CLIs share `AcpHarnessDriver` (`packages/acp/src/harness/driver.ts`). The renderer function that sends one turn, and the RPC method name it calls, were not traced in this pass.

Phone web traffic is a separate HTTP gateway in the host. `PHONE_REMOTE.defaultPort` is `47624`. Headless mode is the same host with no window:

```sh
node apps/host/dist/main.js --headless --data <dir> --bind <addr>
```

`HEADLESS.defaultPort` is `47110`. Bind is loopback or a Tailscale address. Secrets: `--secrets auto|secret-service|keyfile`, key file `secrets.headless.key`. Guide: `docs/headless-host.md`. Unit file: `apps/host/deploy/idx-host.service`.

## Packages

Workspace (`pnpm-workspace.yaml`): `apps/*`, `packages/*`, `packages/salvage/*`, `services/*`. Root `package.json`: pnpm `12.11.2`, Node `>=22`, version `0.1.85` on this tree.

| Path | Role |
|---|---|
| `apps/desktop`, `apps/host`, `apps/renderer` | The three processes above. |
| `apps/phone` | Browser phone. The host serves it. Shared logic is `packages/phone-core`. |
| `apps/mobile` | Native phone (Expo, iOS first). Same gateway as the web phone. |
| `packages/protocol` | Schemas, RPC, config constants, changelog. |
| `packages/adapter-claude` | Claude Code via the Agent SDK on the installed `claude`. |
| `packages/adapter-gemini` | Gemini CLI over ACP, and the Antigravity terminal host. |
| `packages/adapter-grok` | Grok Build over ACP. |
| `packages/adapter-cursor` | Cursor CLI over ACP. |
| `packages/adapter-kimi` | Kimi Code over ACP. Off until Settings turns it on. |
| `packages/adapter-opencode` | OpenCode over ACP. |
| `packages/adapter-codex` | Codex `app-server` on stdio. |
| `packages/adapter-dsh` | DeepSeek harness (`dsh`) over ACP. Preview. |
| `packages/acp` | Shared ACP client and harness. |
| `packages/mcp` | MCP stdio server (`idx-mcp`). Forwards a short allow-list. The host decides. |
| `packages/tokens` | OKLCH tokens for light and dark. |
| `packages/salvage/pty` | Terminal manager. |
| `packages/link` | Remote-access crypto only. Noise IK and IKpsk2, pairing QR, step-up. No network and no disk. |
| `packages/phone-core` | Phone logic shared by the web app and the native app. |
| `services/relay` | Cloudflare Worker. One Durable Object (`MacRoom`) per Mac. Forwards opaque frames. |

The CLI index is `docs/adapters/README.md`. That file's feature table says it was last checked after v0.1.39. Cells tagged U there stay unverified. This pass did not re-audit each cell.

Package READMEs in this tree: `services/relay/README.md` and `docs/adapters/README.md`. The other packages have no `README.md`. Capture notes sit in `README.txt` files under some adapter fixtures. Dated inventories sit under `docs/design/audit/`. There is no root `AGENTS.md`. Agent rules are `CLAUDE.md` (left as the agent rulebook).

## Where state lives

`idxPathsFromRoot` in `packages/protocol/src/config.ts`:

| File or directory | What |
|---|---|
| `idx.db` | SQLite. Sessions, messages, settings. |
| `host.json` | Host lock: pid, port and the bridge-only token. IDX-1334: never the full token (the desktop gives the host that on stdin); a headless host that made its own token also keeps it here. |
| `sandboxes/` | Per-account and sandbox folders. |
| `logs/` | `main.log` (desktop) and `host.log` (host stdout and stderr). |

Build flavor is `appIdentity` in the same file. `IDX_BUILD_FLAVOR` is `dev` or `nightly`. Anything else is prod.

| Flavor | Data folder name | Notes |
|---|---|---|
| prod | `IDX` | On macOS, `~/Library/Application Support/IDX`. |
| dev | `IDX-dev` | Dev builds and `package:dir`. |
| nightly | `IDX-nightly` | Separate app. Updater channel `nightly`. The desktop throws if this flavor is pointed at the stable folder or the dev folder. |

`IDX_DATA_DIR` overrides the folder. The caller applies it. `desktopDataRoot` keeps the macOS Library path, uses `$XDG_DATA_HOME` or `~/.local/share` on Linux, and `%APPDATA%` on Windows.

Account secrets are AES-256-GCM. The 32-byte key is wrapped by Electron `safeStorage` and stored in the owner-only file `secrets.key`. The key itself is not a Keychain item. `IDX_INSECURE_SECRETS=1` uses `secrets.insecure.key` for tests and a host with no desktop. The long version is `docs/DEVELOPING.md`, "Where secrets live".

Phone: `PHONE_REMOTE.cookieIdleMs` is 30 days. The comment says the browser may still send the cookie and the gateway refuses it. `bypassFromPhone` is `'face-id'` (IDX-1113): a phone may start a chat in Bypass or move one into it only with `confirmBypass: true`, sent after the person confirmed on the phone. The host cannot check that confirmation happened; it is the word of a paired phone. The gateway adds the device name and the chat gets one "turned on from" line. `'mac-only'` refuses Bypass from a phone entirely.

## Remote-access lanes

Two packages. The host does not import `@idx/link` (no import under `apps/`).

1. `@idx/link` is the cryptographic core. No sockets.
2. `@idx/relay` is the worker. It does not import `packages/link`. Deploy is `pnpm --dir services/relay deploy` (`services/relay/scripts/deploy.mjs`). It refuses a dirty tree. A production upload needs the exact git tag and `--yes`. `--staging` targets the worker name `idx-relay-staging` from a clean untagged commit. The script runs the relay unit tests and `wrangler deploy --dry-run` before any upload. Nothing is uploaded without `--yes`. After an upload, `GET /health` must be `{ok:true, service:"idx-relay"}`, and an unsigned device WebSocket to `/v1/dev/<macId>` must be refused. Local: `wrangler dev --port 8799` and `node services/relay/scripts/local-e2e.mjs`. Tests: `pnpm --dir services/relay test`. CI does not deploy the relay. The steps, cost, rollback and rotation are `services/relay/DEPLOY.md`.

## Screen lab

A development tool in the renderer, not part of the installed app. `pnpm --filter @idx/renderer lab` is Storybook on port 6016 (`storybook dev -p 6016 --no-open`). Stories live in `apps/renderer/lab/` (`kit.stories.tsx` for kit parts, `screens.stories.tsx` for the main screens). The lab builds a fake host. It is not the renderer dev server on port 5733. `lab:build` writes `apps/renderer/storybook-static`. `lab:shots` (`apps/renderer/scripts/lab-shots.mjs`) serves that folder on port 6017 (`LAB_SHOTS_PORT`) and exits 1 when `storybook-static/index.json` is missing. It asks you to run `pnpm --dir apps/renderer lab:build` first.

## Not verified in this pass

- The renderer function and RPC method name for one chat send.
- The phone gateway body behind `cookieIdleMs` and `bypassFromPhone` (the constants and their comments were read).
- Each cell tagged U in `docs/adapters/README.md`.
- The fixture `README.txt` files and the design-audit READMEs (found by name, not rewritten).
- `CLAUDE.md` past the opening agent rules.
