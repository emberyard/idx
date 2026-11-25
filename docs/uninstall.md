# Uninstalling IDX and removing its data

**Short version:** open **Help ▸ Uninstall IDX…** (or **Settings ▸ Data and privacy**), choose **Remove all IDX data…**,
type `IDX` and choose **Quit and remove**. IDX quits, then deletes everything below. Then drag **IDX** from
Applications to the Bin.

Removal never deletes the app bundle, Claude Code's files or your projects. The confirmation lists the exact paths
that exist on your Mac before anything is deleted.

## What IDX writes, and where

`<data>` is the data folder: `~/Library/Application Support/IDX` for IDX, `~/Library/Application Support/IDX-dev`
for IDX Dev (unsigned local builds and `pnpm dev`). `IDX_DATA_DIR` overrides it, for tests and development.

| Path | What it is | Written by |
|---|---|---|
| `<data>/idx.db` (+ `-wal`, `-shm`) | Projects, sessions, messages, windows, profiles, settings, sealed secrets | host `apps/host/src/db/database.ts` |
| `<data>/host.json` | Host lockfile (port, token), removed on a clean exit | host `apps/host/src/lockfile.ts` |
| `<data>/logs/main.log`, `logs/host.log` | App and host logs | desktop `src/main/index.ts`, `src/main/host/spawn.ts` |
| `<data>/sandboxes/` | Chats with no project and sandbox projects (not ones you promoted to a folder) | host `projects/project-service.ts` |
| `<data>/terminals/` | Terminal tabs' recent output and folder, for restoring them after a relaunch | host `terminal/terminal-service.ts` |
| `<data>/turn-snapshots/` | Per-turn file copies for undo and diffs | host `sessions/turn-snapshots.ts` |
| `<data>/model-cache.json`, `command-cache.json` | Model and slash-command lists | host `sessions/model-cache.ts`, `command-cache.ts` |
| `<data>/screenshots/` | Pasted and captured images | desktop `src/main/shell/electron.ts` |
| `<data>/browser-state.json` | Browser tabs, URLs, device mode, zoom and recent URLs per project | desktop `src/main/browser/browser-state.ts` |
| `<data>/window-hint.json` | First window's position for a fast start | desktop `src/main/windows/window-hint.ts` |
| `<data>/secrets.key`, `secrets.provider` | The wrapped data key and the host provider token | desktop `src/main/secrets/` |
| `<data>/.updaterId` | Update client id | electron-updater |
| `<data>/Cache`, `Code Cache`, `GPUCache`, `Local Storage`, `Cookies`, `Partitions/project-*`… | Chromium storage, including each project's browser tab cookies | Electron (no path overrides) |
| `~/Library/Caches/@idxdesktop-updater` | Downloaded updates (prod only) | electron-updater (`updaterCacheDirName`) |
| `~/Library/Caches/dev.emberyard.idx.ShipIt` | Squirrel.Mac update-install state, after an update | Squirrel.Mac |
| `~/Library/Preferences/dev.emberyard.idx.plist` | macOS preferences (only AppKit keys; IDX writes none) | macOS |
| `~/Library/Saved Application State/dev.emberyard.idx.savedState` | macOS window restoration, if macOS creates it | macOS |
| `~/Library/Caches/dev.emberyard.idx`, `~/Library/HTTPStorages/dev.emberyard.idx`, `~/Library/WebKit/dev.emberyard.idx` | System caches macOS may create per app | macOS |
| Login Keychain item **"IDX Safe Storage"** (account "IDX Key") | Encrypts `secrets.key`; created the first time you save an API key | Electron `safeStorage` |

IDX Dev uses the bundle id `dev.emberyard.idx.dev` and the Keychain item "IDX Dev Safe Storage" instead, so removing
one flavour's data never touches the other's. The updater cache name is the same for both, but only IDX downloads
updates, so IDX Dev's list leaves it out. The list in the app comes from
`apps/desktop/src/main/uninstall/data-removal.ts` (`dataPlan`), which is what removal acts on.

## Not IDX data (never removed)

- `~/.claude/` — Claude Code's own settings and transcripts. Remove them with Claude Code if you want.
- Your project folders, and sandboxes you promoted to a folder. Claude and the terminal write there on your behalf.
- `/Applications/IDX.app` — drag it to the Bin.

## How removal works

1. The confirmation lists every path that exists plus the Keychain item, and stays disabled until you type `IDX`
   exactly.
2. While any chat is still running, removal is refused (stop the chats first). So the usual "chats are running" quit
   prompt never appears, and a removal can never be left armed behind a cancelled quit.
3. IDX quits the normal way and stops its host. Once both the app and the host process have exited, a detached shell
   deletes the paths, runs `defaults delete <bundle id>` (the preferences
   daemon caches the plist) and `security delete-generic-password -s "IDX Safe Storage"`. If either is still running
   two minutes later, it gives up without deleting anything. If the quit has not happened a minute after you confirm,
   the removal is disarmed.
4. Every path is checked first, and the whole removal is refused if one fails: no relative paths, `..`, `/`, your
   home folder or a parent of it, and every Library path must name the bundle id or the updater cache. A data folder
   moved with `IDX_DATA_DIR` must be named exactly `IDX` / `IDX-dev` or already hold `idx.db`, `host.json` or
   `secrets.key`, so `IDX_DATA_DIR=~/Documents/IDX-notes` is refused rather than emptied.

## Removing it by hand

Quit IDX first, then:

```sh
rm -rf ~/Library/Application\ Support/IDX ~/Library/Caches/@idxdesktop-updater \
  ~/Library/Caches/dev.emberyard.idx ~/Library/Caches/dev.emberyard.idx.ShipIt \
  ~/Library/Saved\ Application\ State/dev.emberyard.idx.savedState \
  ~/Library/HTTPStorages/dev.emberyard.idx ~/Library/WebKit/dev.emberyard.idx
defaults delete dev.emberyard.idx; rm -f ~/Library/Preferences/dev.emberyard.idx.plist
security delete-generic-password -s "IDX Safe Storage"
```
