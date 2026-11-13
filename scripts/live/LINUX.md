# Live suites on Linux (IDX-1195 trial)

A manual GitHub Actions workflow, `.github/workflows/live-linux-trial.yml`, runs a chosen list of live suites on `ubuntu-latest`. It is not a pull-request check and it is not a required check. The branch temporarily also starts it on every push to `feat/IDX-1195-live-linux-trial`. Remove that `push` trigger before merge. After that, the workflow is `workflow_dispatch` only.

The default list is the ten suites judged most portable: `titles`, `whatsnew`, `search`, `archive`, `history`, `rules`, `costbar`, `recap`, `status`, `draft`. They drive a hidden scratch app over CDP with the fake driver. They do not call Dock, Finder, `open -a`, `pmset`, the screen-capture folder, code signing, or a real PTY.

## macOS assumptions in the harness

These are what a suite start (`scripts/live/lib.mjs`, `live-lock.sh`) assumed before the Linux guards. On macOS the guarded values are the same strings as before.

- **App binary.** `launch` ran `apps/desktop/scripts/dev-app.ts`, which copies `Electron.app`, edits plists with `PlistBuddy`, ad-hoc `codesign`s, and registers the copy with `lsregister`. That script does nothing on other platforms, so it printed no path. Linux now uses `require('electron')` from `@idx/desktop`. The spawn still passes `--use-mock-keychain` (Electron's macOS keychain stand-in; ignored elsewhere).
- **Sandbox.** GitHub's Ubuntu image cannot start Chromium's sandbox. Linux adds `--no-sandbox`, `--disable-dev-shm-usage`, `--disable-gpu`, and `--ozone-platform=x11`. macOS gets none of those flags.
- **Window size.** `IDX_HIDE_WINDOWS` creates the window with `show: false`. On Linux that is 0×0 and has no X surface, so sidebar rows never appear and `Page.captureScreenshot` waits until it times out. The preload shows the window at 1440×900 on Xvfb and leaves opacity at 1. The screen guard then ignores visibility on Linux. On macOS the window stays opacity 0 and the guard is unchanged.
- **Display.** `launch` builds a fresh environment and does not inherit the parent. On Linux that dropped `DISPLAY`, so Electron exited with "Missing X server". Linux copies `DISPLAY` and `XAUTHORITY` from the parent (`xvfb-run` sets them). macOS adds neither.
- **Paths.** Port claims defaulted to `/private/tmp/idx-live-ports` and the lock to `/private/tmp/idx-live-slots`. Linux uses `/tmp/...`. `IDX_LIVE_PORT_CLAIMS_DIR` and `IDX_LIVE_STATE_DIR` still override both.
- **`stat`.** `live-lock.sh` read mtime with BSD `stat -f %m`. Linux uses `stat -c %Y`.
- **Shell.** The scratch `HOME` was given `SHELL=/bin/zsh`. Ubuntu runners often have no zsh. Linux sets `/bin/bash`. `PATH` stays `/usr/bin:/bin:/usr/sbin:/sbin` on both.
- **Real data dirs.** The harness refused `~/Library/Application Support/IDX` and `IDX-dev`. Linux also refuses `$XDG_DATA_HOME/IDX` (or `~/.local/share/IDX`) and `IDX-dev`.
- **Windows.** Suites set `IDX_HIDE_WINDOWS=1` and preload `stealth.cjs` (opacity 0, dialogs recorded, `shell.openPath` / `openExternal` stubbed). `app.dock` is skipped when Electron has no Dock. CDP `Page.captureScreenshot` writes the pictures. No `screencapture` binary.
- **Display and fonts.** There is no Mac window server. The workflow runs under `xvfb-run` and installs Liberation and Noto so text has a face. Layout, colour, and display suites still depend on Mac font metrics, so they are not in the default ten.
- **Native modules.** The host is this Electron binary with `ELECTRON_RUN_AS_NODE`. `better-sqlite3` (and `node-pty`, if a suite opens a terminal) must match Electron's ABI. The workflow rebuilds with `electron-builder install-app-deps` only when the ABIs differ.
- **Mod key.** Suites dispatch Meta (CDP modifier 4, `metaKey: true`). The app's `matchShortcut` treats `mod` as Ctrl on Linux. The harness rewrites those chords to Ctrl only when `process.platform !== 'darwin'`. On macOS the expression and the modifier bits are unchanged. A menu row that says "Reveal in Finder" on macOS is "Show in folder" on Linux, the same string as `revealInFolderLabel`.
- **Keychain.** Live runs set `IDX_INSECURE_SECRETS=1` and do not talk to the login keychain. `safeStorage` on Linux is not the macOS keychain.
- **Keep-awake.** The product uses Electron `powerSaveBlocker`, not `pmset`. `keep-awake-check.mjs` is written against that. It is left out of the default ten because the check is about the Mac power hold.
- **Signing and Gatekeeper.** `codesign`, notarize, and `spctl` exist only on the Mac packaging path. The trial builds with `electron-vite` (unpackaged `out/` plus `apps/renderer/dist`). It does not run `electron-builder --linux`.

## Suites that are not portable

Left out on purpose. Each needs a real macOS facility the Ubuntu runner does not have.

| Suites | Why |
| --- | --- |
| `dock` | Dock menu and badge. Electron has no `app.dock` on Linux. |
| `folderdrop` | Asserts `open -a` / Dock open-file. |
| `foundfolders` | "Show in Finder" rows. |
| `permissions` | System Settings panes, AppleScript, folder TCC. |
| `scripts/live/sleep-check.mjs` | Not a `live:` script. It drives `powerMonitor` suspend and resume. |
| `keepawake` | Asserts the Mac power blocker while work runs. |
| `labsrollback` | Boots an older signed Mac release of the app. |
| `terminals`, `scatter`, `termrecovery`, `termstart`, `termattn`, `termcopy`, `termfind`, `geminiterm` | A real PTY (`node-pty`) plus terminal drawing. |
| `layout`, `display`, `colour`, `consistency`, `motion`, `climark`, `loaders` | Pixel and font metrics measured on macOS. |
| `menus`, `shortcuts`, `paneltabs`, `links`, `guide` | Shortcuts sent as the Meta key (CDP modifier 4 or `metaKey`). The app maps `mod` to Ctrl on Linux. `guide` got as far as the topics, then Meta+K never opened the palette. |
| `phone` | Phone gateway and a companion surface that is not part of this trial. |
| `home` | Git repos plus a three-size layout audit. |
| `fileopen` | Opens a path in the default Mac app. |
| `windows` | Multi-display window frames measured on macOS. |

Other suites may still pass. They were not in the first ten because they drag, seed a lot of database rows, or press Meta. Pass a name in the workflow input to try one.
