# Subsystem C (desktop) — deviations from the plan

Plan: `2026-10-11-C-desktop.md`. Every change below is binding reconciliation from the coordinator
or a defect found while executing. Each is isolated to the file(s) named.

## Host contract (coordinator STEP 1a)
| Plan assumed | Built | Files |
|---|---|---|
| Host entry `apps/host/dist/index.js` | `apps/host/dist/main.js` (dev + packaged `app.asar.unpacked/node_modules/@idx/host/dist/main.js`) | `paths.ts`, `index.ts` |
| `IDX_PORT` env, port reuse after restart | No port env. Host picks an ephemeral port; desktop only reads it from the lockfile. `resolveHostCommand` has no port input; supervisor `command()` takes no args | `paths.ts`, `supervisor.ts` |
| Lockfile `host.lock.json` = `{pid,port}` | `host.json` = `{pid,port,token,version,protocol,startedAt}`; token required | `lockfile.ts`, `config-desktop.ts` |
| Supervisor deals in ports | Deals in `HostEndpoint {port, token}`: `start()`, `onReady()`, `currentEndpoint`, `ping(endpoint)` | `supervisor.ts` |
| `createRpcClient({ url })` from `@idx/protocol` | `createRpcClient(socket, { timeoutMs })` from `@idx/protocol/rpc` over the global `WebSocket` to `ws://127.0.0.1:<port>/?token=<token>`; calls await `ready` | `protocol-client.ts`, `endpoint.ts` |
| `window.register {window}` / `saveLayout {window}`, list may be `{windows}` | Flat Window params; `layout` coerced to an object (`{}` when null); `window.unregister {id}` added to `HostApi` | `host-api.ts` |
| No reconnect on socket drop | `HostConnection` reconnects to the same endpoint after `HOST_RECONNECT_DELAY_MS` on an unexpected close (supervisor still owns host death) | `host-api.ts` |
| Renderer gets host port via argv `--idx-host-port` | Token must not be in argv (visible in `ps`). argv carries only `--idx-window-id`; the preload does one `ipcRenderer.sendSync(IPC.bootstrap)` → `{ host: {url,port,token}, appVersion }`, trusted senders only. Bridge exposes `hostUrl`, `hostPort`, `hostToken`, `appVersion`; `onHostPort` → `onHost(cb(HostInfo))`; IPC `hostPort` → `hostChanged` | `bridge.ts`, `bridge-args.ts`, `ipc.ts`, `preload/index.ts`, `register.ts`, `startup.ts` |

## Ownership (STEP 1b, 1c)
- Desktop constants live in `packages/protocol/src/config-desktop.ts` (exported as `@idx/protocol/config-desktop` and via `export *` in `src/index.ts`). `config.ts` does not exist on this branch, so `PRODUCT_NAME = 'IDX'` and `APP_ID = 'dev.emberyard.idx'` are defined there too — **drop those two at merge** (they would collide with config.ts under `export *`).
- Names chosen to avoid colliding with A's config.ts: `DESKTOP_DATA_DIR_NAME` (= `DATA_DIR_NAME`), `HOST_DATA_DIR_ENV` (= `ENV_DATA_DIR`), `HOST_BIND_ADDRESS_DESKTOP` (= `HOST_BIND_ADDRESS`). Fold onto A's names at merge.
- `RENDERER_DEV_URL_DEFAULT` is `http://localhost:5733` (A's `RENDERER_DEV_PORT`), not the plan's 5173.
- `APP_NAME` replaced by `PRODUCT_NAME` everywhere (window title, app menu, notification fallback title, `app.setName`). `electron-builder.yml productName: IDX` must be kept in sync by hand (YAML cannot import TS).
- `packages/tokens` did not exist: created a stub `@idx/tokens` exporting only `windowBackground: { dark: '#0a0a0a', light: '#fafafa' }`. D replaces the package.

## Coordinator additions (mid-build)
- Bridge: `appVersion`, `shell.pickFolder()` (`dialog.showOpenDialog` on the sender window, `openDirectory` + `createDirectory`), `shell.pasteLastScreenshot()` (newest png/jpg/jpeg/webp ≤ 24 h in `defaults read com.apple.screencapture location`, fallback `~/Desktop`; path only). Pure logic in `main/shell/screenshots.ts` with tests; glue in `main/shell/electron.ts`. `appVersion` is delivered by the bootstrap IPC (with host info), not argv.
- Window close: user close persists the window with `projectIds: []` (restore skips it with a logged reason); windows still open at quit keep their records. Round-trip test added. (Briefly implemented with `window.unregister`; reverted to the coordinator's rule. `WindowPersister.cancel()` remains, unused by the manager.)
- Dev data dir: `<appData>/IDX-dev` when unpackaged (`app.setPath('userData', …)` before ready), `<appData>/IDX` packaged. Host data root = userData.

- `idx-file://` preview scheme (coordinator, for D): `protocol.registerSchemesAsPrivileged` (standard, secure, supportFetchAPI, stream) before ready + `protocol.handle('idx-file', …)` after ready, both verified in Electron 44.7 typings. URL form `idx-file://local/<abs path>` (fixed host so the standard-scheme parser keeps the path); bridge `shell.previewUrl(absPath)` builds it in the preload. Serves only previewable types (images, video, audio, pdf) by extension, GET/HEAD, single `bytes=` Range (206/416), `nosniff` + sandboxing CSP, no directory listing. Allowlist = non-archived project `path`s from `project.list` + the screenshot folder, realpath'd, cached, refreshed on `project.changed` (and on every reconnect); the requested file is realpath'd so symlinks cannot escape (403). Pure logic `main/files/file-protocol.ts` (tested), glue `main/files/electron.ts`. `ProjectSummary` gained optional `path`. Renderer CSP must allow `idx-file:` for img/media/object.
- `shell.revealInFinder(absPath)` → `shell.showItemInFolder`; `shell.openInEditor(absPath, 'cursor'|'vscode'|'default')` → editor CLI (`cursor`/`code`, searched on PATH plus /usr/local/bin, /opt/homebrew/bin, ~/.local/bin because Finder-launched apps get a minimal PATH), else `open -a Cursor|"Visual Studio Code"`, `default` → `shell.openPath`; false if nothing worked. IPC validates absolute path and editor value, trusted senders only. Pure logic `main/shell/editor.ts` (tested).

## Releases (STEP 1d)
- `publish` → `emberyard/idx-releases` (public), `releaseType: release`. Workflow publishes there with `GH_PAT`. Signing identity `Rahul Soni (83QS27FD9B)` and team id copied from Yantra's verified `electron-builder.yml`/`release.yml`.
- `@idx/host` is not a desktop dependency yet (package absent; `workspace:*` would break install). Add `"@idx/host": "workspace:*"` to `apps/desktop` `dependencies` at integration so electron-builder ships it.

## Toolchain
- Versions pinned exactly after checking npm on 2026-10-11: electron 44.7.0, electron-vite 5.0.0, vite 8.3.4, electron-updater 6.8.9, electron-builder 26.15.3, @types/node 22.20.5 (plan had caret ranges).
- electron-vite 5.0.0 peers `vite ^5||^6||^7`. pnpm 12 ignores the `pnpm` field in package.json, so the plan's `peerDependencyRules` went into `pnpm-workspace.yaml` (`electron-vite>vite: '8'`). (electron-vite 6.0.0-beta.8 supports Vite 8 but the spec says electron-vite 5.)
- pnpm 12 fails install on unapproved build scripts: `pnpm-workspace.yaml` `allowBuilds` = `esbuild: true`, `electron-winstaller: false`. Electron 44 downloads its binary lazily on first run (no postinstall).
- **Vite 8 drops electron-vite 5's injected `rollupOptions.external`**: the first build bundled the `electron` npm stub (with `child_process`) into the sandboxed preload and bundled electron-updater into main. Fixed by declaring externals explicitly on `rolldownOptions` (electron, node builtins, `dependencies`) and `externalizeDeps: false`. Verified: preload only `require("electron")`; main imports only electron, electron-updater, node builtins.
- `@idx/protocol/rpc` is absent on this branch. `tsconfig.json` `paths` maps it to `packages/protocol/src/rpc/index.ts` first and falls back to `src/main/host/rpc-fallback.ts` (typed stand-in that throws); `electron.vite.config.ts` aliases the fallback only when A's file does not exist. Both self-heal once A merges; delete `rpc-fallback.ts` then.
- Desktop tsconfig/vitest/electron-vite resolve `@idx/source` (TS sources), matching A/B packages.

## Defects fixed while executing the plan
- `HostSupervisor` used `readyAt = 0` as "not ready"; a host that became ready at clock 0 never reset backoff (plan test "resets backoff after a stable run" failed). Now `number | null`.
- `ChildLike.pid` made optional (`exactOptionalPropertyTypes` vs Node's `ChildProcess.pid?`).
- `BrowserManager.navigate('javascript:…')` became a search URL instead of being refused (plan test failed). Added `hasBlockedScheme()` (javascript/data/vbscript/blob/chrome/devtools/view-source) used by `navigate` and `openTab`.
- Persister test `vi.fn(async () => {})` lacked a param type (TS18048 under strict).
- `app-update.yml` is only generated for dmg/zip targets, not `--dir`; verified with an unsigned `--mac zip` build instead (contains `owner: emberyard`, `repo: idx-releases`, `releaseType: release`).
