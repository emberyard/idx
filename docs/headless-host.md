# Headless host (IDX-701 B1)

The IDX host is a plain Node process. With `--headless` it runs on its own, with no app window: on a Linux box today,
on a remote machine once clients can connect to more than one host (B2). Without `--headless` nothing changes: the
Mac app spawns the same file and talks to it over loopback.

`idx-host start` is the same host, plus a token, a health check and detach. See [REMOTE-HOST.md](REMOTE-HOST.md).

## Run it

```sh
pnpm install --frozen-lockfile && pnpm build      # or: pnpm --filter "@idx/host..." build
node apps/host/dist/main.js --headless --data ~/.local/share/idx --bind 127.0.0.1
```

| Flag | Default | Notes |
|---|---|---|
| `--data <dir>` | `$IDX_DATA_DIR`, else `$XDG_DATA_HOME/idx` or `~/.local/share/idx` (Linux), the app folder (macOS) | Absolute path. Created owner-only (0700). |
| `--bind <addr>` | `127.0.0.1` | Loopback (`127.0.0.0/8`, `::1`) or a Tailscale address (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`) only. Anything else (`0.0.0.0`, LAN, public) is refused at start (exit 2). |
| `--port <n>` | `47110` (`HEADLESS.defaultPort`) | `0` = the OS picks; the real port is in `host.json`. |
| `--secrets <mode>` | `auto` | `auto`, `secret-service` (fail closed without it) or `keyfile`. See below. |

On a good start stdout has one JSON line `{"type":"ready","port":…,"pid":…}` and stderr says where it listens. The token
is never printed or logged.

## Connect

- `<data>/host.json` (mode 0600) holds `{ pid, port, token, bridgeToken, version, protocol, startedAt, address, hostId }`. `token` is never written here (IDX-1334). A host that made its own token (no `--token`) keeps it in `~/.config/idx-host/<data folder, %-encoded>.token` as `{ token, port }` (0600); with `--token` it stays off disk.
- Connect to `ws://<address>:<port>/?token=<token>`; a wrong token is refused before the socket opens.
- `host.info` returns `{ hostId, platform, headless, address, version }`. `hostId` is this data folder's stable id
  (`<data>/host-id`, 0600): the `host` of a `{ host, path }` pair (`HostPath` in the protocol). Every path a host
  returns is a path on that host.
- Reaching it from another machine: run Tailscale on both, start with `--bind $(tailscale ip -4)`, and copy the token
  from `host.json` over Tailscale SSH. Pairing for the Mac app (one-time code → device token) is B2; until then there
  is no remote pairing.

## Saved keys (account secrets)

Values are AES-256-GCM sealed in `idx.db` exactly as on the Mac; only where the 32-byte data key lives differs. The key
is never on argv, in the env or in a log, and never written into `idx.db`.

| Situation | State shown in Settings ▸ Agents and accounts | Where the key is |
|---|---|---|
| Linux, `secret-tool` (package `libsecret-tools`) reaches a Secret Service (GNOME Keyring, KeePassXC…) | `secret-service` | An item `service=idx-host data-root=<data>` in the default collection |
| No `secret-tool`, no D-Bus session, locked collection, macOS headless, or `--secrets keyfile` | `keyfile` (warning, with the path and the reason) | `<data>/secrets.headless.key`, 0600; a looser mode is tightened at start |
| `--secrets secret-service` and the service does not answer | `unavailable`: nothing can be saved | — |
| Key file deleted (or a foreign one) while sealed keys exist | `unavailable` with the usual reset advice | A new key is never adopted over sealed values |

Each start with a key file prints `WARNING: Saved keys are protected only by the owner-only key file …` to stderr and
the host log. On a headless server the Secret Service usually needs a D-Bus session and an unlocked keyring; without
one, `auto` falls back to the key file. A key file from an earlier start is kept (so keys saved earlier stay readable)
even when a Secret Service appears later.

Limits in B1: there is no Mac app on a headless host, so `secrets.provide` / `secrets.reset` (which need the app's
provider token) are refused over the wire; reset by stopping the host and deleting the key file and its sealed rows is
not offered yet.

## systemd (user service, survives logout)

```sh
mkdir -p ~/.config/systemd/user
cp apps/host/deploy/idx-host.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now idx-host
sudo loginctl enable-linger "$USER"       # start at boot, keep running with nobody logged in
journalctl --user -u idx-host -f          # stderr (the WARNING and "listening on" lines)
```

The unit assumes the repo is built at `~/idx` and `node` (22+) is on the user manager's PATH; edit `ExecStart` if not
(for nvm: the full path to that Node). `KillMode=mixed`: SIGTERM lets the host stop its chats, then the group is killed
after 30 s. `UMask=0077` keeps everything owner-only.

## What is Mac-only, and what happens on Linux

| Mac piece | On Linux |
|---|---|
| Keychain key via the app's `safeStorage` | Secret Service or the labelled key file (above) |
| Full Disk Access probe, System Settings panes (`trust/macos.ts`) | Reports `unknown`; panes never open |
| Agents controlling Mac apps (`osascript`) | Blocked as on the Mac by default; nothing to control |
| Login shell `zsh` when `$SHELL` is unset | `/bin/sh` (`fallbackShellFor`) |
| Free memory (`vm_stat`) | `/proc/meminfo` (already in `resource-budget.ts`) |
| Keep the Mac awake (the app holds the blocker) | No blocker; the host still reports whether work is running |
| Phone gateway, Tailscale probe | Same code; off until turned on |

## Prove it ($0, local)

| Check | Command | What it does |
|---|---|---|
| Native | `pnpm build && node scripts/headless/smoke.mjs` | Starts the built host headless (scratch data + HOME, fake `claude` behind the real Claude driver), connects a client, creates a project and a chat, runs a turn, saves a sealed key, stops and restarts the host, checks it all persisted and runs a second turn. Runs in CI (Ubuntu). |
| Docker | `scripts/headless/docker-smoke.sh` | The same in a Debian container (`node:22-slim`), restarting the container between phases. |
| Docker + keyring | `scripts/headless/docker-smoke.sh keyring` | Adds `libsecret-tools` + `gnome-keyring` with a test-only unlocked keyring: the `secret-service` path. |

Both use `scripts/headless/smoke-client.mjs`, which needs no IDX packages (Node's own WebSocket).
