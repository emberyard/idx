# Subsystem D — deviations from the plan

Plan: `2026-10-11-D-renderer.md`. Every place the build differs from the plan, and why.

## Step 0 — plan recovery
- The plan was split across two planner messages; the seam (mid-`DropdownMenu.tsx`) was joined by dropping the duplicated partial line. Renamed Hangar → IDX throughout, including the `hg-` decl / keyframe prefixes the first pass missed (`css.ts`, `styles.css`).
- `Starting ${PRODUCT_NAME}` boot label: the plan's Task 29 snippet does not import `PRODUCT_NAME`; the import is added at execution.

## Tokens
- **Contract aliases (reconciliation a).** `toCss()` also emits unprefixed `--code-background`, `--code-foreground`, `--terminal-selection`, `--error`, `--success`, `--warning`, `--info`, `--font-mono`, `--text-code` (13px), `--control-radius` inside every theme block, because subsystem E's xterm theme reads them. `TERMINAL_SELECTION` became a named token export.

## Config / protocol
- **`RENDERER` constants are not in `packages/protocol/src/config.ts`.** In this worktree `config.ts` is the minimal stub the lead allowed (`PRODUCT_NAME`, `APP_ID` only; subsystem A owns the real file). `RENDERER` lives in `packages/protocol/src/subsystem-d.ts` and the renderer imports all config through one local module, `apps/renderer/src/config.ts`, exposed as the package subpath import `#config`. Every plan import of `@idx/protocol/config` is rewritten to `#config`. At merge: move `RENDERER` into A's `config.ts` and change the one re-export line.
- `@idx/protocol` exports `./config` and `./subsystem-d` in the same `@idx/source` / dist shape as `./driver`. The renderer resolves workspace packages through the `@idx/source` condition (tsconfig `customConditions` + Vite `resolve.conditions`).
- `predev` dropped: pnpm does not run pre-scripts by default, so `dev` and `build` run the tokens build inline (`pnpm --filter @idx/tokens build && vite …`).
- xterm packages are not installed by D; subsystem E brings them with its terminal files.

## Host bridge (Task 4) — reconciliation (b) and (c)
- **Entity types are mirrored in `src/host/rpc.ts`** from subsystem A's `@idx/protocol/schemas` (A's schemas are not in this worktree). Every renderer file imports entity types from `host/rpc`, never from `@idx/protocol`. Merge = swap the mirror block for a type re-export. A's extra fields are mirrored (`Permission.ts` required, `Session.lastError`, `Message.checkpointId`, permission detail fields).
- **The renderer-facing `RpcMap` keeps the plan's convenient shapes; `src/host/client.ts` translates to A's wire shapes**: `{sessionId}` → `{id}` for session methods; `session.send` → `{id, input:{text, images?, delivery?}}` (image attachments → `images`, file attachments appended as `@path`); `files.read` `{encoding, content}` → `{kind:'text'|'binary'}`; `files.watch` adds `watch:true`; `window.saveLayout` → `{id, layout}`; layout `{sidebarOpen, rightPanel:{open,tab}}` ↔ A's loose `PanelLayout {sidebarCollapsed, rightPanel: tab|null, rightPanelTab}`; `session.event` `{sessionId, event}` is flattened to the plan's `{sessionId, type, …}`.
- `session.messages` result adopts A's `{messages, pendingPermissions}` (plan had `Message[]`), so permission cards survive a reload.
- `SessionEvent` gains A's `delta` variant (text/thinking streaming appends).
- `files.tree` is one directory level (A's shape, `dir` param) instead of the plan's recursive tree.
- `terminal.open` drops the plan's `resumeSessionId` for E's `launch: {type:'claude-handoff', sessionId, remoteControl}`.
- **`src/host/wire.ts` is a STUB of A's `createRpcClient`** (same API, no zod) so this worktree runs against a real host; merge swaps the import in `client.ts` and deletes `wire.ts`. `createHostClient` takes injectable `socket`/`rpc` deps (tested without a real WebSocket) and **reconnects with backoff** (`RENDERER.reconnect`), re-subscribing events; status goes `connecting → open → closed → connecting`.
- New in `packages/protocol/src/subsystem-d.ts`: `methodsD` (`session.commands`, `session.models`, `session.diff`), `eventsD` (`window.changed`), `AttentionSummary`, `TerminalLaunch`, plus `RENDERER`. A's client drops events / results for names outside its maps, so these only work end-to-end after the merge fold.
- **Preload: `src/host/preload.ts` adapts C's `IdxBridge` to the plan's `IdxPreload`** (mirror of `@idx/desktop/bridge` types inline; no `declare global`, to avoid clashing with C's declaration at merge). Mappings: `moveProject` → `window.moveProject(id, 'new'|windowId)`; per-project browser calls → C's tab-id API (active tab tracked from `onTabs`/`list`; `show/setBounds/hide` → `setPanel`); `update` `{phase}` → `{state}`; added `drag.{start,drop,end}`, `onMenuCommand`, `onFocusSession`.
- **Bridge gaps for subsystem C** (adapter fallbacks in place): no `revealInFinder` (opens the parent folder via `openExternal(file://…)`), no `openInEditor` (uses the `cursor://file/<path>` deep link), no `saveClipboardImage` (rejects → pasted clipboard *images* show an error toast; ⌘⇧V screenshot path still works), no `webUtils.getPathForFile` (`pathForFile` falls back to `File.path`, else dropped files are skipped).
- Tests install the adapter mock through `setPreloadForTests` (`installPreloadMock()` in setup). The plan's `window.idx.*` assertions become `pm().*` (`getPreloadMock`).

## Store / actions (Tasks 10–11)
- `applySessionEvent` handles A's `delta` events (`applyDelta`: append to the trailing text/thinking part, creating an assistant message if the id is new).
- `loadMessages` stores `pendingPermissions` (unresolved) next to the history.
- `hydrate` restores `sidebarOpen` / `rightPanel` from this window's saved layout (spec §8 restore).
- **Terminal tabs are renderer-local** (reconciliation a): `terminals: Record<projectId, TerminalTab[]>` with `TerminalTab {id, launch?}`; `openTerminal(handoffSessionId?)` no longer calls `terminal.open` (E's registry opens the PTY when the view mounts) and sets `launch: {type:'claude-handoff', sessionId, remoteControl:false}` for terminal-only commands. Added `closeTerminal`.
- Queue / redirect stay renderer-side as planned (queue held in the store and flushed when the turn ends; redirect = interrupt + send). The wire's `delivery` field is supported by the client adapter but not used yet.

## Shell (Tasks 12–14)
- `useShortcuts` also subscribes to `preload().onMenuCommand` (C's native menu may own accelerators) and maps menu commands to the same handlers (`shortcutForMenuCommand`).
- **Project drag uses C's main-owned drag protocol**: `dragstart` → `drag.start(projectId)`, drop on any strip → `drag.drop(index)`, `dragend` → `drag.end()` (main tears off into a new window when there was no drop, using the OS cursor). The plan's `classifyDragEnd` stays in `drag.ts` (tested) but is no longer used by the strip. The plan's drop test expected index 0 although jsdom tabs have zero width; corrected to 2.
- Permission card uses A's optional detail fields: `title` / `displayName` for the heading, `description` / `decisionReason` as a muted line, and hides **Always allow** (and ignores key 2) when `allowAlways === false`. Links in prose are underlined foreground, not primary (accent stays on act-now controls).
- Composer attachments: the plan's paste test expected alt `p.png` but the default mock saves `/tmp/idx/paste-1.png`; corrected to `paste-1.png`.
- `@` file picker walks A's one-level `files.tree`: the query's directory part selects the level (`@src/co` lists `src/`), directories complete as `@dir/` without a trailing space and keep the picker open (`flattenEntries`, `applyCompletion`).
- Terminal-only `/` commands (`RENDERER.terminalOnlyCommands`) open a store terminal tab with the claude-handoff launch instead of calling `terminal.open`; test updated accordingly.
- Rename fallout in plan tests (`hangar` → `idx` broke fuzzy fixtures): fuzzy test uses `workbench`; palette test queries `idx`.
- Browser: the adapter's `show` no longer auto-opens a tab (the view's empty state invites an address); `NativeViewHost` no longer double-hides when an overlay opens (cleanup already hides).
- C's bridge gained `shell.revealInFinder`, `shell.openInEditor(abs, 'cursor'|'vscode'|'default')` and `shell.previewUrl` mid-build; the adapter now uses the first two directly (gaps closed). Still missing on the bridge: `saveClipboardImage`, `pathForFile`.
- Files tree loads directories lazily (one `files.tree {dir}` level per expand, refreshed on `files.changed`), and still renders inline `children` if a host sends a nested tree.
- `fileUrl` encodes per path segment (`encodeURIComponent`), matching C's `idx-file` handler, instead of `encodeURI` (which left `#`/`?` unescaped).

## Terminal (Task 27) — reconciliation (a)
- **Plan Task 27's own xterm implementation was skipped.** `src/panel/TerminalPanel.tsx` is a thin tabs wrapper that renders E's `<TerminalView terminalId open={{projectId, cwd, cols, rows, launch?}} visible />` for every tab (all stay mounted; only the current one is visible, so xterm survives tab switches). Tab labels: `Shell N`, or `Session N` for a claude handoff. Close → `actions.closeTerminal`.
- `src/terminal/` holds **typed STUBs of E's nine files** (each marked `// STUB: replaced by subsystem E at merge`), signature-compatible with E's real exports as of E@cc56929 (`TerminalRegistryProvider`/`useTerminalRegistry`, `TerminalView(TerminalViewProps)`, `OpenInTerminalButton`, `TerminalRegistry`, `createDefaultRegistry(client)`, `createRpcTransport`, `HostClient`, …). `src/terminal/index.ts` is D's barrel and stays at merge. Stubs never call `fit()` or resize a PTY.
- **All `terminal.*` methods were removed from D's `RpcMap` and `client.ts`** — E's source-level invariant test scans every non-test file in `apps/renderer/src` for `'terminal.resize'` and would have failed on D's map. Terminal RPC goes only through E's transport. `untypedClient(client)` (in `host/client.ts`) adapts `HostClient` to E's untyped `{call, on}`; unknown methods pass through the translator untouched. D adds its own guard, `src/terminal/boundary.test.ts`, that fails if anything outside `src/terminal` calls `.fit()` or names `terminal.resize`.
- Tokens also emit the unprefixed names E's components use in arbitrary-value classes: `--background`, `--foreground`, `--muted-foreground`, `--border`, `--accent` (= hover fill), `--space-2`, `--control-height`, `--control-padding-x`, `--icon-size`, `--disabled-opacity`, `--text-xs`, `--text-sm`.
- **Merge notes for the lead:** E also created `apps/renderer/package.json` (+ its own vitest `test-setup.ts`) in its worktree; keep D's package.json (it already has the React/testing stack) and add E's `@xterm/xterm 6.0.0`, `@xterm/addon-fit 0.11.0`, `@xterm/addon-webgl 0.19.0`. E's TerminalView imports `TerminalOpenParamsInput` / `TERMINAL` from `@idx/protocol` (E's `subsystem-e.ts`, `config-e.ts`). The registry provider is mounted at the app root (Task 29) with `createDefaultRegistry(untypedClient(client))`.
- `lucide-react` pinned to **1.54.0** (plan said 1.55): 1.55.0 was published inside the workspace's pnpm `minimumReleaseAge` window, and E already pins 1.54.0. Other majors verified with `npm view` on 2026-10-11: react/react-dom 19.3.0, tailwindcss + @tailwindcss/vite 4.3.3, vite 8.3.4, @vitejs/plugin-react 6.1.2, zustand 5.0.15, shiki 4.5.0 (plan assumed an older major; `codeToHtml` + `createCssVariablesTheme` unchanged), react-markdown 10.1.0, remark-gfm 4.0.1, @testing-library/react 16.3.3, user-event 14.6.7, jest-dom 7.0.1, jsdom 30.1.2.

## App (Task 29)
- Boot label and host-error title use `PRODUCT_NAME` (`Starting ${PRODUCT_NAME}`, `Can't reach the ${PRODUCT_NAME} host`).
- The app root mounts E's `TerminalRegistryProvider` with `createDefaultRegistry(untypedClient(client))`.
- Added: `useDesktopSignals` (notification click → `onFocusSession` focuses the session; File › Open project menu → `addFolder`), `preload().onHost` → `client.setEndpoint(port, token)` (host restarted on a new port/token), and a quiet `refresh()` re-sync after any reconnect (no boot skeleton).
- xterm module mocks dropped from the App test (D no longer imports xterm).

## Visual fidelity pass (after Task 29)
Headless Chrome screenshots of a scratch FakeHost page (not committed) vs gallery 24 dark/light:
- **Shell restructured:** the sidebar now runs the full window height with its own 52px drag strip under the traffic lights; the top bar sits over the main column only and has no bottom hairline (as in the reference). The top bar reserves the traffic-light inset only when the sidebar is hidden.
- Transcript block gap 8px → 20px (reference rhythm between bubble, "Worked for" row and prose).
- `composer-min` token 56px → 72px (reference composer is a taller slab).
- `index.html` CSP `connect-src` also allows `ws://localhost:*` so Vite HMR works in dev.
- Checked and matching: 52px bar, 256px sidebar (pure black in dark, zinc-50 in light), 18px user bubble, no assistant bubble, hairline under "Worked for", 22px glass composer with round indigo send, code wells dark in both themes, changed-files card with +/− in success/error tones.

## Merge with main (A+B @ 8d68df6) — supersedes the "merge notes" above
- `packages/protocol/src/config.ts` is A's; D's minimal stub is gone. `RENDERER` (incl. `reconnect`) now lives in A's `config.ts`. `apps/renderer/src/config.ts` (`#config`) re-exports `PRODUCT_NAME`, `APP_ID`, `RENDERER` from `@idx/protocol/config`.
- **`subsystem-d.ts` deleted; folded into A's schema maps:** entities gain `SlashCommand`, `ModelInfo`, `FileDiff` and `Attention.summary?`; `methods` gain `session.commands {projectId, sessionId?}`, `session.models {profileId?, sessionId?}`, `session.diff {sessionId, messageId}`; `events` gain `window.changed {window: AppWindow}`. A's contract test lists them as documented additions. `TerminalLaunch` was not folded: terminal params are E's.
- **Host (only what the fold requires):** `router.ts` registers the three methods (A's router test requires every non-terminal/files method). `session.commands` / `session.models` ask the live Claude driver (`supportedCommands()` / `supportedModels()`, narrowed with an `isClaude` guard) and return `[]` when there is no live session. **`session.diff` throws "Per-turn diffs are not available yet"** (no checkpoint-to-checkpoint snapshots in the host yet), so the Diff view shows its error state instead of claiming "no changes". New router test covers all three.
- `src/host/wire.ts` stub deleted; `client.ts` uses A's `createRpcClient` from `@idx/protocol/rpc` (zod-validated results and events) with D's reconnect/backoff, `setEndpoint` (onHost) and translation layer on top. `RawRpcClient` is a local structural type, so tests still inject a fake.
- `src/host/rpc.ts` no longer mirrors entities: it re-exports them from `@idx/protocol/schemas`. Only `PanelLayout` (+ `rightPanelTab`) and `WireWindow` remain as thin extensions of A's types. `AttentionItem = Attention`.
- The model picker asks only when a session is active (`{sessionId, profileId?}`) and says "Models appear once the session starts" otherwise, because the host's catalogue comes from the live driver. Two Composer tests now ignore that `session.models` call.
- Still open: per-turn diff in the host, a pre-session model catalogue (the host could probe the SDK without a session), the bridge gaps for C, and E's real terminal files replacing the stubs.

## Verifier fixes (after 297fe57) + merge with main (C @ ebb5c59)
1. **Restore (spec §8).**
   - The renderer calls `project.open` with A's `{id}` shape (no `windowId`).
   - **Window state goes through the bridge, not a direct host call.** Every change to the strip, the active project or the layout calls `preload().persistWindow({projectIds, activeProjectId, layout})`, which maps to C's `window.update(patch)` with the layout in wire form. C's main owns the window records: it registered the window under the bridge's `windowId`, moves a project that is open in another window, and persists the record to the host with `window.saveLayout` (debounced, disarmed until restore finishes).
   - Writing to the host directly from the renderer would have raced main's own persister, which would overwrite the renderer's projectIds with its stale model. C's bridge doc already names `window.update` as "the only way the renderer persists projectIds / activeProjectId / layout". The renderer no longer calls `window.saveLayout` at all (the entry was removed from `RpcMap`).
   - A's `window.saveLayout` schema already accepted `projectIds` / `activeProjectId`, and the host already wrote them.
   - **The host now broadcasts `window.changed {window}` after every register/saveLayout/unregister write.** Unregister sends the last record.
   - The renderer applies both `window.changed` (hydrate listener; ignores other windows) and the bridge's `window.onState` (`useDesktopSignals`). A project moved out disappears from the source window, and both windows stay in sync.
   - No echo: the renderer only persists after boot and only on a real change.
   - Tests: host `window-service` (saveLayout with projectIds → `list()` returns them; `window.changed` on register, save and unregister); renderer `actions` (open project → `persistWindow` with the strip; nothing persisted while booting); `hydrate` (a project moved out disappears; other windows' events are ignored); `preload` (`persistWindow` → `window.update` with the wire layout).
2. **Product name and guard.**
   - `index.html` has an empty `<title>`; `main.tsx` sets `document.title = PRODUCT_NAME`.
   - The token guard now scans `.ts`, `.css` and `index.html`, not only `.tsx`. New rules: raw `Npx` lengths and a literal `IDX`.
   - New size tokens `hairline` (1px), `focus-ring` (2px) and `focus-offset` (1px) replace the raw px in `styles.css`.
3. **Focus and contrast.**
   - The composer slab gets a `focus-within` ring with the same tokens as buttons (`ring-2 ring-ring ring-offset-1 ring-offset-background`).
   - `Kbd` gains `tone="on-primary"` (`bg-primary-foreground/20 text-primary-foreground`), used for the "1" hint on **Allow once**.
4. **Small fixes.**
   - `createHostClient.on()` drops the underlying RPC listener when the last handler for that event unsubscribes, and re-subscribes on the next `on()`.
   - `preload.ts` imports `IdxBridge` and friends from `@idx/desktop/bridge` (`@idx/desktop` is a renderer devDependency, types only); the mirror is gone.
   - Shiki loads on first code block and the markdown pipeline is `React.lazy` (`LazyMarkdown`, plain-text fallback). **Main chunk: 598 kB → 441 kB.** Vite still warns about shiki's own lazy language chunks (wasm, cpp, emacs-lisp > 500 kB). Those load only when that language is shown.
5. **Merge with C.**
   - D's `@idx/tokens` replaces C's placeholder. `windowBackground` is now exported, derived from the page background tokens, so the window doesn't flash on open (light changes from C's `#fafafa` to `#fcfcfc`).
   - The tokens package also exports the `@idx/source` condition.
   - The renderer's Vite dev port defaults to `RENDERER_DEV_PORT` (desktop's dev URL); `IDX_RENDERER_PORT` overrides it.
   - C's `electron-builder` takes `../renderer/dist`, which `pnpm build` produces (`base: './'`, so it loads from `file://`).
6. **Ahead of E's merge.** The files translators in `client.ts` (`files.tree {dir}`, `files.read` encoding, `files.watch {watch:true}`) are the only shape assumptions left there. Terminal RPC is not in `client.ts` at all (E's transport). Expect to touch only the `files.*` entries in `T` and `FileNode`/`FileContent` in `rpc.ts`.

## D+E integration (merge build/E @ 62a1dc4)
- **Terminal:** D's nine stubs are replaced by E's real files. D keeps `src/terminal/index.ts` (barrel) and `boundary.test.ts`; the boundary test excludes `src/terminal/**` (E's registry is the only fit/resize site, and E's own `pty-resize-invariant.test.ts` still passes on the merged tree). `untypedClient` now returns E's `Pick<RpcClient, 'call' | 'on'>` (terminal methods/events pass through `client.ts` untranslated). `TerminalPanel` renders E's `TerminalView` with `{projectId, cwd: project.path, cols, rows, launch?}`; the claude handoff launch goes through E's `terminal.open`.
- **Renderer package:** D's `package.json` / `tsconfig.json` / Vite-embedded Vitest config are kept; E's `@xterm/xterm 6.0.0`, `@xterm/addon-fit 0.11.0`, `@xterm/addon-webgl 0.19.0` and `@types/node` were added, and `tsconfig` gains the `node` types for E's source-scanning test. E's `vitest.config.ts` was deleted: Vitest would have preferred it over D's config and dropped D's jsdom setup. E's tests carry `@vitest-environment jsdom` and run under D's setup. Renderer total: 52 files / 365 tests (incl. E's).
- **Protocol:** E's methods/events/entities/config are taken whole (`TerminalOpenParams`/`Result`, `files.tree {root,dir,depth}`, `files.read {root,path,as}`, `files.watch {root,on}`, `files.reveal`, `terminal.data.offset`, `terminal.exit|resized|claudeSession`, `files.changed {root,changes,error?}`, `TERMINAL`/`FILES`/`GEMINI` config). D's `session.commands|models|diff` and `window.changed` are re-applied on top; the contract test lists both sets.
- **Files UI aligned to E's shapes:** renderer `files.*` calls take `root` (the project's path from `project.list`), not `projectId`. `client.ts` sends `{root, dir, depth: 1}` / `{root, path, as: 'text'}` and maps `entries`, and maps `kind: text | binary | too_large` → the preview shows **"Binary file"** or **"Too large to preview" + Open in editor**. `FilesView` holds the refcounted watch (`on: true` on mount, `on: false` on unmount) and refreshes when `files.changed.root` matches. `EventMap` gains `terminal.exit|resized|claudeSession` and `terminal.data.offset`. Profiles: the settings view already shows env keys only (values are masked by the host).
- **Token / theme check:** E's components use `--code-background`, `--code-foreground`, `--terminal-selection`, `--error|success|warning|info`, `--font-mono`, `--text-code`, `--control-radius`, `--background`, `--foreground`, `--muted-foreground`, `--border`, `--accent`, `--space-2`, `--control-height`, `--control-padding-x`, `--icon-size`, `--disabled-opacity`, `--text-xs`, `--text-sm`. D emits all of them in every theme block; no clash. A fake-host screenshot of the terminal panel (DOM renderer: headless Chrome draws WebGL canvases blank) shows the dark well in light theme with token ANSI colours.
- **Merge main @ 0c289f3** (E's FIFO fix: `FileEntry.kind` gains `'other'`). The Files tree lists `other` entries as non-openable (`aria-disabled`, `FileX` icon, muted, no `files.read`), and the `@` picker leaves them out.

## build/D2 (after the D merge at b4254eb)
- **xterm is lazy.** `src/terminal/lazy-registry.ts` (`createLazyRegistry`) wraps E's `createDefaultRegistry` behind `import('./default-registry.js')`: xterm, its addons and xterm.css load on the first terminal `attach`. It forwards the registry's public contract (`has/attach/detach/fitAndSync/applyAppearance/dispose`; before load there is nothing mounted, so those are no-ops), so E's registry and both resize-invariant tests are untouched. The barrel no longer re-exports the eager registry (its side-effect imports pulled xterm into the main chunk). **Main chunk 899 kB → 448 kB**; xterm lives in `default-registry-*.js` (451 kB).
- **Token guard reads CSS from disk** (`readFileSync`): Vitest's `css: false` made `?raw` CSS imports empty. Every scanned file must be non-empty. A test runs the rules on a scratch copy of `styles.css` with `color: #ff0000` appended and expects the hex rule to fire. Manually verified too: appending that line to the real `styles.css` fails `../styles.css uses tokens only` (reverted).
- **Profile default.** `profile.list` is sorted personal → other Claude → others (`sortProfiles`). A new session's profile is the project's last-used one (persisted in prefs `profileByProject`, written on pick and on session create), else Settings' default, else `personal` (`DEFAULT_PROFILE_ID`), else the first Claude profile; applied at boot and on every project switch.
- `src/terminal/index.ts` comment no longer mentions stubs.
