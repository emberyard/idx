# The engine stays: chats keep working while the app restarts or updates

Ticket IDX-1838, 24 Dec 2026. Labs switch `engine.stays`, ships Off. "Engine" = the host process: it owns the database, the agents and the terminals.

## Before
The app starts the engine as a child and stops it on every quit. An update is a quit, so it cuts every working chat, or waits until none works. After a *crash* the engine already survived and the next app adopted it. This design makes a quit for a restart or an update behave like that crash, on purpose.

## Who owns the engine
- The app starts it, and at most one app watches it. When the app leaves, the engine runs on alone while any work is live (a turn, an approval, a scheduled run, a job or helper inside an agent, a connected phone) and ends itself 90 s after the last work (`orphan-watch.ts`). There is no background service and no login item.
- **Never two on one database.** The engine holds the operating system's lock on `host.lock` for its whole life. A second one cannot open the database. When one replaces another, the old process is gone before the new one starts.

## How a new app finds and trusts it
As after a crash (IDX-1334, IDX-1411); no new listener and no new secret:
1. `host.json` (owner-only) names the process and a random port on 127.0.0.1.
2. The app sends a random number. The engine must answer with a hash made from that number, its port, its process id and the full token. The token itself is not sent.
3. The app knows the token from a copy sealed with the Mac's Keychain, which only this app's signature may open. Another user or an agent cannot read it.
4. A process that fails this is never adopted. It is stopped only if it really is an engine.

## Which versions may meet
`PROTOCOL_VERSION` has always been 1 while messages change daily, so on its own it proves nothing. Each build now carries its whole message shape as `@idx/protocol/dist/wire.json`. `wire-fit.ts` compares the new windows with the running engine:
- The windows can read everything the engine sends, and the engine accepts everything the windows always send: **attach**.
- Additions only the new build knows are fine. That feature starts working when the engine is replaced.
- Anything else, a different `PROTOCOL_VERSION`, or a file that cannot be read: **no attach**. A Nightly update then waits for the chats, as today. If such an app is opened anyway, it stops the old engine and starts its own; the cut chats are marked Interrupted.

Checked on the last 45 dev commits that touched the messages (18 to 24 Dec): 43 of 44 steps attach. The one refusal is right (a new kind of event the older side did not know). A changed *meaning* with the same shape cannot be seen: that is when to raise `PROTOCOL_VERSION`.

**Handing over.** An engine from an older build is replaced by the new build's own once nothing runs and no window has been in front for 5 minutes. A restart with nothing running does the same at once. Two engines taking turns on one database (the old one finishes, the new one takes new chats) is not built: both need the whole database, and it is not small.

## Replacing the app under a running engine
Node loads files when they are first needed. An engine running from the installed app would load the *new* build's files after a swap; the experiment showed exactly that. So a packaged engine runs from its own copy, `<data>/engine/<app>-<hash of the build's signature>`:
- an APFS clone (about 2 s once per build, almost no disk), checked with `codesign --verify`, then renamed into place;
- not named `.app`, so macOS never lists it; kept out of Time Machine;
- removed once no running process uses it.

If the copy fails, the engine runs from the app and stops with it, as today.

## macOS
- The engine leads its own process group and writes its own log, so nothing ties it to the app. It becomes a child of `launchd`.
- The app's keep-awake hold ends with the app, so between quit and reopen the Mac may sleep. App Nap was not seen to touch the engine in the experiment, but was not tested for long.
- Privacy permissions: macOS counts the app as responsible for the engine and its agents. Once that app exits, each running process answers for itself (measured). An agent that is already running may therefore be asked again about Desktop, Documents or Downloads.

## What quitting means
- Nothing running: the engine stops, as today. Nobody is asked.
- Something running: the same question as today, Cancel still the default, plus **Quit, Keep Chats Working**.
- Nightly update or restart: if the builds fit, the chats keep running and nothing is asked. The updater may then swap while chats work. It still never swaps while a window is in front.
- Always stops the engine: roll back, bring my data over, restore a backup, and the stable updater (it cannot see the new build's message shape before installing).

## How it was proven
- `pnpm live:enginestays` (13 checks, unpackaged): quit and reopen mid-turn, same engine, one agent start, one prompt, one reply.
- By hand with two packaged builds in a scratch home folder, and the real update script with only its git, quit and open steps replaced (24 Dec): a build that does not fit waited for the chat; one that fits was swapped in mid-turn with no question; the new app used the same engine; the turn ended once; the older engine was then replaced and its copy removed.

## Turning it off
The switch acts on the next quit: an engine already running from a copy is stopped by it. Off is the command, the pipes and the quit of before.
