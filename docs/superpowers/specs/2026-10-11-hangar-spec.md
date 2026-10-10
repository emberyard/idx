# Hangar — Product & Architecture Spec (v1)

Date: 2026-10-11. Owner: Rahul. Status: approved direction, building today.

## 1. What Hangar is

A Mac desktop app that is the home for every AI coding session Rahul runs. The project is the axis:
switch project and everything turns with it (sessions, browser, files, layout). Sessions are
chat-first views over the real Claude Code CLI. Everything survives restart.

Successor to Yantra. Fresh shell, fresh UI/UX. Only proven Yantra engine code is salvaged, after
review, as libraries. Visual language: T3 Code (see `docs/design/design-language.md`), with Hangar's
own identity (no T3 branding, wordmark, theme names or microcopy).

## 2. Who and how (measured, 30 days)

- One user, Mac-only (Apple Silicon), trackpad. Dark-first, light included.
- ~78 Claude prompts per active day; 96% from throwaway "sandbox" projects; ~11 project switches/day.
- Pastes text in 14–20% of prompts, drags screenshot files ~1/day, dictates ~22% (Wispr Flow).
- 22 sessions auto-resume on every launch today. This is the #1 value and must never regress.
- Uses phone Remote Control (Claude app) sometimes. Uses a terminal sometimes.
- Browser / MCP / file browser were unused only because they were painful. All three are v1 features.

## 3. Non-goals (v1)

Metrics dashboards, SDK-agent runner UI, iOS simulators, custom Gemini chat panel, a Hangar phone
app, worktree-per-session/PR pipeline, team features, Windows/Linux.

## 4. Architecture — six layers

```
┌───────────────────────────── Electron windows (views) ──────────────────────────────┐
│  Renderer (React + Tailwind v4): Shell · Chat · Terminal drawer · Files · Browser ·   │
│  Diff · Needs-you rail · ⌘K                                                          │
└──────────────────────────────▲──────────────────────────────────────────────────────┘
                               │ protocol: zod-typed JSON-RPC over local WebSocket
┌──────────────────────────────┴──────────────────────────────────────────────────────┐
│  Host (Node 22 daemon, outlives windows): projects · sandboxes · sessions · PTYs ·    │
│  attention · profiles · SQLite event log                                             │
│  Adapters: Claude (Agent SDK → installed CLI) · Gemini (CLI) · Shell (node-pty)      │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

1. **Host** (`apps/host`): a single long-lived Node process, started by the desktop app and kept
   alive by it (relaunch on crash). Owns all state. Windows never own a PTY or a session.
2. **Protocol** (`packages/protocol`): zod 4 schemas for every entity, RPC method and event; a tiny
   JSON-RPC client/server over `ws`. Both sides import the same package. No tRPC (keeps the wire
   inspectable and reusable from a future web/phone view).
3. **Desktop** (`apps/desktop`, Electron 44 main): creates windows, tray/dock badge, native
   notifications, auto-update, browser views (per-project partitions). Thin.
4. **Renderer** (`apps/renderer`): React 19, Tailwind 4, tokens from `packages/tokens`. Every window
   runs the same renderer and can show any project.
5. **Adapters** (`packages/adapter-claude`, `packages/adapter-gemini`): turn a provider into the
   common `SessionDriver` interface used by the host.
6. **Attention**: host derives `needs_you` from driver events + Claude Code hooks; desktop shows
   Dock badge and macOS notifications; renderer shows the rail and ⌘⇧U.

## 5. Domain model (protocol package owns these)

```ts
Project   { id, name, path, kind: 'repo' | 'sandbox', createdAt, lastOpenedAt, pinned, archived }
Profile   { id, label, provider: 'claude' | 'gemini', env: Record<string,string> }  // e.g. personal, bedrock
Session   { id, projectId, profileId, kind: 'claude' | 'gemini' | 'shell', title,
            status: 'idle' | 'working' | 'needs_you' | 'done' | 'error',
            providerSessionId?: string,   // Claude session id (for --resume / SDK resume)
            model?: string, permissionMode?: 'ask' | 'plan' | 'auto',
            createdAt, updatedAt, lastEventAt, pinned, archived }
Message   { id, sessionId, role: 'user' | 'assistant' | 'tool' | 'system', parts: Part[], ts }
Part      = text | image(path) | tool_use{name,input,id} | tool_result{id,output,isError}
          | thinking | worked{durationMs, toolCount} | files_changed{files:[{path,add,del}]}
Permission{ id, sessionId, tool, input, suggestions?, resolvedAs?: 'allow'|'deny'|'always' }
Window    { id, bounds, projectIds: string[], activeProjectId, layout: PanelLayout }
Attention { sessionId, projectId, kind: 'permission' | 'question' | 'done' | 'error', since }
```

RPC (host ← renderer): `project.list|create|createSandbox|promote|archive|open`,
`session.list|create|resume|fork|send|interrupt|answerPermission|setModel|setMode|rename|archive`,
`terminal.open|write|resize|close`, `files.tree|read|watch`, `attention.list|dismiss`,
`window.register|saveLayout|list`, `profile.list`, `host.ping|version`.
Events (host → renderer): `session.event{Message|Permission|status}`, `terminal.data`,
`attention.changed`, `project.changed`, `files.changed`.

## 6. Claude adapter (the core)

- `@anthropic-ai/claude-agent-sdk` **0.3.296** (verified 2026-10-11), `pathToClaudeCodeExecutable`
  = the user's installed `claude` (`~/.local/bin/claude`), `systemPrompt: { type:'preset',
  preset:'claude_code' }`, `settingSources: ['user','project','local']`, streaming input mode
  (async generator), `includePartialMessages: true`, `canUseTool` → Permission entity,
  `resume` / `forkSession` for resume and fork, `rewindFiles` for "undo to here".
- Models come from `supportedModels()` at runtime. **Never hardcode a model ID.** Default = `default`.
- Profiles are env maps applied to the SDK subprocess (`CLAUDE_SECURESTORAGE_CONFIG_DIR` for an
  alternate Keychain slot; `CLAUDE_CODE_USE_BEDROCK=1` + region for Bedrock). Personal profile = no env.
- Slash commands: `supportedCommands()` feeds the `/` menu; the CLI executes them.
- Terminal-only commands (`/login /plugin /hooks /memory /voice /vim /theme …`) open a terminal tab
  running `claude --resume <providerSessionId>` after the chat driver is paused (one writer rule).
- Session transcripts stay in `~/.claude/projects/...`; Hangar stores only its index + rendered
  message cache in SQLite.
- Attention: `needs_you` when a Permission is pending, when the assistant asks a question and the
  turn ends, or on `error`. `done` when a turn ends with no question.
- Remote Control: terminal sessions may be started with `claude --remote-control`; chat sessions
  are SDK sessions (Remote Control there is out of scope v1; verify, don't assume).

## 7. Other drivers

- **Shell** (`node-pty` 1.1): PTY per terminal; **the PTY is told the size on every fit** (Yantra's
  root-cause bug). xterm 6.0 with WebGL addon, DOM fallback. No canvas addon (unsupported on xterm 6).
- **Gemini**: `gemini` CLI is installed; the Agent task must first verify, from Google's current
  docs, which CLI (`gemini` vs Antigravity `agy`) accepts the user's login, then implement a PTY-backed
  driver (terminal view) with resume. Chat rendering for Gemini is v1.1.

## 8. Windows and restore

- Every window is equal: a project strip at top; any window can open any project; drag a project
  tab out → new window; drop onto another window's strip → moves it. "Move to window" menu too.
- Host persists `Window[]` every change; desktop restores all windows on launch, each at its bounds
  with its projects and layout. A window whose projects are missing is skipped with a logged reason.
- Sessions: the host keeps drivers alive across window close. On host start, the N most recent
  Claude sessions (N=8) resume eagerly; others resume on first open. A session that cannot resume
  shows "Resume failed · Retry" instead of silently becoming a shell.

## 9. Renderer surfaces (all in T3 language, Hangar identity)

- **Shell**: 52px top bar (traffic lights inset 16,19), project strip, left sidebar 256px (sessions
  grouped Needs you / Working / Idle / Settled, per project), main area, right panel (Files / Browser
  / Diff / Terminal), composer. Sidebar collapses at < 1000px.
- **Chat**: user bubble only (18px radius), assistant prose flush, tool calls folded into
  "Worked for 3m 12s ›" rows, files-changed card with Open diff, permission cards inline (Allow /
  Always / Deny, keyboard 1/2/3), thinking collapsed.
- **Composer**: 22px radius glass slab, multi-line, paste/drag images and files, `@` file picker,
  `/` command menu, model + mode + profile pickers, queue-vs-redirect when a turn is running,
  ↑ prompt history, ⌘⇧V "paste last screenshot".
- **Needs-you rail**: cross-project list with state glyph, one-line summary, waiting time; ⌘⇧U jumps
  to the next; Dock badge count.
- **⌘K**: fuzzy over projects (recency + running state), sessions, commands.
- **Files**: tree + preview (markdown, images, video, pdf, code read-only) + Open in Finder/Cursor.
- **Browser**: `WebContentsView` per project with `persist:project-<id>` partition; tabs; address bar;
  "open external". No CDP in v1.
- **Settings**: General, Appearance (dark/light/system), Profiles, Shortcuts, About/Update.
- **Empty states and skeletons** for every list. Stepped pulse, no shimmer.

## 10. Design constraints

- Tokens: `packages/tokens` = `docs/design/reference-tokens.dtcg.json` adapted: neutral zinc light,
  `#0a0a0a` dark with white-alpha layers, sidebar pure black in dark, **accent = indigo at T3's
  lightness/chroma**, code wells stay dark in light mode. System font stack; mono for code only.
- Chrome text 14px/12px, controls 32px tall, 8px radius, 1px hairlines, shadows only on floating
  layers, motion 150–200ms. Lucide icons, stroke 2.
- Light + dark complete from day one; `prefers-color-scheme` default, user override.

## 11. Salvage from Yantra (port as `packages/salvage/*` only after reading and testing)

Source: `../desktop/src/main/terminal/manager.ts` (PTY + Claude session-id capture),
`../desktop/src/main/library.ts` + sandbox lifecycle, browser partition isolation + vault,
notification routing. Port behaviour and tests, not UI, not file layout.

## 12. Quality gates

`pnpm typecheck && pnpm test && pnpm build` must pass before any commit lands on main. Vitest for
host/protocol/adapters; renderer components get render tests for empty/loading/error states.
Commit small and often. Conventional commits.

## 13. Global constraints

- Node 22, pnpm, TypeScript 7, ESM everywhere. Electron 44.7, electron-vite 5, Vite 8, Vitest 5.
- No hardcoded model IDs, prices or API endpoints; read from the SDK/CLI at runtime.
- No secrets in the repo. No generated dumps, screenshots or data in the repo (emberyard rule).
- All config constants through one `packages/protocol/src/config.ts`.
- App id `dev.emberyard.hangar`. Name "Hangar". Never use T3/Anthropic names or logos in UI.
