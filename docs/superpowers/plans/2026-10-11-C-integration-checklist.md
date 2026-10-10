# Subsystem C (desktop) — integration checklist

Run after A (protocol + host), D (renderer, tokens) and C are merged.

## Merge fix-ups (A + B already merged into build/C at 8d68df6; done: rpc fallback removed, PRODUCT_NAME/APP_ID from config.ts, @idx/host dependency)
- [ ] Fold the remaining `packages/protocol/src/config-desktop.ts` constants into `config.ts`; switch `@idx/protocol/config-desktop` imports in `apps/desktop/src/**` to `@idx/protocol/config`.
- [ ] Wire real drivers in `apps/host/src/main.ts` (today: zero drivers unless `IDX_FAKE_DRIVER=1`; the daemon starts cleanly either way).
- [ ] Replace the `packages/tokens` stub with D's package; keep `windowBackground`.
- [ ] Renderer imports `type { IdxBridge } from '@idx/desktop/bridge'`, reads `window.idx.hostUrl` / `hostToken`, reconnects on `window.idx.onHost`, calls `browser.setPanel(projectId, null)` before overlays (⌘K, menus); its CSP allows `idx-file:` for img/media/object.
- [ ] Renderer Vite dev server on `RENDERER_DEV_PORT` (5733), `build.outDir = dist`, `base: './'`.
- [ ] Root `pnpm typecheck && pnpm test && pnpm build` green.

## Packaging dry run (unsigned)
- [ ] `pnpm --filter @idx/desktop package:dir`; `codesign -dv apps/desktop/release/mac-arm64/IDX.app` shows `Signature=adhoc` (verified on build/C, d673a0e+)
- [ ] `ls release/mac-arm64/IDX.app/Contents/Resources/renderer/index.html`
- [ ] `ls release/mac-arm64/IDX.app/Contents/Resources/app.asar.unpacked/node_modules/@idx/host/dist/main.js`
- [ ] `cat release/mac-arm64/IDX.app/Contents/Resources/app-update.yml` shows `owner: emberyard`, `repo: idx-releases`.
- [x] `@idx/host` and `better-sqlite3` land in `app.asar.unpacked/node_modules` with pnpm's default linker (verified on build/C); the packaged app boots the host (`IDX_DATA_DIR=/tmp/x …/IDX.app/Contents/MacOS/IDX` → `restored 1 window(s)`, clean shutdown).
- [ ] Re-check once renderer/dist exists: `Resources/renderer/index.html` present.

## Smoke test (packaged app; dev uses `~/Library/Application Support/IDX-dev`)
- [ ] `open apps/desktop/release/mac-arm64/IDX.app`; `~/Library/Application Support/IDX/host.json` exists with mode 0600 and pid/port/token.
- [ ] Host never starts (e.g. `IDX_HOST_NODE=/nonexistent`): after 20 s a Retry/Quit dialog shows the last host output; Retry restarts immediately; Quit exits with no windows.
- [ ] Page-initiated `window.open('file:///etc/passwd')` and a remote page navigating to `file:` are refused; typing `java\tscript:alert(1)` in the address bar does nothing.
- [ ] `kill -9 <pid>`: within ~1 s host.json shows a new pid and port; `logs/main.log` has `host down (exit code=null signal=SIGKILL); restarting in 500ms`; open windows reconnect (renderer got `onHost`).
- [ ] `logs/main.log` and `logs/host.log` never contain the token (`grep <token> logs/*` → nothing).
- [ ] Traffic lights inset at (16,19), no title bar; ⌘⇧N opens a second window.
- [ ] Two projects in window 1; drag one tab outside both windows → new window; "Move to Window ›" moves it back.
- [ ] Close one window with the red button, quit with ⌘Q, relaunch: the closed window stays closed (`restore: skipped window … window has no projects (closed by user)`), every other window returns at its bounds with its projects; `restored N window(s)`.
- [ ] Archive a project, quit, relaunch: `restore: skipped window … all projects missing: …`.
- [ ] Browser panel loads `localhost:5733` inside the panel, never over the 52 px bar; follows window resize.
- [ ] ⌘⇧V → `window.idx.shell.pasteLastScreenshot()` returns the newest screenshot path; "Open project" → `pickFolder()` shows the folder sheet on that window.
- [ ] Files panel: `<img src={idx.shell.previewUrl(path)}>` renders a project image; a `.mp4` seeks (206 responses); a path outside every project root / screenshot folder → 403; a symlink inside a project pointing outside → 403.
- [ ] Reveal in Finder selects the file; Open in Cursor / VS Code opens it (try both with and without the CLI installed).
- [ ] Dock badge counts sessions needing you; a notification click focuses the right window/project/session.
- [ ] Update path (only on a real tagged release): status reaches `ready`; Install shows `installing`, then relaunches via `quitAndInstall(true, true)`; `autoInstallOnAppQuit` stays false.

## Release (needs Rahul)
- [ ] Create public `emberyard/idx-releases`; set `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `CSC_LINK`, `CSC_KEY_PASSWORD`, `GH_PAT` (write to idx-releases) on the source repo.
- [ ] Self-hosted runner with labels `[self-hosted, macOS, ARM64]` available to the repo.
