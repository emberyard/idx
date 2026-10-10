# Subsystem C (desktop) — integration checklist

Run after A (protocol + host), D (renderer, tokens) and C are merged.

## Merge fix-ups
- [ ] Fold `packages/protocol/src/config-desktop.ts` into `config.ts`; delete its `PRODUCT_NAME`/`APP_ID` duplicates; map `DESKTOP_DATA_DIR_NAME`→`DATA_DIR_NAME`, `HOST_DATA_DIR_ENV`→`ENV_DATA_DIR`, `HOST_BIND_ADDRESS_DESKTOP`→`HOST_BIND_ADDRESS`; update `@idx/protocol/config-desktop` imports in `apps/desktop/src/**` to `@idx/protocol/config`.
- [ ] Delete `apps/desktop/src/main/host/rpc-fallback.ts`, the `paths` entry in `apps/desktop/tsconfig.json`, and the `alias` in `electron.vite.config.ts`. Typecheck `protocol-client.ts` against A's real `createRpcClient`/`WebSocketLike` types (only file to adjust).
- [ ] Confirm the host reads `IDX_DATA_DIR`, writes `<dataRoot>/host.json` (0600) with `token`, and refuses tokenless sockets.
- [ ] Add `"@idx/host": "workspace:*"` to `apps/desktop` `dependencies`; `pnpm install`.
- [ ] Replace the `packages/tokens` stub with D's package; keep `windowBackground`.
- [ ] Renderer imports `type { IdxBridge } from '@idx/desktop/bridge'`, reads `window.idx.hostUrl` / `hostToken`, reconnects on `window.idx.onHost`, calls `browser.setPanel(projectId, null)` before overlays (⌘K, menus).
- [ ] Renderer Vite dev server on port 5733 (`RENDERER_DEV_URL_DEFAULT`), `build.outDir = dist`, `base: './'`.
- [ ] Root `pnpm typecheck && pnpm test && pnpm build` green.

## Packaging dry run (unsigned)
- [ ] `cd apps/desktop && CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac zip --arm64 --publish never -c.mac.notarize=false -c.mac.identity=null`
- [ ] `ls release/mac-arm64/IDX.app/Contents/Resources/renderer/index.html`
- [ ] `ls release/mac-arm64/IDX.app/Contents/Resources/app.asar.unpacked/node_modules/@idx/host/dist/main.js`
- [ ] `cat release/mac-arm64/IDX.app/Contents/Resources/app-update.yml` shows `owner: emberyard`, `repo: idx-releases`.
- [ ] If `@idx/host` or a native module is missing (pnpm symlinks), add `node-linker=hoisted` to a root `.npmrc`, reinstall, repeat.

## Smoke test (packaged app; dev uses `~/Library/Application Support/IDX-dev`)
- [ ] `open apps/desktop/release/mac-arm64/IDX.app`; `~/Library/Application Support/IDX/host.json` exists with mode 0600 and pid/port/token.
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
