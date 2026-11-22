# A host on another machine

The desktop app, the phone and the browser are screens. The host is the machine that holds the projects, the working copies, the agent logins and the chats. That machine can be this Mac, or an always-on Linux box or another Mac. Closing the app does not stop a chat: the host keeps it, and the window catches up when it connects again.

Sign in to an agent in a terminal on that host. This app never copies or stores a subscription login. The token in `host.json` only lets the app connect. It is not an agent login.

## Start the host

On the machine that should keep running:

```sh
idx-host start --data ~/.local/share/idx --bind 127.0.0.1 --port 47110
```

`--data` is the host's own folder (projects, chats, the connection token). It is created owner-only. `--token` is optional; when you omit it, the host writes a random one to `~/.config/idx-host/<data folder, %-encoded>.token` (mode 0600), outside the data folder (IDX-1334; it is never in `host.json`). The ready line on stdout does not include the token.

`idx-host start` is the same process as `idx-host --headless`. The systemd unit keeps using `--headless`. A desktop spawn that does not start with `start` or pass `--headless` is unchanged.

```sh
idx-host start --data ~/.local/share/idx --port 47110 --detach
idx-host health --address 127.0.0.1 --port 47110
```

`--detach` needs a fixed port (not 0). The parent waits until `GET /health` answers, then exits. The host keeps running. `GET /health` needs no token. The body is `{ "ok": true, "hostId": "…", "version": "…" }` and never includes the token.

Bind addresses are loopback or a Tailscale address, same as the headless host. Anything else is refused.

## Add it in the app

The top bar names the machine this window is on. **This Mac** is the host the app started. **Add by address** saves a host name, address, port and the token from that machine's `~/.config/idx-host/` token file, after a health check. If the host is not answering, it is not saved.

**Add over SSH** uses the `ssh` you already have. The app runs `idx-host start … --detach` on that machine, reads `host.json` over the same ssh, and forwards one local port (`ssh -L`) to the host's loopback port. No extra port is opened on the remote machine. A password prompt fails in plain words: use a key that signs in without one. Closing the app drops the forward. It does not stop the remote host, so chats keep going.

Each window remembers its host. Switching hosts loads that machine's projects, files, terminals and chats. A project on a remote host is a folder on that machine: add one by cloning a git URL there. A folder dropped from this Mac is refused, because that path is not on the other machine.

Browser previews go through the host port (`/preview/<port>/…`, token required) and a local bridge, so the page address does not carry the token. Over SSH, the one forwarded port carries both the app connection and the previews. **Open port** types a port the app did not discover. Discovered ports are listeners started by this host's own processes.

Window layout records stay on This Mac. The Dock badge stays with this Mac's host.

## Linux service

`apps/host/deploy/idx-host.service` still starts `node … --headless --data ~/.local/share/idx --bind 127.0.0.1 --port 47110`. Install the built `apps/host/dist/main.js` and put `idx-host` on the `PATH` of the account that ssh uses. See [headless-host.md](headless-host.md) for the data folder, the secret key and the bind rules.
