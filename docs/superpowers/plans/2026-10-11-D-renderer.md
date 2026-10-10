# IDX Renderer & Tokens (Subsystem D) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `packages/tokens` (TS token source → generated CSS custom properties + Tailwind 4 theme) and `apps/renderer` (React 19 UI: primitives, shell, chat, composer, needs-you rail, ⌘K, Files, Browser, Diff, Terminal, Settings). The renderer talks only to the host over `@idx/protocol` and to Electron through preload `window.idx`.

**Architecture:** Tokens live in one typed TS module. `toCss()` turns them into `--idx-*` variables for light, dark and system, plus an `@theme inline` block. That block **resets Tailwind's default palette**, so components can only use semantic utilities (`bg-background`, `h-control`, `rounded-control`, `text-sm`). The renderer reaches the host through one adapter, `HostClient`, which wraps the protocol client. A zustand vanilla store is hydrated by RPC and kept current by host events. Every surface reads from the store through a selector and changes things only through `actions`. Primitives are our own code, with no component library. Tests run against a `FakeHost` and a preload mock.

**Tech Stack:** React 19.3, Tailwind 4.3 (`@tailwindcss/vite`), Vite 8, Vitest 5 + jsdom + @testing-library/react + user-event + jest-dom, zustand 5, lucide-react 1.55, react-markdown + remark-gfm, shiki (css-variables theme), @xterm/xterm 6 + addon-fit + addon-webgl, TypeScript 7.

**Spec:** `docs/superpowers/specs/2026-10-11-idx-spec.md` (§5 entities and RPC names, §9 surfaces, §10 design constraints). Design inputs: `docs/design/design-language.md`, `docs/design/reference-tokens.dtcg.json`, `docs/design/reference-mapping.md`, `docs/design/reference-gallery-captions.md`.

**Depends on:** the protocol plan's package scaffold, so that `packages/protocol` exists with `src/config.ts`, a browser-safe `@idx/protocol/client` subpath, a `@idx/protocol/config` subpath, and the §5 entity types exported from `@idx/protocol`. The renderer touches the protocol in exactly two files (`src/host/client.ts` and `src/host/rpc.ts`). If the protocol's shapes differ, only those files change.

## Global Constraints

- Node 22, pnpm, TypeScript 7, ESM everywhere. Vite 8, Vitest 5. React 19.3, Tailwind 4.3, lucide-react 1.55 (stroke 2).
- Gate before every commit: `pnpm typecheck && pnpm test && pnpm build`. Conventional commits. Small commits.
- **No hardcoded colours or sizes in components.** All colour, radius, font size, control height, shadow and motion values come from `@idx/tokens`. Tailwind's default palette is removed (`--color-*: initial`). Padding and gap use the 4px spacing scale, which is itself a token (`--spacing`). A guard test (Task 6) fails the build on hex, `rgb()`, `oklch()`, arbitrary `[NNpx]` or palette classes in any `.tsx`.
- All behaviour constants live in `packages/protocol/src/config.ts` under the `RENDERER` export (Task 3). Never hardcode model IDs: models come from the host (`session.models`, fed by `supportedModels()`), and commands come from `session.commands` (fed by `supportedCommands()`).
- IDX identity: no T3 names, wordmark, theme names, artwork or microcopy. Never use T3 or Anthropic names or logos in the UI. Spec-mandated labels are allowed ("Needs you / Working / Idle / Settled", "Worked for 3m 12s"). Every other string in this plan is IDX's own.
- Accent is indigo at hue 277, using the reference primary's lightness and chroma: light `oklch(0.488 0.217 277)` ≈ `#4a42d6`, dark `oklch(0.571 0.21 277)` ≈ `#5f60ef`. Both are in the sRGB gamut and computed in Task 1. The accent appears only on act-now controls (send, primary CTA, focus ring, switches).
- Light, dark and system themes are complete from day one. `prefers-color-scheme` is the default, and the user can override it. Theme swaps kill transitions. Everything respects `prefers-reduced-motion`.
- Chrome text is 14px and 12px, controls are 32px, radius is 8px, separators are 1px hairlines, shadows appear only on floating layers, and motion runs 150–200ms. Skeletons use a stepped pulse with no shimmer.
- No generated artefacts in the repo: `dist/` is gitignored and `tokens.css` is built. Vitest `__snapshots__` are test fixtures and are committed.
- zustand selectors must return stable references. Never build arrays or objects inside a `useIdx` selector. Use `EMPTY_*` constants or `useMemo`, otherwise React 19 loops.

## Assumed external interfaces (documented contract)

**Preload `window.idx`** (implemented by the desktop plan). The renderer assumes exactly this shape (`apps/renderer/src/host/preload.ts`):
`windowId: string; hostPort: number; hostToken: string | null; appVersion: string; moveProject(projectId, target: {kind:'new-window',screenX,screenY} | {kind:'window',windowId,index}): Promise<void>; openExternal(url): Promise<void>; revealInFinder(absPath): Promise<void>; openInEditor(absPath, 'cursor'): Promise<void>; pickFolder(): Promise<string|null>; pasteLastScreenshot(): Promise<string|null>; saveClipboardImage(data: ArrayBuffer, mime): Promise<string>; pathForFile(file: File): string` (`webUtils.getPathForFile`, or `''` if the file is not on disk); `browser.{show(projectId,bounds), setBounds(projectId,bounds), hide(projectId), navigate(projectId,url), back, forward, reload, newTab(projectId,url?), selectTab(projectId,tabId), closeTab(projectId,tabId), onState(projectId, cb:(BrowserState)=>void): ()=>void}`; `update.{check(): Promise<void>, install(): void, onStatus(cb): ()=>void}`.
The desktop must also: register the `idx-file://local/<abs path>` protocol (read-only, limited to project roots) for image, video and pdf previews; enable the PDF viewer in the renderer's webPreferences; and not bind ⌘W, ⌘T, ⌘K or ⌘, as menu accelerators.

**Protocol client:** `import { createClient } from '@idx/protocol/client'` returns `{ call(method: string, params: unknown): Promise<unknown>; on(event: string, cb:(p:unknown)=>void): ()=>void; onStatus(cb:(s:'connecting'|'open'|'closed')=>void): ()=>void; close(): void }`. It takes `{ url }`.

**Entity shapes** (spec §5): timestamps are epoch milliseconds (`number`). `Part` is discriminated by `type`: `{type:'text',text}`, `{type:'image',path}`, `{type:'tool_use',id,name,input}`, `{type:'tool_result',id,output,isError}`, `{type:'thinking',text}`, `{type:'worked',durationMs,toolCount}`, `{type:'files_changed',files:{path,add,del}[]}`. `files.tree` returns paths relative to the project root.

**Protocol gaps this plan needs** (raise these with the protocol plan; the names are fixed here):
1. `session.messages {sessionId} → Message[]` (load history)
2. `session.commands {projectId, sessionId?} → {name,description,argumentHint?}[]` (from `supportedCommands()`)
3. `session.models {profileId} → {value,displayName,description?}[]` (from `supportedModels()`)
4. `session.diff {sessionId, messageId} → {path,patch,add,del}[]` (diff for one turn)
5. Event `window.changed {window}`
6. `session.event` variant `{type:'session', session}`
7. Optional `Attention.summary?: string`
8. `terminal.open` param `resumeSessionId?`
9. `PanelLayout` must accept `{sidebarOpen:boolean; rightPanel:{open:boolean; tab:'files'|'browser'|'diff'|'terminal'}}`
10. `session.event` payload is `{sessionId} & ({type:'message',message} | {type:'permission',permission} | {type:'status',status})`. A message re-sent with the same `id` is a streaming update and replaces the earlier one.

---

## File Structure

```
packages/tokens/
  package.json, tsconfig.json
  src/color.ts        oklch → sRGB/hex (verifies the accent)
  src/tokens.ts       THE token source (colours per theme, type, radius, size, motion, effects, terminal)
  src/css.ts          toCss(): string
  src/build.ts        writes dist/tokens.css
  src/index.ts        public exports
  test/tokens.test.ts, test/css.test.ts
packages/protocol/src/config.ts   (modify: add RENDERER block)
apps/renderer/
  package.json, tsconfig.json, vite.config.ts, index.html
  src/main.tsx, src/styles.css
  src/app/       App.tsx, ChatView.tsx, ErrorBoundary.tsx, useGlobalShortcuts.ts
  src/host/      preload.ts, rpc.ts, client.ts
  src/theme/     theme.ts, prefs.ts
  src/lib/       cn.ts, format.ts, fuzzy.ts, useAsync.ts, useNow.ts, useMediaQuery.ts, dom.ts, uid.ts, fileUrl.ts
  src/ui/        Button.tsx, Input.tsx, Kbd.tsx, Badge.tsx, Skeleton.tsx, EmptyState.tsx, AsyncBoundary.tsx,
                 StatusGlyph.tsx, Portal.tsx, floating.ts, focus.ts, overlay.ts, Dialog.tsx, Toast.tsx,
                 Tooltip.tsx, DropdownMenu.tsx, Listbox.tsx, Tabs.tsx, index.ts
  src/store/     store.ts, reduce.ts, selectors.ts, hydrate.ts, actions.ts, context.tsx
  src/keys/      shortcuts.ts
  src/shell/     AppShell.tsx, TopBar.tsx, ProjectStrip.tsx, drag.ts
  src/sidebar/   Sidebar.tsx, SessionRow.tsx, SessionGroup.tsx, NeedsYouRail.tsx, status.ts
  src/chat/      Markdown.tsx, CodeBlock.tsx, timeline.ts, tools.ts, Transcript.tsx, WorkRow.tsx,
                 FilesChangedCard.tsx, PermissionCard.tsx
  src/composer/  Composer.tsx, logic.ts, attachments.ts, AttachmentStrip.tsx, trigger.ts, ComposerMenu.tsx, Pickers.tsx
  src/palette/   palette.ts, CommandPalette.tsx
  src/panel/     RightPanel.tsx, NativeViewHost.tsx, BrowserView.tsx, FilesView.tsx, FileTree.tsx,
                 FilePreview.tsx, diff.ts, DiffView.tsx, TerminalPanel.tsx
  src/settings/  SettingsNav.tsx, SettingsView.tsx
  src/test/      setup.ts, media.ts, preloadMock.ts, fakeHost.ts, fixtures.ts, render.tsx
```
Tests sit next to their sources as `*.test.ts(x)`.

---

### Task 1: Token source and accent verification

**Files:**
- Create: `packages/tokens/package.json`, `packages/tokens/tsconfig.json`, `packages/tokens/src/color.ts`, `packages/tokens/src/tokens.ts`, `packages/tokens/src/index.ts`
- Test: `packages/tokens/test/tokens.test.ts`

**Interfaces:**
- Produces: `ThemeName`, `ACCENT`, `COLOR_ROLES`, `ColorRole`, `colors: Record<ThemeName, Record<ColorRole,string>>`, `font`, `text`, `radius`, `size`, `breakpoints`, `motion`, `ease`, `effect`, `themed`, `shadow`, `layout`, `terminalTheme(t)`, `terminalFont`, `oklchToSrgb`, `toHex`, `inGamut`.

- [ ] **Step 1: Scaffold the package**

`packages/tokens/package.json`:
```json
{
  "name": "@idx/tokens",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": { "types": "./src/index.ts", "default": "./src/index.ts" },
    "./tokens.css": "./dist/tokens.css"
  },
  "scripts": {
    "build": "node --experimental-strip-types src/build.ts",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run"
  }
}
```
`packages/tokens/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "noEmit": true, "allowImportingTsExtensions": true, "types": ["node"] },
  "include": ["src", "test"]
}
```
Run: `pnpm --filter @idx/tokens add -D typescript@7.0.2 vitest@5.0.3 @types/node@22`

- [ ] **Step 2: Write the failing test**

`packages/tokens/test/tokens.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { inGamut, oklchToSrgb, toHex } from '../src/color.ts';
import { ACCENT, COLOR_ROLES, colors, radius, size, text } from '../src/tokens.ts';

describe('colour conversion', () => {
  it('reproduces the reference primary hex (validates the math)', () => {
    expect(toHex(oklchToSrgb(0.488, 0.217, 264))).toBe('#1b4ed8');
    expect(toHex(oklchToSrgb(0.571, 0.21, 264))).toBe('#346bf1');
  });
});

describe('accent', () => {
  it('is indigo at the reference lightness/chroma', () => {
    expect(ACCENT.hue).toBe(277);
    expect(colors.light.primary).toBe('oklch(0.488 0.217 277)');
    expect(colors.dark.primary).toBe('oklch(0.571 0.21 277)');
  });
  it('is inside sRGB and matches the documented hex', () => {
    const l = oklchToSrgb(ACCENT.light.l, ACCENT.light.c, ACCENT.hue);
    const d = oklchToSrgb(ACCENT.dark.l, ACCENT.dark.c, ACCENT.hue);
    expect(inGamut(l)).toBe(true);
    expect(inGamut(d)).toBe(true);
    expect(toHex(l)).toBe(ACCENT.light.hex);
    expect(toHex(d)).toBe(ACCENT.dark.hex);
  });
  it('never uses the reference brand hue', () => {
    expect(JSON.stringify(colors)).not.toMatch(/ 264\)/);
  });
});

describe('themes', () => {
  it('defines every role in both themes', () => {
    for (const role of COLOR_ROLES) {
      expect(colors.light[role], `light.${role}`).toBeTruthy();
      expect(colors.dark[role], `dark.${role}`).toBeTruthy();
    }
  });
  it('dark is #0a0a0a with white-alpha layers and a pure-black sidebar', () => {
    expect(colors.dark.background).toBe('#0a0a0a');
    expect(colors.dark.sidebar).toBe('#000000');
    expect(colors.dark.border).toBe('rgba(255,255,255,0.06)');
    expect(colors.dark.hover).toMatch(/^rgba\(255,255,255,/);
  });
  it('light is neutral zinc', () => {
    expect(colors.light.background).toBe('#fcfcfc');
    expect(colors.light.foreground).toBe('#27272a');
  });
  it('code wells are dark in both themes', () => {
    for (const t of ['light', 'dark'] as const) {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(colors[t].well.slice(i, i + 2), 16));
      expect((r! + g! + b!) / 3).toBeLessThan(40);
    }
  });
});

describe('scales', () => {
  it('has the chrome type, control height and radius from spec §10', () => {
    expect(text.sm).toEqual(['14px', '20px']);
    expect(text.xs).toEqual(['12px', '16px']);
    expect(size.control).toBe('32px');
    expect(radius.control).toBe('8px');
    expect(size.topbar).toBe('52px');
    expect(size.sidebar).toBe('256px');
    expect(radius['3xl']).toBe('22px');
    expect(radius['2xl']).toBe('18px');
  });
});
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `pnpm --filter @idx/tokens test`
Expected: FAIL with "Cannot find module '../src/color.ts'"

- [ ] **Step 4: Implement `color.ts`**

```ts
/** OKLCH → gamma-encoded sRGB in 0..1 (Ottosson reference matrices). */
export function oklchToSrgb(l: number, c: number, hDeg: number): [number, number, number] {
  const h = (hDeg * Math.PI) / 180;
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const L = l_ ** 3;
  const M = m_ ** 3;
  const S = s_ ** 3;
  const r = 4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S;
  const g = -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S;
  const bl = -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S;
  const enc = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  return [enc(r), enc(g), enc(bl)];
}

export const inGamut = (rgb: readonly number[]): boolean => rgb.every((v) => v >= 0 && v <= 1);

export function toHex(rgb: readonly number[]): string {
  return (
    '#' +
    rgb
      .map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0'))
      .join('')
  );
}
```

- [ ] **Step 5: Implement `tokens.ts`**

```ts
export type ThemeName = 'light' | 'dark';

/** IDX accent: indigo hue at the reference primary's lightness/chroma (spec §10). */
export const ACCENT = {
  hue: 277,
  light: { l: 0.488, c: 0.217, hex: '#4a42d6' },
  dark: { l: 0.571, c: 0.21, hex: '#5f60ef' },
} as const;

const oklch = (l: number, c: number, h: number) => `oklch(${l} ${c} ${h})`;
const tint = (role: string, pct: number) => `color-mix(in srgb, var(--idx-${role}) ${pct}%, transparent)`;

export const COLOR_ROLES = [
  'background', 'foreground', 'foreground-strong', 'card', 'popover',
  'primary', 'primary-foreground', 'secondary', 'muted', 'muted-foreground',
  'hover', 'message', 'border', 'input', 'ring',
  'error', 'error-foreground', 'error-surface', 'success', 'success-foreground', 'success-surface',
  'warning', 'warning-foreground', 'warning-surface', 'info', 'info-foreground', 'info-surface',
  'sidebar', 'sidebar-foreground', 'sidebar-muted-foreground', 'sidebar-border',
  'sidebar-row-hover', 'sidebar-row-active', 'sidebar-row-selected',
  'scrollbar-thumb', 'scrollbar-thumb-hover',
  'status-working', 'status-approval', 'status-input', 'status-plan', 'status-done', 'status-error',
  'well', 'well-foreground', 'well-muted', 'well-border',
  'diff-add', 'diff-add-surface', 'diff-del', 'diff-del-surface',
  'syntax-keyword', 'syntax-string', 'syntax-comment', 'syntax-function', 'syntax-constant',
  'syntax-parameter', 'syntax-punctuation',
  'backdrop',
] as const;
export type ColorRole = (typeof COLOR_ROLES)[number];

/** Syntax palette: code wells are dark in both themes, so one palette serves both. */
const syntax = {
  'syntax-keyword': '#c4b5fd',
  'syntax-string': '#86efac',
  'syntax-comment': '#71717b',
  'syntax-function': '#93c5fd',
  'syntax-constant': '#fcd34d',
  'syntax-parameter': '#fda4af',
  'syntax-punctuation': '#a1a1aa',
} as const;

export const colors: Record<ThemeName, Record<ColorRole, string>> = {
  light: {
    background: '#fcfcfc', foreground: '#27272a', 'foreground-strong': '#18181b',
    card: '#ffffff', popover: '#ffffff',
    primary: oklch(ACCENT.light.l, ACCENT.light.c, ACCENT.hue), 'primary-foreground': '#ffffff',
    secondary: '#fafafa', muted: '#fafafa', 'muted-foreground': '#71717b',
    hover: '#f4f4f5', message: '#f4f4f5', border: '#e4e4e7', input: '#d4d4d8',
    ring: oklch(ACCENT.light.l, ACCENT.light.c, ACCENT.hue),
    error: '#fb2c36', 'error-foreground': '#c10007', 'error-surface': tint('error', 8),
    success: '#00bc7d', 'success-foreground': '#007a55', 'success-surface': tint('success', 8),
    warning: '#fe9a00', 'warning-foreground': '#bb4d00', 'warning-surface': tint('warning', 8),
    info: '#2b7fff', 'info-foreground': '#1447e6', 'info-surface': tint('info', 8),
    sidebar: '#fafafa', 'sidebar-foreground': '#27272a', 'sidebar-muted-foreground': '#71717b',
    'sidebar-border': '#e4e4e7', 'sidebar-row-hover': '#fcfcfc', 'sidebar-row-active': '#ffffff',
    'sidebar-row-selected': '#ffffff',
    'scrollbar-thumb': '#d9d9d9', 'scrollbar-thumb-hover': '#bfbfbf',
    'status-working': '#0084d1', 'status-approval': '#e17100', 'status-input': '#4f39f6',
    'status-plan': '#7f22fe', 'status-done': '#009966', 'status-error': '#e7000b',
    well: '#18181b', 'well-foreground': '#e4e4e7', 'well-muted': '#a1a1aa', 'well-border': '#27272a',
    'diff-add': '#00bc7d', 'diff-add-surface': tint('diff-add', 10),
    'diff-del': '#fb2c36', 'diff-del-surface': tint('diff-del', 10),
    ...syntax,
    backdrop: 'color-mix(in srgb, var(--idx-background) 60%, transparent)',
  },
  dark: {
    background: '#0a0a0a', foreground: '#f5f5f5', 'foreground-strong': '#fafafa',
    card: '#111111', popover: '#111111',
    primary: oklch(ACCENT.dark.l, ACCENT.dark.c, ACCENT.hue), 'primary-foreground': '#ffffff',
    secondary: 'rgba(255,255,255,0.03)', muted: 'rgba(255,255,255,0.03)', 'muted-foreground': '#818181',
    hover: 'rgba(255,255,255,0.04)',
    /* measured from gallery 24 (bubble reads ≈7% over #0a0a0a) */
    message: 'rgba(255,255,255,0.07)',
    border: 'rgba(255,255,255,0.06)', input: 'rgba(255,255,255,0.08)',
    ring: oklch(ACCENT.dark.l, ACCENT.dark.c, ACCENT.hue),
    error: '#fb4149', 'error-foreground': '#ff6467', 'error-surface': tint('error', 16),
    success: '#00bc7d', 'success-foreground': '#00d492', 'success-surface': tint('success', 16),
    warning: '#fe9a00', 'warning-foreground': '#ffb900', 'warning-surface': tint('warning', 16),
    info: '#2b7fff', 'info-foreground': '#51a2ff', 'info-surface': tint('info', 16),
    sidebar: '#000000', 'sidebar-foreground': '#f1f3f7', 'sidebar-muted-foreground': '#a3a3a3',
    'sidebar-border': 'rgba(255,255,255,0.08)', 'sidebar-row-hover': 'rgba(241,243,247,0.08)',
    'sidebar-row-active': 'rgba(241,243,247,0.11)', 'sidebar-row-selected': 'rgba(241,243,247,0.07)',
    'scrollbar-thumb': 'rgba(255,255,255,0.08)', 'scrollbar-thumb-hover': 'rgba(255,255,255,0.12)',
    'status-working': 'rgba(116,212,255,0.8)', 'status-approval': 'rgba(255,210,48,0.9)',
    'status-input': 'rgba(163,179,255,0.9)', 'status-plan': 'rgba(196,180,255,0.9)',
    'status-done': 'rgba(94,233,181,0.9)', 'status-error': 'rgba(255,100,103,0.9)',
    well: '#111111', 'well-foreground': '#e4e4e7', 'well-muted': '#a1a1aa',
    'well-border': 'rgba(255,255,255,0.06)',
    'diff-add': '#00bc7d', 'diff-add-surface': tint('diff-add', 14),
    'diff-del': '#fb4149', 'diff-del-surface': tint('diff-del', 14),
    ...syntax,
    backdrop: 'color-mix(in srgb, var(--idx-background) 60%, transparent)',
  },
};

export const font = {
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  mono: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
} as const;

/** [font-size, line-height] */
export const text = {
  '3xs': ['10px', '14px'],
  '2xs': ['11px', '16px'],
  xs: ['12px', '16px'],
  'code-inline': ['12px', '16px'],
  code: ['13px', '20px'],
  sm: ['14px', '20px'],
  prompt: ['14px', '22px'],
  prose: ['14px', '22.75px'],
  base: ['16px', '24px'],
  lg: ['18px', '26px'],
  xl: ['20px', '28px'],
} as const satisfies Record<string, readonly [string, string]>;

export const radius = {
  sm: '6px', md: '8px', control: '8px', lg: '10px', xl: '14px', '2xl': '18px', '3xl': '22px', code: '12px',
} as const;

export const size = {
  spacing: '4px',
  topbar: '52px', 'traffic-inset': '80px',
  sidebar: '256px', 'sidebar-min': '208px', 'session-card': '78px', 'row-slim': '36px',
  control: '32px', 'control-sm': '28px', 'control-xs': '24px', input: '30px',
  'menu-item': '28px', 'menu-min': '200px', badge: '18px', kbd: '20px',
  icon: '16px', 'icon-sm': '14px', 'icon-status': '12px',
  chat: '736px', 'chat-wide': '1152px', 'bubble-max': '80%', gutter: '20px', 'prose-gap': '0.65rem',
  panel: '540px', 'panel-min': '380px', 'file-tree': '240px',
  palette: '560px', dialog: '480px', toast: '320px', 'tooltip-max': '280px',
  scrollbar: '6px', 'composer-min': '56px', 'composer-max': '320px', attachment: '44px',
  'empty-tile': '36px', 'palette-top': '64px',
} as const;

export const breakpoints = { wide: 1000 } as const;

/** Numeric layout values used by positioning code (px). */
export const layout = { floatOffset: 6, viewportMargin: 8 } as const;

export const motion = {
  fast: '150ms', base: '200ms', 'stream-fade': '600ms', panel: '0ms',
  'press-scale': '0.97', 'popup-scale': '0.98',
  'pulse-period': '2000ms', 'pulse-steps': '6', 'skeleton-period': '2400ms', 'skeleton-steps': '4',
} as const;

export const ease = {
  standard: 'cubic-bezier(0.4, 0, 0.2, 1)',
  drawer: 'cubic-bezier(0.32, 0.72, 0, 1)',
} as const;

export const effect = {
  'glass-opacity': '80%',
  'grain-opacity': '0.035',
  'grain-size': '256px',
  'disabled-opacity': '0.64',
  'backdrop-blur': '4px',
  grain:
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='256' height='256'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
} as const;

export const themed: Record<ThemeName, Record<'glass-blur' | 'glass-saturate', string>> = {
  light: { 'glass-blur': '12px', 'glass-saturate': '1.14' },
  dark: { 'glass-blur': '16px', 'glass-saturate': '1.08' },
};

export const shadow: Record<ThemeName, Record<'xs' | 'composer' | 'menu' | 'dialog' | 'control-highlight', string>> = {
  light: {
    xs: '0 1px 2px rgb(0 0 0 / 0.05)',
    composer: '0 12px 28px -18px rgb(0 0 0 / 0.4)',
    menu: '0 16px 40px -18px rgb(0 0 0 / 0.55)',
    dialog: '0 24px 64px -24px rgb(0 0 0 / 0.65)',
    'control-highlight': 'inset 0 1px 0 rgb(255 255 255 / 0.16)',
  },
  dark: {
    xs: 'none',
    composer: 'none',
    menu: '0 18px 44px -18px rgb(0 0 0 / 0.8)',
    dialog: 'inset 0 1px 0 rgb(255 255 255 / 0.04), 0 24px 72px -20px rgb(0 0 0 / 0.9)',
    'control-highlight': 'inset 0 1px 0 rgb(255 255 255 / 0.16)',
  },
};

const ANSI = {
  black: '#18181b', red: '#f87171', green: '#4ade80', yellow: '#facc15', blue: '#60a5fa',
  magenta: '#c084fc', cyan: '#22d3ee', white: '#e4e4e7', brightBlack: '#71717b', brightRed: '#fca5a5',
  brightGreen: '#86efac', brightYellow: '#fde047', brightBlue: '#93c5fd', brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9', brightWhite: '#fafafa',
} as const;

export const terminalFont = { family: font.mono, size: 13, lineHeight: 1.2 } as const;

export function terminalTheme(t: ThemeName) {
  return {
    background: colors[t].well,
    foreground: colors[t]['well-foreground'],
    cursor: colors[t]['well-foreground'],
    selectionBackground: 'rgba(255,255,255,0.18)',
    ...ANSI,
  };
}
```

`src/index.ts`:
```ts
export * from './tokens.ts';
export * from './color.ts';
export { toCss } from './css.ts';
```
(`css.ts` is created in Task 2. Until then, point `index.ts` only at the first two lines and add the third in Task 2.)

- [ ] **Step 6: Run the test to verify it passes**

Run: `pnpm --filter @idx/tokens test`
Expected: PASS (all of tokens.test.ts)

- [ ] **Step 7: Commit**

```bash
git add packages/tokens
git commit -m "feat(tokens): typed token source with indigo accent at reference L/C"
```

---

### Task 2: CSS generator, Tailwind theme mapping, build

**Files:**
- Create: `packages/tokens/src/css.ts`, `packages/tokens/src/build.ts`
- Modify: `packages/tokens/src/index.ts` (add the `toCss` export)
- Test: `packages/tokens/test/css.test.ts`

**Interfaces:**
- Consumes: everything from Task 1.
- Produces: `toCss(): string`, emitted to `@idx/tokens/tokens.css`. CSS variables follow the pattern `--idx-<role>`, `--idx-text-<k>`, `--idx-leading-<k>`, `--idx-radius-<k>`, `--idx-size-<k>`, `--idx-motion-<k>`, `--idx-effect-<k>`, `--idx-shadow-<k>`, `--idx-glass-blur`, `--idx-glass-saturate`. The Tailwind utilities this enables are `bg-<role>`, `text-<role>`, `border-<role>`, `text-{3xs,2xs,xs,code-inline,code,sm,prompt,prose,base,lg,xl}`, `rounded-{sm,md,control,lg,xl,2xl,3xl,code}`, `h-/w-/size-/max-w-<size key>`, `shadow-{xs,composer,menu,dialog,control-highlight}`, `ease-{standard,drawer}`, and `wide:`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { toCss } from '../src/css.ts';

describe('toCss', () => {
  const css = toCss();
  it('emits light, explicit dark and system-dark blocks', () => {
    expect(css).toContain(':root,\n[data-theme="light"] {');
    expect(css).toContain('[data-theme="dark"] {');
    expect(css).toContain('@media (prefers-color-scheme: dark) {\n  :root:not([data-theme]) {');
  });
  it('puts the dark accent in the dark block', () => {
    const dark = css.slice(css.indexOf('[data-theme="dark"] {'));
    expect(dark).toContain('--idx-primary: oklch(0.571 0.21 277);');
  });
  it('resets the Tailwind palette and maps semantic roles', () => {
    expect(css).toContain('--color-*: initial;');
    expect(css).toContain('--color-background: var(--idx-background);');
    expect(css).toContain('--spacing-control: var(--idx-size-control);');
    expect(css).toContain('--radius-control: var(--idx-radius-control);');
    expect(css).toContain('--text-sm--line-height: var(--idx-leading-sm);');
    expect(css).toContain('--breakpoint-wide: 1000px;');
  });
  it('is stable', () => {
    expect(css).toMatchSnapshot();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/tokens test`
Expected: FAIL with "Cannot find module '../src/css.ts'"

- [ ] **Step 3: Implement `css.ts` and `build.ts`**

`src/css.ts`:
```ts
import {
  breakpoints, colors, COLOR_ROLES, ease, effect, font, motion, radius, shadow, size, text, themed,
  type ThemeName,
} from './tokens.ts';

const decl = (name: string, value: string) => `  --${name}: ${value};`;

function themeVars(t: ThemeName): string[] {
  return [
    ...COLOR_ROLES.map((r) => decl(`idx-${r}`, colors[t][r])),
    ...Object.entries(shadow[t]).map(([k, v]) => decl(`idx-shadow-${k}`, v)),
    ...Object.entries(themed[t]).map(([k, v]) => decl(`idx-${k}`, v)),
    `  color-scheme: ${t};`,
  ];
}

function sharedVars(): string[] {
  return [
    decl('idx-font-sans', font.sans),
    decl('idx-font-mono', font.mono),
    ...Object.entries(text).flatMap(([k, [fs, lh]]) => [decl(`idx-text-${k}`, fs), decl(`idx-leading-${k}`, lh)]),
    ...Object.entries(radius).map(([k, v]) => decl(`idx-radius-${k}`, v)),
    ...Object.entries(size).map(([k, v]) => decl(`idx-size-${k}`, v)),
    ...Object.entries(motion).map(([k, v]) => decl(`idx-motion-${k}`, v)),
    ...Object.entries(effect).map(([k, v]) => decl(`idx-effect-${k}`, v)),
  ];
}

function themeMapping(): string[] {
  return [
    '  --color-*: initial;',
    ...COLOR_ROLES.map((r) => decl(`color-${r}`, `var(--idx-${r})`)),
    decl('font-sans', 'var(--idx-font-sans)'),
    decl('font-mono', 'var(--idx-font-mono)'),
    ...Object.keys(text).flatMap((k) => [
      decl(`text-${k}`, `var(--idx-text-${k})`),
      decl(`text-${k}--line-height`, `var(--idx-leading-${k})`),
    ]),
    ...Object.keys(radius).map((k) => decl(`radius-${k}`, `var(--idx-radius-${k})`)),
    decl('spacing', 'var(--idx-size-spacing)'),
    ...Object.keys(size)
      .filter((k) => k !== 'spacing')
      .map((k) => decl(`spacing-${k}`, `var(--idx-size-${k})`)),
    decl('container-chat', 'var(--idx-size-chat)'),
    decl('container-chat-wide', 'var(--idx-size-chat-wide)'),
    ...Object.keys(shadow.light).map((k) => decl(`shadow-${k}`, `var(--idx-shadow-${k})`)),
    ...Object.entries(ease).map(([k, v]) => decl(`ease-${k}`, v)),
    ...Object.entries(breakpoints).map(([k, v]) => decl(`breakpoint-${k}`, `${v}px`)),
  ];
}

export function toCss(): string {
  return [
    '/* Generated by @idx/tokens (src/css.ts). Do not edit. */',
    ':root,',
    '[data-theme="light"] {',
    ...themeVars('light'),
    '}',
    '[data-theme="dark"] {',
    ...themeVars('dark'),
    '}',
    '@media (prefers-color-scheme: dark) {',
    '  :root:not([data-theme]) {',
    ...themeVars('dark').map((l) => `  ${l}`),
    '  }',
    '}',
    ':root {',
    ...sharedVars(),
    '}',
    '@theme inline {',
    ...themeMapping(),
    '}',
    '',
  ].join('\n');
}
```
The selectors are not tied to `:root`, so a nested `[data-theme="dark"]` element (for example a settings preview tile) can re-theme its own subtree.

`src/build.ts`:
```ts
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toCss } from './css.ts';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../dist/tokens.css');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, toCss());
console.log(`tokens: wrote ${out}`);
```
Add `export { toCss } from './css.ts';` to `src/index.ts`.

- [ ] **Step 4: Run tests and build**

Run: `pnpm --filter @idx/tokens test && pnpm --filter @idx/tokens build && pnpm --filter @idx/tokens typecheck`
Expected: PASS. The snapshot is written. The build prints `tokens: wrote …/dist/tokens.css`.

- [ ] **Step 5: Commit**

```bash
git add packages/tokens
git commit -m "feat(tokens): generate CSS variables and Tailwind 4 theme mapping"
```

---

### Task 3: Renderer scaffold, global CSS utilities, RENDERER config

**Files:**
- Create: `apps/renderer/package.json`, `apps/renderer/tsconfig.json`, `apps/renderer/vite.config.ts`, `apps/renderer/index.html`, `apps/renderer/src/main.tsx`, `apps/renderer/src/styles.css`, `apps/renderer/src/app/App.tsx`, `apps/renderer/src/test/setup.ts`, `apps/renderer/src/test/media.ts`
- Modify: `packages/protocol/src/config.ts` (append `RENDERER`). Make sure `packages/protocol/package.json` `exports` includes `"./config"` and `"./client"`.
- Test: `apps/renderer/src/app/App.test.tsx`

**Interfaces:**
- Produces: `RENDERER` (from `@idx/protocol/config`), the renderer entry `apps/renderer/index.html`, and the global utilities `transition-quick`, `transition-base`, `glass`, `dialog-backdrop`, `composer-surface`, `surface-grain`, `app-drag`, `app-no-drag`, `stream-in`, `prose-idx`, `code-html`, `animate-skeleton`, `animate-pulse-status`, `animate-popup-in`. Also produces `mockMatchMedia(fn)`.

- [ ] **Step 1: Add RENDERER constants to the protocol config**

Append to `packages/protocol/src/config.ts`:
```ts
/** Renderer behaviour constants (subsystem D). Visual values live in @idx/tokens. */
export const RENDERER = {
  settleAfterMs: 24 * 60 * 60 * 1000,
  toastDurationMs: 5000,
  tooltipDelayMs: 500,
  clockTickMs: 1000,
  historyLimit: 200,
  filePickerLimit: 50,
  paletteLimit: 40,
  terminalInitial: { cols: 80, rows: 24 },
  terminalOnlyCommands: ['login', 'logout', 'plugin', 'hooks', 'memory', 'voice', 'vim', 'theme', 'config', 'doctor'],
  fileUrlScheme: 'idx-file',
  storage: { theme: 'idx.theme', prefs: 'idx.prefs' },
} as const;
```
Make sure `packages/protocol/package.json` has `"exports": { …, "./config": "./src/config.ts", "./client": "./src/client.ts" }`. Coordinate with the protocol plan if the paths differ.

- [ ] **Step 2: Create the package and install dependencies**

`apps/renderer/package.json`:
```json
{
  "name": "@idx/renderer",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "scripts": {
    "predev": "pnpm --filter @idx/tokens build",
    "dev": "vite",
    "build": "vite build",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "vitest run"
  },
  "dependencies": {
    "@idx/protocol": "workspace:*",
    "@idx/tokens": "workspace:*"
  }
}
```
Run (pin whatever resolves, and confirm the current majors with `pnpm view <pkg> version` first):
```bash
pnpm --filter @idx/renderer add react@^19.3 react-dom@^19.3 lucide-react@^1.55 zustand@^5 react-markdown remark-gfm shiki @xterm/xterm@^6.0 @xterm/addon-fit @xterm/addon-webgl
pnpm --filter @idx/renderer add -D typescript@7.0.2 vitest@5.0.3 vite@^8 @vitejs/plugin-react tailwindcss@^4.3 @tailwindcss/vite@^4.3 jsdom @testing-library/react @testing-library/user-event @testing-library/jest-dom @types/react@^19 @types/react-dom@^19
```

`apps/renderer/tsconfig.json`:
```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "types": ["vite/client"],
    "noEmit": true,
    "declaration": false,
    "sourceMap": false,
    "allowImportingTsExtensions": true
  },
  "include": ["src", "vite.config.ts"]
}
```

`apps/renderer/vite.config.ts`:
```ts
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';

// Dev port is provided by the desktop app; the default only applies to standalone `pnpm dev`.
const port = Number(process.env.IDX_RENDERER_PORT ?? 5174);

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  server: { port, strictPort: true },
  build: { outDir: 'dist', target: 'chrome140' },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    restoreMocks: true,
  },
});
```

`apps/renderer/index.html`:
```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: idx-file:; media-src blob: idx-file:; frame-src idx-file:; connect-src ws://127.0.0.1:*"
    />
    <title>IDX</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

- [ ] **Step 3: Write `styles.css` (the only place where tokens become utilities)**

```css
@import "tailwindcss";
@import "@idx/tokens/tokens.css";

@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));

@theme {
  --animate-skeleton: idx-skeleton var(--idx-motion-skeleton-period) steps(var(--idx-motion-skeleton-steps), jump-none) infinite;
  --animate-pulse-status: idx-pulse var(--idx-motion-pulse-period) steps(var(--idx-motion-pulse-steps), jump-none) infinite;
  --animate-popup-in: idx-popup-in var(--idx-motion-base) var(--ease-standard);
  @keyframes idx-skeleton { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
  @keyframes idx-pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
  @keyframes idx-popup-in { from { opacity: 0; transform: scale(var(--idx-motion-popup-scale)); } }
}

@layer base {
  html, body, #root { height: 100%; }
  body {
    background: var(--idx-background);
    color: var(--idx-foreground);
    font-family: var(--idx-font-sans);
    font-size: var(--idx-text-sm);
    line-height: var(--idx-leading-sm);
    -webkit-font-smoothing: antialiased;
    overflow: hidden;
  }
  :root[data-theme-swapping] *, :root[data-theme-swapping] *::before, :root[data-theme-swapping] *::after {
    transition: none !important;
  }
  ::-webkit-scrollbar { width: var(--idx-size-scrollbar); height: var(--idx-size-scrollbar); }
  ::-webkit-scrollbar-thumb { background: var(--idx-scrollbar-thumb); border-radius: var(--idx-size-scrollbar); }
  ::-webkit-scrollbar-thumb:hover { background: var(--idx-scrollbar-thumb-hover); }
  :focus-visible { outline: 2px solid color-mix(in srgb, var(--idx-ring) 50%, transparent); outline-offset: 1px; }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after {
      animation-duration: 0.01ms !important;
      animation-iteration-count: 1 !important;
      transition-duration: 0.01ms !important;
    }
  }
  :root {
    --shiki-foreground: var(--idx-well-foreground);
    --shiki-background: transparent;
    --shiki-token-keyword: var(--idx-syntax-keyword);
    --shiki-token-string: var(--idx-syntax-string);
    --shiki-token-string-expression: var(--idx-syntax-string);
    --shiki-token-comment: var(--idx-syntax-comment);
    --shiki-token-function: var(--idx-syntax-function);
    --shiki-token-constant: var(--idx-syntax-constant);
    --shiki-token-parameter: var(--idx-syntax-parameter);
    --shiki-token-punctuation: var(--idx-syntax-punctuation);
    --shiki-token-link: var(--idx-syntax-function);
  }
}

@utility transition-quick {
  transition-property: color, background-color, border-color, opacity, transform, box-shadow;
  transition-duration: var(--idx-motion-fast);
  transition-timing-function: var(--ease-standard);
}
@utility transition-base {
  transition-property: color, background-color, border-color, opacity, transform, box-shadow;
  transition-duration: var(--idx-motion-base);
  transition-timing-function: var(--ease-standard);
}
@utility glass {
  background-color: color-mix(in srgb, var(--idx-popover) var(--idx-effect-glass-opacity), transparent);
  backdrop-filter: blur(var(--idx-glass-blur)) saturate(var(--idx-glass-saturate));
}
@utility dialog-backdrop {
  background-color: var(--idx-backdrop);
  backdrop-filter: blur(var(--idx-effect-backdrop-blur));
}
@utility composer-surface {
  background-color: color-mix(in srgb, var(--idx-card) var(--idx-effect-glass-opacity), transparent);
  backdrop-filter: blur(var(--idx-glass-blur)) saturate(var(--idx-glass-saturate));
  box-shadow: var(--idx-shadow-control-highlight), var(--idx-shadow-composer);
  outline: 1px solid var(--idx-border);
}
@utility surface-grain {
  position: relative;
  isolation: isolate;
  &::before {
    content: "";
    position: absolute;
    inset: 0;
    z-index: -1;
    pointer-events: none;
    background-image: var(--idx-effect-grain);
    background-size: var(--idx-effect-grain-size);
    opacity: var(--idx-effect-grain-opacity);
  }
}
@utility app-drag { -webkit-app-region: drag; }
@utility app-no-drag { -webkit-app-region: no-drag; }
@utility stream-in {
  transition: opacity var(--idx-motion-stream-fade) var(--ease-standard);
  @starting-style { opacity: 0; }
}
@utility code-html {
  & pre { background: transparent !important; }
  &[data-line-numbers] code { counter-reset: line; }
  &[data-line-numbers] .line::before {
    counter-increment: line;
    content: counter(line);
    display: inline-block;
    width: 3ch;
    margin-right: 2ch;
    text-align: right;
    color: var(--idx-well-muted);
  }
}
@utility prose-idx {
  font-size: var(--idx-text-prose);
  line-height: var(--idx-leading-prose);
  & > * + * { margin-top: var(--idx-size-prose-gap); }
  & h1 { font-size: var(--idx-text-xl); font-weight: 600; line-height: 1.3; }
  & h2 { font-size: var(--idx-text-lg); font-weight: 600; line-height: 1.3; }
  & h3 { font-size: var(--idx-text-base); font-weight: 600; line-height: 1.3; }
  & h4, & h5, & h6 { font-size: var(--idx-text-sm); font-weight: 600; line-height: 1.3; }
  & ul { list-style: disc; padding-left: 1.25em; }
  & ol { list-style: decimal; padding-left: 1.25em; }
  & blockquote { border-left: 2px solid var(--idx-border); padding-left: 0.75em; color: var(--idx-muted-foreground); }
  & table { border-collapse: collapse; }
  & th, & td { border: 1px solid var(--idx-border); padding: 0.25em 0.5em; }
  & hr { border-color: var(--idx-border); }
}
```

- [ ] **Step 4: Write the failing smoke test and test setup**

`src/test/setup.ts`:
```ts
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= RO as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function scrollIntoView() {};
window.matchMedia ??= ((query: string) => ({
  matches: false, media: query, onchange: null,
  addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-theme');
});
```

`src/test/media.ts`:
```ts
export function mockMatchMedia(initial: (query: string) => boolean) {
  const listeners = new Set<() => void>();
  let fn = initial;
  window.matchMedia = ((query: string) => ({
    get matches() { return fn(query); },
    media: query, onchange: null,
    addEventListener: (_: string, l: () => void) => listeners.add(l),
    removeEventListener: (_: string, l: () => void) => listeners.delete(l),
    addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  return {
    set(next: (query: string) => boolean) {
      fn = next;
      listeners.forEach((l) => l());
    },
  };
}
```

`src/app/App.test.tsx`:
```tsx
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { App } from './App';

it('mounts the renderer root', () => {
  render(<App />);
  expect(screen.getByTestId('app-root')).toBeInTheDocument();
});
```

- [ ] **Step 5: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test`
Expected: FAIL with "Failed to resolve import './App'"

- [ ] **Step 6: Implement the placeholder App and main**

`src/app/App.tsx` (replaced in Task 29):
```tsx
export function App() {
  return <div data-testid="app-root" className="h-full bg-background" />;
}
```
`src/main.tsx`:
```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
```

- [ ] **Step 7: Run tests, typecheck and build**

Run: `pnpm --filter @idx/renderer test && pnpm --filter @idx/renderer typecheck && pnpm --filter @idx/tokens build && pnpm --filter @idx/renderer build`
Expected: PASS. `apps/renderer/dist/index.html` exists, and the built CSS contains `--idx-primary`.

- [ ] **Step 8: Commit**

```bash
git add apps/renderer packages/protocol/src/config.ts packages/protocol/package.json pnpm-lock.yaml
git commit -m "feat(renderer): scaffold Vite 8 + React 19 + Tailwind 4 on IDX tokens"
```

---

### Task 4: Host bridge (preload types, RPC map, client adapter, fakes, fixtures)

**Files:**
- Create: `src/host/preload.ts`, `src/host/rpc.ts`, `src/host/client.ts`, `src/test/preloadMock.ts`, `src/test/fakeHost.ts`, `src/test/fixtures.ts`
- Modify: `src/test/setup.ts` (install the preload mock)
- Test: `src/host/client.test.ts`, `src/test/fakeHost.test.ts`

(All renderer paths are relative to `apps/renderer/`.)

**Interfaces:**
- Produces:
  - `IdxPreload`, `preload(): IdxPreload`, `Bounds`, `MoveTarget`, `BrowserState`, `BrowserTab`, `UpdateStatus`
  - `RpcMap`, `EventMap`, `SessionEvent`, `HostClient`, `ConnectionStatus`, `FileNode`, `FileContent`, `SlashCommand`, `ModelInfo`, `FileDiff`, `PermissionDecision`, `PermissionMode`, `AttachmentRef`, `RendererLayout`, `PanelTab`, `AttentionItem`
  - `createHostClient({port, token}): HostClient`
  - `createFakeHost(handlers?): FakeHost` (with `calls`, `emit`, `setStatus`) and `createPreloadMock(): IdxPreload`
  - Fixtures: `T0`, `makeProject`, `makeSession`, `makeMessage`, `makeAttention`, `makePermission`, `makeProfile`, `textPart`

- [ ] **Step 1: Write the preload contract**

`src/host/preload.ts`:
```ts
export interface Bounds { x: number; y: number; width: number; height: number }
export type MoveTarget =
  | { kind: 'new-window'; screenX: number; screenY: number }
  | { kind: 'window'; windowId: string; index: number };
export interface BrowserTab { id: string; url: string; title: string; active: boolean }
export interface BrowserState { tabs: BrowserTab[]; canGoBack: boolean; canGoForward: boolean; loading: boolean }
export type UpdateStatus =
  | { state: 'idle' | 'checking' | 'none' }
  | { state: 'available' | 'downloading'; version: string }
  | { state: 'ready'; version: string }
  | { state: 'error'; message: string };

export interface IdxPreload {
  windowId: string;
  hostPort: number;
  hostToken: string | null;
  appVersion: string;
  moveProject(projectId: string, target: MoveTarget): Promise<void>;
  openExternal(url: string): Promise<void>;
  revealInFinder(absPath: string): Promise<void>;
  openInEditor(absPath: string, editor: 'cursor'): Promise<void>;
  pickFolder(): Promise<string | null>;
  pasteLastScreenshot(): Promise<string | null>;
  saveClipboardImage(data: ArrayBuffer, mime: string): Promise<string>;
  pathForFile(file: File): string;
  browser: {
    show(projectId: string, bounds: Bounds): void;
    setBounds(projectId: string, bounds: Bounds): void;
    hide(projectId: string): void;
    navigate(projectId: string, url: string): void;
    back(projectId: string): void;
    forward(projectId: string): void;
    reload(projectId: string): void;
    newTab(projectId: string, url?: string): void;
    selectTab(projectId: string, tabId: string): void;
    closeTab(projectId: string, tabId: string): void;
    onState(projectId: string, cb: (s: BrowserState) => void): () => void;
  };
  update: {
    check(): Promise<void>;
    install(): void;
    onStatus(cb: (s: UpdateStatus) => void): () => void;
  };
}

declare global {
  interface Window { idx: IdxPreload }
}

export const preload = (): IdxPreload => window.idx;
```

- [ ] **Step 2: Write the RPC and event map**

`src/host/rpc.ts`:
```ts
import type {
  Attention, Message, Permission, Profile, Project, Session, Window as IdxWindow,
} from '@idx/protocol';

export type PermissionMode = 'ask' | 'plan' | 'auto';
export type PermissionDecision = 'allow' | 'always' | 'deny';
export type PanelTab = 'files' | 'browser' | 'diff' | 'terminal';
export type ConnectionStatus = 'connecting' | 'open' | 'closed';
export interface FileNode { name: string; path: string; kind: 'file' | 'dir'; children?: FileNode[] }
export type FileContent = { kind: 'text'; text: string } | { kind: 'binary'; mime: string; size: number };
export interface SlashCommand { name: string; description: string; argumentHint?: string }
export interface ModelInfo { value: string; displayName: string; description?: string }
export interface FileDiff { path: string; patch: string; add: number; del: number }
export interface AttachmentRef { path: string; kind: 'image' | 'file' }
export interface RendererLayout { sidebarOpen: boolean; rightPanel: { open: boolean; tab: PanelTab } }
/** GAP 7: host may add a one-line summary. */
export type AttentionItem = Attention & { summary?: string };
type Empty = Record<string, never>;

export interface RpcMap {
  'project.list': { params: Empty; result: Project[] };
  'project.create': { params: { path: string }; result: Project };
  'project.createSandbox': { params: Empty; result: Project };
  'project.open': { params: { projectId: string; windowId: string }; result: Project };
  'session.list': { params: { projectId: string }; result: Session[] };
  'session.messages': { params: { sessionId: string }; result: Message[] };
  'session.create': {
    params: { projectId: string; profileId: string; kind: 'claude'; permissionMode: PermissionMode; model?: string };
    result: Session;
  };
  'session.send': { params: { sessionId: string; text: string; attachments: AttachmentRef[] }; result: void };
  'session.interrupt': { params: { sessionId: string }; result: void };
  'session.answerPermission': {
    params: { sessionId: string; permissionId: string; decision: PermissionDecision };
    result: void;
  };
  'session.setModel': { params: { sessionId: string; model: string }; result: void };
  'session.setMode': { params: { sessionId: string; mode: PermissionMode }; result: void };
  'session.commands': { params: { projectId: string; sessionId?: string }; result: SlashCommand[] };
  'session.models': { params: { profileId: string }; result: ModelInfo[] };
  'session.diff': { params: { sessionId: string; messageId: string }; result: FileDiff[] };
  'terminal.open': {
    params: { projectId: string; cols: number; rows: number; resumeSessionId?: string };
    result: { terminalId: string };
  };
  'terminal.write': { params: { terminalId: string; data: string }; result: void };
  'terminal.resize': { params: { terminalId: string; cols: number; rows: number }; result: void };
  'terminal.close': { params: { terminalId: string }; result: void };
  'files.tree': { params: { projectId: string }; result: FileNode[] };
  'files.read': { params: { projectId: string; path: string }; result: FileContent };
  'files.watch': { params: { projectId: string }; result: void };
  'attention.list': { params: Empty; result: AttentionItem[] };
  'window.list': { params: Empty; result: IdxWindow[] };
  'window.saveLayout': { params: { windowId: string; layout: RendererLayout }; result: void };
  'profile.list': { params: Empty; result: Profile[] };
  'host.version': { params: Empty; result: { version: string } };
}

export type SessionEvent =
  | { sessionId: string; type: 'message'; message: Message }
  | { sessionId: string; type: 'permission'; permission: Permission }
  | { sessionId: string; type: 'status'; status: Session['status'] }
  | { sessionId: string; type: 'session'; session: Session };

export interface EventMap {
  'session.event': SessionEvent;
  'terminal.data': { terminalId: string; data: string };
  'attention.changed': { items: AttentionItem[] };
  'project.changed': { project: Project };
  'files.changed': { projectId: string; paths: string[] };
  'window.changed': { window: IdxWindow };
}

export interface HostClient {
  call<M extends keyof RpcMap>(method: M, params: RpcMap[M]['params']): Promise<RpcMap[M]['result']>;
  on<E extends keyof EventMap>(event: E, handler: (payload: EventMap[E]) => void): () => void;
  onStatus(handler: (s: ConnectionStatus) => void): () => void;
  close(): void;
}
```

- [ ] **Step 3: Write the failing tests**

`src/host/client.test.ts`:
```ts
import { expect, it, vi } from 'vitest';

const raw = { call: vi.fn(async () => []), on: vi.fn(() => () => {}), onStatus: vi.fn(() => () => {}), close: vi.fn() };
const createClient = vi.fn(() => raw);
vi.mock('@idx/protocol/client', () => ({ createClient }));

it('connects to the loopback host with the token and forwards calls', async () => {
  const { createHostClient } = await import('./client');
  const c = createHostClient({ port: 4100, token: 'abc' });
  expect(createClient).toHaveBeenCalledWith({ url: 'ws://127.0.0.1:4100/?token=abc' });
  await c.call('project.list', {});
  expect(raw.call).toHaveBeenCalledWith('project.list', {});
});
```
`src/test/fakeHost.test.ts`:
```ts
import { expect, it, vi } from 'vitest';
import { createFakeHost } from './fakeHost';
import { makeProject } from './fixtures';

it('records calls, returns defaults and emits events', async () => {
  const p = makeProject({ id: 'p1' });
  const host = createFakeHost({ 'project.list': () => [p] });
  expect(await host.call('project.list', {})).toEqual([p]);
  expect(await host.call('attention.list', {})).toEqual([]);
  const cb = vi.fn();
  host.on('attention.changed', cb);
  host.emit('attention.changed', { items: [] });
  expect(cb).toHaveBeenCalledWith({ items: [] });
  expect(host.calls.map((c) => c.method)).toEqual(['project.list', 'attention.list']);
});
```

- [ ] **Step 4: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/host src/test`
Expected: FAIL with "Failed to resolve import './client'" and "'./fakeHost'"

- [ ] **Step 5: Implement the client, fakes and fixtures**

`src/host/client.ts`:
```ts
import { createClient } from '@idx/protocol/client';
import type { HostClient } from './rpc';

/** The only file that knows the protocol client's shape. */
export function createHostClient(opts: { port: number; token: string | null }): HostClient {
  const q = opts.token ? `?token=${encodeURIComponent(opts.token)}` : '';
  const raw = createClient({ url: `ws://127.0.0.1:${opts.port}/${q}` });
  return {
    call: (method, params) => raw.call(method, params) as never,
    on: (event, handler) => raw.on(event, handler as (p: unknown) => void),
    onStatus: (handler) => raw.onStatus(handler),
    close: () => raw.close(),
  };
}
```

`src/test/fakeHost.ts`:
```ts
import type { ConnectionStatus, EventMap, HostClient, RpcMap } from '../host/rpc';

type Handlers = {
  [M in keyof RpcMap]?: (params: RpcMap[M]['params']) => RpcMap[M]['result'] | Promise<RpcMap[M]['result']>;
};
export interface FakeHost extends HostClient {
  calls: { method: keyof RpcMap; params: unknown }[];
  emit<E extends keyof EventMap>(event: E, payload: EventMap[E]): void;
  setStatus(s: ConnectionStatus): void;
  handlers: Handlers;
}

const DEFAULTS: Partial<Record<keyof RpcMap, unknown>> = {
  'project.list': [], 'session.list': [], 'session.messages': [], 'session.commands': [],
  'session.models': [], 'session.diff': [], 'files.tree': [], 'attention.list': [],
  'window.list': [], 'profile.list': [], 'host.version': { version: '0.0.0-test' },
  'terminal.open': { terminalId: 't1' },
};

export function createFakeHost(handlers: Handlers = {}): FakeHost {
  const listeners = new Map<string, Set<(p: unknown) => void>>();
  const statusListeners = new Set<(s: ConnectionStatus) => void>();
  const host: FakeHost = {
    calls: [],
    handlers,
    async call(method, params) {
      host.calls.push({ method, params });
      const h = host.handlers[method] as ((p: unknown) => unknown) | undefined;
      return (h ? await h(params) : structuredClone(DEFAULTS[method])) as never;
    },
    on(event, handler) {
      const set = listeners.get(event) ?? new Set();
      set.add(handler as (p: unknown) => void);
      listeners.set(event, set);
      return () => set.delete(handler as (p: unknown) => void);
    },
    onStatus(handler) {
      statusListeners.add(handler);
      return () => statusListeners.delete(handler);
    },
    close() {},
    emit(event, payload) {
      listeners.get(event)?.forEach((l) => l(payload));
    },
    setStatus(s) {
      statusListeners.forEach((l) => l(s));
    },
  };
  return host;
}
```

`src/test/preloadMock.ts`:
```ts
import { vi } from 'vitest';
import type { IdxPreload } from '../host/preload';

export function createPreloadMock(): IdxPreload {
  return {
    windowId: 'w1', hostPort: 4100, hostToken: null, appVersion: '0.1.0-test',
    moveProject: vi.fn(async () => {}),
    openExternal: vi.fn(async () => {}),
    revealInFinder: vi.fn(async () => {}),
    openInEditor: vi.fn(async () => {}),
    pickFolder: vi.fn(async () => null),
    pasteLastScreenshot: vi.fn(async () => null),
    saveClipboardImage: vi.fn(async () => '/tmp/idx/paste-1.png'),
    pathForFile: vi.fn(() => ''),
    browser: {
      show: vi.fn(), setBounds: vi.fn(), hide: vi.fn(), navigate: vi.fn(), back: vi.fn(),
      forward: vi.fn(), reload: vi.fn(), newTab: vi.fn(), selectTab: vi.fn(), closeTab: vi.fn(),
      onState: vi.fn(() => () => {}),
    },
    update: { check: vi.fn(async () => {}), install: vi.fn(), onStatus: vi.fn(() => () => {}) },
  };
}
```
Add to `src/test/setup.ts`: `import { createPreloadMock } from './preloadMock';`, then inside `beforeEach` add `window.idx = createPreloadMock();`.

`src/test/fixtures.ts`:
```ts
import type { Attention, Message, Part, Permission, Profile, Project, Session } from '@idx/protocol';

let n = 0;
const nextId = (p: string) => `${p}${++n}`;
export const T0 = 1_760_000_000_000;

export const makeProject = (o: Partial<Project> = {}): Project => ({
  id: nextId('p'), name: 'scratch', path: '/tmp/scratch', kind: 'sandbox',
  createdAt: T0, lastOpenedAt: T0, pinned: false, archived: false, ...o,
});
export const makeSession = (o: Partial<Session> = {}): Session => ({
  id: nextId('s'), projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Add farewell()',
  status: 'idle', createdAt: T0, updatedAt: T0, lastEventAt: T0, pinned: false, archived: false, ...o,
});
export const makeMessage = (o: Partial<Message> & Pick<Message, 'role' | 'parts'>): Message => ({
  id: nextId('m'), sessionId: 's1', ts: T0, ...o,
});
export const makeAttention = (o: Partial<Attention> = {}): Attention => ({
  sessionId: 's1', projectId: 'p1', kind: 'permission', since: T0, ...o,
});
export const makePermission = (o: Partial<Permission> = {}): Permission => ({
  id: nextId('perm'), sessionId: 's1', tool: 'Bash', input: { command: 'pnpm test' }, ...o,
});
export const makeProfile = (o: Partial<Profile> = {}): Profile => ({
  id: 'personal', label: 'Personal', provider: 'claude', env: {}, ...o,
});
export const textPart = (text: string): Part => ({ type: 'text', text });
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `pnpm --filter @idx/renderer test src/host src/test && pnpm --filter @idx/renderer typecheck`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add apps/renderer/src/host apps/renderer/src/test
git commit -m "feat(renderer): host bridge contract, protocol client adapter, fakes"
```

---

### Task 5: Theme controller and renderer preferences

**Files:**
- Create: `src/theme/theme.ts`, `src/theme/prefs.ts`
- Modify: `src/main.tsx` (call `initTheme()` before render), `src/test/setup.ts` (reset prefs in `afterEach`)
- Test: `src/theme/theme.test.ts`, `src/theme/prefs.test.ts`

**Interfaces:**
- Consumes: `RENDERER.storage`, `ThemeName` (tokens), `PermissionMode` (rpc).
- Produces: `ThemePreference`, `resolveTheme(pref, systemDark)`, `applyTheme(theme, root?)`, `useTheme` (`{preference, resolved, setPreference}`), `initTheme(): () => void`, `ChatWidth`, `Prefs`, `DEFAULT_PREFS`, `usePrefs` (`Prefs & {update(p)}`).

- [ ] **Step 1: Write the failing tests**

`src/theme/theme.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { initTheme, resolveTheme, useTheme } from './theme';

describe('theme', () => {
  it('resolves preference against the system', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
  });
  it('follows the system by default and reacts to changes', () => {
    const mq = mockMatchMedia(() => true);
    const off = initTheme();
    expect(document.documentElement.dataset.theme).toBe('dark');
    mq.set(() => false);
    expect(document.documentElement.dataset.theme).toBe('light');
    off();
  });
  it('user override wins and persists', () => {
    mockMatchMedia(() => true);
    const off = initTheme();
    useTheme.getState().setPreference('light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('idx.theme')).toBe('light');
    off();
  });
});
```
`src/theme/prefs.test.ts`:
```ts
import { expect, it } from 'vitest';
import { DEFAULT_PREFS, usePrefs } from './prefs';

it('updates and persists prefs', () => {
  expect(usePrefs.getState().chatWidth).toBe(DEFAULT_PREFS.chatWidth);
  usePrefs.getState().update({ chatWidth: 'wide' });
  expect(usePrefs.getState().chatWidth).toBe('wide');
  expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').chatWidth).toBe('wide');
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/theme`
Expected: FAIL with "Failed to resolve import './theme'"

- [ ] **Step 3: Implement**

`src/theme/theme.ts`:
```ts
import { RENDERER } from '@idx/protocol/config';
import type { ThemeName } from '@idx/tokens';
import { create } from 'zustand';

export type ThemePreference = 'system' | 'light' | 'dark';
const QUERY = '(prefers-color-scheme: dark)';

export const resolveTheme = (pref: ThemePreference, systemDark: boolean): ThemeName =>
  pref === 'system' ? (systemDark ? 'dark' : 'light') : pref;

function readPreference(): ThemePreference {
  const v = localStorage.getItem(RENDERER.storage.theme);
  return v === 'light' || v === 'dark' ? v : 'system';
}

export function applyTheme(theme: ThemeName, root: HTMLElement = document.documentElement): void {
  root.setAttribute('data-theme-swapping', '');
  root.dataset.theme = theme;
  const later = window.requestAnimationFrame ?? ((cb: () => void) => window.setTimeout(cb, 0));
  later(() => root.removeAttribute('data-theme-swapping'));
}

interface ThemeState {
  preference: ThemePreference;
  resolved: ThemeName;
  setPreference(p: ThemePreference): void;
}

export const useTheme = create<ThemeState>((set) => ({
  preference: 'system',
  resolved: 'dark',
  setPreference(preference) {
    localStorage.setItem(RENDERER.storage.theme, preference);
    const resolved = resolveTheme(preference, window.matchMedia(QUERY).matches);
    applyTheme(resolved);
    set({ preference, resolved });
  },
}));

export function initTheme(): () => void {
  const mq = window.matchMedia(QUERY);
  const sync = () => {
    const resolved = resolveTheme(useTheme.getState().preference, mq.matches);
    applyTheme(resolved);
    useTheme.setState({ resolved });
  };
  useTheme.setState({ preference: readPreference() });
  sync();
  mq.addEventListener('change', sync);
  return () => mq.removeEventListener('change', sync);
}
```

`src/theme/prefs.ts`:
```ts
import { RENDERER } from '@idx/protocol/config';
import { create } from 'zustand';
import type { PermissionMode } from '../host/rpc';

export type ChatWidth = 'normal' | 'wide' | 'full';
export interface Prefs { defaultMode: PermissionMode; defaultProfileId: string | null; chatWidth: ChatWidth }
export const DEFAULT_PREFS: Prefs = { defaultMode: 'ask', defaultProfileId: null, chatWidth: 'normal' };

function load(): Prefs {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(RENDERER.storage.prefs) ?? '{}') as Partial<Prefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export const usePrefs = create<Prefs & { update(p: Partial<Prefs>): void }>((set, get) => ({
  ...load(),
  update(p) {
    const { defaultMode, defaultProfileId, chatWidth } = { ...get(), ...p };
    const next: Prefs = { defaultMode, defaultProfileId, chatWidth };
    localStorage.setItem(RENDERER.storage.prefs, JSON.stringify(next));
    set(next);
  },
}));
```
In `src/test/setup.ts`, add `import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';` and inside `afterEach` add `usePrefs.setState(DEFAULT_PREFS);`.
In `src/main.tsx`, add `import { initTheme } from './theme/theme';` and call `initTheme();` before `createRoot`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @idx/renderer test src/theme`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/theme apps/renderer/src/main.tsx apps/renderer/src/test/setup.ts
git commit -m "feat(renderer): light/dark/system theme with override and prefs store"
```

---

### Task 6: Token guard test and shared utilities

**Files:**
- Create: `src/lib/cn.ts`, `src/lib/format.ts`, `src/lib/fuzzy.ts`, `src/lib/useAsync.ts`, `src/lib/useNow.ts`, `src/lib/useMediaQuery.ts`, `src/lib/dom.ts`, `src/lib/uid.ts`, `src/lib/fileUrl.ts`
- Test: `src/lib/tokenGuard.test.ts`, `src/lib/format.test.ts`, `src/lib/fuzzy.test.ts`

**Interfaces:**
- Produces:
  - `cn(...c)`, `formatAge(ms)`, `formatDuration(ms)`, `formatShortcut(keys)`, `fuzzyScore(query, text): number | null`
  - `useAsync(fn, deps): AsyncState<T>` (`{status:'loading'|'ready'|'error', data, error, retry}`), `errorMessage(e)`
  - `useNow(intervalMs)`, `useMediaQuery(query)`, `isEditableTarget(t)`, `uid(prefix)`, `fileUrl(absPath)`, `joinPath(root, rel)`, `basename(path)`

- [ ] **Step 1: Write the failing tests**

`src/lib/tokenGuard.test.ts`:
```ts
import { describe, expect, it } from 'vitest';

const files = import.meta.glob(['../**/*.tsx', '!../**/*.test.tsx', '!../test/**'], {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>;

const RULES: [string, RegExp][] = [
  ['hex colour', /#[0-9a-fA-F]{3,8}\b(?![\w-])/],
  ['colour function', /\b(?:rgba?|hsla?|oklch|oklab)\(/],
  ['arbitrary px/rem value', /\[[0-9.]+(?:px|rem|em)\]/],
  ['default palette class', /\b(?:bg|text|border|ring|fill|stroke|from|to|via)-(?:zinc|neutral|gray|slate|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)\b/],
  ['inline style size/colour', /style=\{\{[^}]*(?:px|#[0-9a-f]{3})/i],
];

describe('token guard', () => {
  it('scans renderer components', () => expect(Object.keys(files).length).toBeGreaterThan(0));
  for (const [path, src] of Object.entries(files)) {
    it(`${path} uses tokens only`, () => {
      for (const [name, re] of RULES) expect(re.test(src), `${name} in ${path}`).toBe(false);
    });
  }
});
```
Until Task 7 adds the first `.tsx` component, the only component is `src/app/App.tsx`, so the guard starts green with a single file.

`src/lib/format.test.ts`:
```ts
import { expect, it } from 'vitest';
import { formatAge, formatDuration, formatShortcut } from './format';

it('formats durations like the transcript fold', () => {
  expect(formatDuration(11_000)).toBe('11s');
  expect(formatDuration(192_000)).toBe('3m 12s');
  expect(formatDuration(3_840_000)).toBe('1h 4m');
});
it('formats ages compactly', () => {
  expect(formatAge(20_000)).toBe('now');
  expect(formatAge(5 * 60_000)).toBe('5m');
  expect(formatAge(2 * 3_600_000)).toBe('2h');
  expect(formatAge(3 * 86_400_000)).toBe('3d');
});
it('renders mac shortcut glyphs', () => {
  expect(formatShortcut('mod+shift+u')).toBe('⌘⇧U');
  expect(formatShortcut('mod+,')).toBe('⌘,');
  expect(formatShortcut('mod+1…9')).toBe('⌘1…9');
  expect(formatShortcut('1')).toBe('1');
});
```
`src/lib/fuzzy.test.ts`:
```ts
import { expect, it } from 'vitest';
import { fuzzyScore } from './fuzzy';

it('matches subsequences and ranks prefix/word starts higher', () => {
  expect(fuzzyScore('xyz', 'idx')).toBeNull();
  expect(fuzzyScore('', 'anything')).toBe(0);
  const prefix = fuzzyScore('han', 'idx')!;
  const middle = fuzzyScore('gar', 'idx')!;
  expect(prefix).toBeGreaterThan(middle);
  expect(fuzzyScore('gj', 'greet.js')).not.toBeNull();
  expect(fuzzyScore('GREET', 'greet.js')).not.toBeNull();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/lib`
Expected: FAIL with "Failed to resolve import './format'"

- [ ] **Step 3: Implement the utilities**

`src/lib/cn.ts`:
```ts
export const cn = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ');
```
`src/lib/format.ts`:
```ts
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function formatAge(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

const GLYPH: Record<string, string> = { mod: '⌘', shift: '⇧', alt: '⌥', ctrl: '⌃', enter: '↵', up: '↑', down: '↓', esc: 'Esc' };
export function formatShortcut(keys: string): string {
  return keys
    .split('+')
    .map((k) => GLYPH[k] ?? (k.length === 1 ? k.toUpperCase() : k))
    .join('');
}
```
`src/lib/fuzzy.ts`:
```ts
/** Subsequence fuzzy score; null when not a match. Higher is better. */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 0;
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of q) {
    const i = t.indexOf(ch, ti);
    if (i === -1) return null;
    score += 1;
    if (i === 0) score += 10;
    else if (/[\s/._-]/.test(t[i - 1] ?? '')) score += 8;
    if (i === prev + 1) score += 5;
    score -= (i - ti) * 0.1;
    prev = i;
    ti = i + 1;
  }
  return score;
}
```
`src/lib/useAsync.ts`:
```ts
import { type DependencyList, useCallback, useEffect, useState } from 'react';

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export interface AsyncState<T> {
  status: 'loading' | 'ready' | 'error';
  data: T | null;
  error: string | null;
  retry: () => void;
}

export function useAsync<T>(fn: () => Promise<T>, deps: DependencyList): AsyncState<T> {
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState<Omit<AsyncState<T>, 'retry'>>({ status: 'loading', data: null, error: null });
  useEffect(() => {
    let live = true;
    setState((s) => ({ status: 'loading', data: s.data, error: null }));
    fn().then(
      (data) => live && setState({ status: 'ready', data, error: null }),
      (e: unknown) => live && setState({ status: 'error', data: null, error: errorMessage(e) }),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);
  const retry = useCallback(() => setNonce((n) => n + 1), []);
  return { ...state, retry };
}
```
`src/lib/useNow.ts`:
```ts
import { useEffect, useState } from 'react';
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
```
`src/lib/useMediaQuery.ts`:
```ts
import { useCallback, useSyncExternalStore } from 'react';
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (cb: () => void) => {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches);
}
```
`src/lib/dom.ts`:
```ts
export function isEditableTarget(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
}
```
`src/lib/uid.ts`:
```ts
let n = 0;
export const uid = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${(++n).toString(36)}`;
```
`src/lib/fileUrl.ts`:
```ts
import { RENDERER } from '@idx/protocol/config';
export const fileUrl = (absPath: string): string => `${RENDERER.fileUrlScheme}://local${encodeURI(absPath)}`;
export const joinPath = (root: string, rel: string): string => `${root.replace(/\/$/, '')}/${rel.replace(/^\//, '')}`;
export const basename = (p: string): string => p.split('/').filter(Boolean).at(-1) ?? p;
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @idx/renderer test src/lib`
Expected: PASS (the guard reports one file, App.tsx)

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/lib
git commit -m "feat(renderer): token guard test and shared utilities"
```

---

### Task 7: Basic primitives (Button, IconButton, Input, Kbd, Badge, Skeleton, EmptyState, AsyncBoundary, StatusGlyph)

**Files:**
- Create: `src/ui/Button.tsx`, `src/ui/Input.tsx`, `src/ui/Kbd.tsx`, `src/ui/Badge.tsx`, `src/ui/Skeleton.tsx`, `src/ui/EmptyState.tsx`, `src/ui/AsyncBoundary.tsx`, `src/ui/StatusGlyph.tsx`, `src/ui/index.ts`
- Test: `src/ui/basic.test.tsx`

**Interfaces:**
- Produces:
  - `Button({variant?: 'primary'|'outline'|'ghost'|'ghost-muted'|'secondary'|'destructive', size?: 'md'|'sm'|'xs', ...button})`
  - `IconButton({label, variant?, size?, shape?: 'square'|'round', ...button})` (an icon child is required)
  - `Input(props)`
  - `Kbd({keys})`
  - `Badge({tone?, children})`, with tone one of `'neutral'|'primary'|'success'|'warning'|'error'|'info'`
  - `Skeleton({className?})` and `SkeletonList({rows?, rowClassName?, label?})`
  - `EmptyState({icon, title, description?, action?, tone?: 'neutral'|'error', compact?})`
  - `AsyncBoundary({status, error?, isEmpty, skeleton, empty, onRetry?, errorTitle?, children})`
  - `StatusGlyph({kind, label})`, with `GlyphKind = 'working'|'approval'|'input'|'plan'|'done'|'error'|'idle'`

- [ ] **Step 1: Write the failing test**

```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Folder, Plus } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { AsyncBoundary, Badge, Button, EmptyState, IconButton, Input, Kbd, Skeleton, StatusGlyph } from './index';

describe('primitives', () => {
  it('Button is a button with variant classes and disabled state', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Start</Button>);
    const b = screen.getByRole('button', { name: 'Start' });
    expect(b.className).toContain('bg-primary');
    expect(b.className).toContain('h-control');
    await userEvent.click(b);
    expect(onClick).toHaveBeenCalledOnce();
  });
  it('IconButton requires an accessible label', () => {
    render(<IconButton label="New session"><Plus /></IconButton>);
    expect(screen.getByRole('button', { name: 'New session' })).toBeInTheDocument();
  });
  it('Input is a textbox', () => {
    render(<Input aria-label="Address" />);
    expect(screen.getByRole('textbox', { name: 'Address' }).className).toContain('h-input');
  });
  it('Kbd formats shortcuts', () => {
    render(<Kbd keys="mod+k" />);
    expect(screen.getByText('⌘K').tagName).toBe('KBD');
  });
  it('Badge tones use surface tokens', () => {
    render(<Badge tone="warning">Waiting</Badge>);
    expect(screen.getByText('Waiting').className).toContain('bg-warning-surface');
  });
  it('Skeleton is decorative and uses the stepped pulse', () => {
    const { container } = render(<Skeleton className="h-4" />);
    const el = container.firstElementChild!;
    expect(el).toHaveAttribute('aria-hidden', 'true');
    expect(el.className).toContain('animate-skeleton');
  });
  it('EmptyState announces as status, error tone as alert', () => {
    const { rerender } = render(<EmptyState icon={Folder} title="Nothing here" />);
    expect(screen.getByRole('status')).toHaveTextContent('Nothing here');
    rerender(<EmptyState icon={Folder} title="Failed" tone="error" />);
    expect(screen.getByRole('alert')).toHaveTextContent('Failed');
  });
  it('StatusGlyph is labelled', () => {
    render(<StatusGlyph kind="working" label="Working" />);
    expect(screen.getByRole('img', { name: 'Working' }).className).toContain('animate-pulse-status');
  });
  it('AsyncBoundary covers loading, error, empty, populated', async () => {
    const retry = vi.fn();
    const props = { skeleton: <div>skel</div>, empty: <div>empty</div>, onRetry: retry };
    const { rerender } = render(<AsyncBoundary status="loading" isEmpty {...props}>rows</AsyncBoundary>);
    expect(screen.getByText('skel')).toBeInTheDocument();
    rerender(<AsyncBoundary status="error" error="boom" isEmpty {...props}>rows</AsyncBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent('boom');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
    rerender(<AsyncBoundary status="ready" isEmpty {...props}>rows</AsyncBoundary>);
    expect(screen.getByText('empty')).toBeInTheDocument();
    rerender(<AsyncBoundary status="ready" isEmpty={false} {...props}>rows</AsyncBoundary>);
    expect(screen.getByText('rows')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/ui/basic`
Expected: FAIL with "Failed to resolve import './index'"

- [ ] **Step 3: Implement**

`src/ui/Button.tsx`:
```tsx
import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

export type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'ghost-muted' | 'secondary' | 'destructive';
export type ButtonSize = 'md' | 'sm' | 'xs';

const base =
  'inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap font-medium transition-quick ' +
  'active:scale-(--idx-motion-press-scale) disabled:pointer-events-none disabled:opacity-(--idx-effect-disabled-opacity) ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background ' +
  '[&_svg]:size-icon [&_svg]:shrink-0';
const variants: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-primary-foreground shadow-control-highlight hover:bg-primary/90',
  outline: 'border border-input bg-popover text-foreground hover:bg-hover [&_svg]:text-muted-foreground',
  ghost: 'text-foreground hover:bg-hover [&_svg]:text-muted-foreground',
  'ghost-muted': 'text-muted-foreground hover:bg-hover hover:text-foreground',
  secondary: 'bg-secondary text-foreground hover:bg-hover',
  destructive: 'bg-error text-primary-foreground hover:bg-error/90',
};
const sizes: Record<ButtonSize, string> = {
  md: 'h-control rounded-control px-3 text-sm',
  sm: 'h-control-sm rounded-control px-2.5 text-sm',
  xs: 'h-control-xs rounded-md px-2 text-xs [&_svg]:size-icon-sm',
};
const iconSizes: Record<ButtonSize, string> = { md: 'size-control', sm: 'size-control-sm', xs: 'size-control-xs' };

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}
export function Button({ variant = 'primary', size = 'md', className, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={cn(base, variants[variant], sizes[size], className)} {...rest} />;
}

export interface IconButtonProps extends Omit<ButtonProps, 'aria-label'> {
  label: string;
  shape?: 'square' | 'round';
}
export function IconButton({ label, variant = 'ghost', size = 'md', shape = 'square', className, ...rest }: IconButtonProps) {
  return (
    <Button
      aria-label={label}
      variant={variant}
      size={size}
      className={cn('px-0', iconSizes[size], shape === 'round' ? 'rounded-full' : 'rounded-control', className)}
      {...rest}
    />
  );
}
```
`src/ui/Input.tsx`:
```tsx
import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

export function Input({ className, ...rest }: ComponentProps<'input'>) {
  return (
    <input
      className={cn(
        'h-input w-full rounded-lg border border-input bg-background px-2.5 text-sm text-foreground shadow-xs transition-quick',
        'placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/24',
        'disabled:opacity-(--idx-effect-disabled-opacity)',
        className,
      )}
      {...rest}
    />
  );
}
```
`src/ui/Kbd.tsx`:
```tsx
import { formatShortcut } from '../lib/format';
export function Kbd({ keys }: { keys: string }) {
  return (
    <kbd className="inline-flex h-kbd min-w-kbd items-center justify-center rounded-sm bg-muted px-1 font-sans text-xs text-muted-foreground">
      {formatShortcut(keys)}
    </kbd>
  );
}
```
`src/ui/Badge.tsx`:
```tsx
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

export type BadgeTone = 'neutral' | 'primary' | 'success' | 'warning' | 'error' | 'info';
const tones: Record<BadgeTone, string> = {
  neutral: 'bg-hover text-muted-foreground',
  primary: 'bg-primary/12 text-primary',
  success: 'bg-success-surface text-success-foreground',
  warning: 'bg-warning-surface text-warning-foreground',
  error: 'bg-error-surface text-error-foreground',
  info: 'bg-info-surface text-info-foreground',
};
export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={cn('inline-flex h-badge items-center rounded-sm px-1.5 text-2xs font-medium', tones[tone])}>{children}</span>;
}
```
`src/ui/Skeleton.tsx`:
```tsx
import { cn } from '../lib/cn';
export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-skeleton rounded-sm bg-muted-foreground/12', className)} />;
}
export function SkeletonList({ rows = 3, rowClassName = 'h-session-card', label = 'Loading' }: { rows?: number; rowClassName?: string; label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-1">
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className={cn('w-full rounded-md', rowClassName)} />)}
    </div>
  );
}
```
`src/ui/EmptyState.tsx`:
```tsx
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

export interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description?: string | null | undefined;
  action?: ReactNode;
  tone?: 'neutral' | 'error';
  compact?: boolean;
}
const tile = 'flex size-empty-tile items-center justify-center rounded-lg border border-border bg-card shadow-xs';

export function EmptyState({ icon: Icon, title, description, action, tone = 'neutral', compact = false }: EmptyStateProps) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={cn('flex flex-col items-center justify-center text-center', compact ? 'gap-2 py-6' : 'gap-3 py-12')}>
      {compact ? (
        <Icon aria-hidden className={cn('size-icon', tone === 'error' ? 'text-error-foreground' : 'text-muted-foreground')} />
      ) : (
        <div aria-hidden className="flex items-center">
          <div className={cn(tile, '-mr-2 -rotate-10 scale-84 opacity-60')} />
          <div className={cn(tile, 'z-10')}>
            <Icon className={cn('size-icon', tone === 'error' ? 'text-error-foreground' : 'text-muted-foreground')} />
          </div>
          <div className={cn(tile, '-ml-2 rotate-10 scale-84 opacity-60')} />
        </div>
      )}
      <p className={cn(compact ? 'text-sm font-medium' : 'text-xl font-semibold', tone === 'error' ? 'text-error-foreground' : 'text-foreground')}>{title}</p>
      {description ? <p className="max-w-dialog text-sm text-muted-foreground">{description}</p> : null}
      {action}
    </div>
  );
}
```
`src/ui/AsyncBoundary.tsx`:
```tsx
import { CircleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from './Button';
import { EmptyState } from './EmptyState';

export interface AsyncBoundaryProps {
  status: 'idle' | 'loading' | 'ready' | 'error';
  error?: string | null | undefined;
  isEmpty: boolean;
  skeleton: ReactNode;
  empty: ReactNode;
  onRetry?: (() => void) | undefined;
  errorTitle?: string;
  compact?: boolean;
  children: ReactNode;
}
export function AsyncBoundary({ status, error, isEmpty, skeleton, empty, onRetry, errorTitle = "Couldn't load this", compact = true, children }: AsyncBoundaryProps) {
  if (status === 'error') {
    return (
      <EmptyState
        compact={compact}
        tone="error"
        icon={CircleAlert}
        title={errorTitle}
        description={error}
        action={onRetry ? <Button size="xs" variant="outline" onClick={onRetry}>Try again</Button> : null}
      />
    );
  }
  if ((status === 'loading' || status === 'idle') && isEmpty) return <>{skeleton}</>;
  if (isEmpty) return <>{empty}</>;
  return <>{children}</>;
}
```
`src/ui/StatusGlyph.tsx`:
```tsx
import { cn } from '../lib/cn';
export type GlyphKind = 'working' | 'approval' | 'input' | 'plan' | 'done' | 'error' | 'idle';
const cls: Record<GlyphKind, string> = {
  working: 'bg-status-working animate-pulse-status',
  approval: 'bg-status-approval',
  input: 'bg-status-input',
  plan: 'bg-status-plan',
  done: 'bg-status-done',
  error: 'bg-status-error',
  idle: 'bg-muted-foreground/40',
};
export function StatusGlyph({ kind, label }: { kind: GlyphKind; label: string }) {
  return <span role="img" aria-label={label} className={cn('inline-block size-2 shrink-0 rounded-full', cls[kind])} />;
}
```
`src/ui/index.ts`:
```ts
export * from './Button';
export * from './Input';
export * from './Kbd';
export * from './Badge';
export * from './Skeleton';
export * from './EmptyState';
export * from './AsyncBoundary';
export * from './StatusGlyph';
```

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/ui src/lib/tokenGuard`
Expected: PASS (the guard now scans the ui files too)

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/ui
git commit -m "feat(ui): button, input, kbd, badge, skeleton, empty/async states, status glyph"
```

---

### Task 8: Overlay infrastructure, Dialog, Toast

**Files:**
- Create: `src/ui/Portal.tsx`, `src/ui/floating.ts`, `src/ui/focus.ts`, `src/ui/overlay.ts`, `src/ui/Dialog.tsx`, `src/ui/Toast.tsx`
- Modify: `src/ui/index.ts` (export the new modules)
- Test: `src/ui/floating.test.ts`, `src/ui/Dialog.test.tsx`, `src/ui/Toast.test.tsx`

**Interfaces:**
- Produces:
  - `Portal({children})`
  - `placeFloating(anchor: Rect, floating: {width,height}, opts: {side:'top'|'bottom'; align:'start'|'end'|'center'; viewport:{width,height}}): {left:number; top:number; side:'top'|'bottom'}`
  - `useFloating(anchorRef, floatingRef, open, opts)` returning `{left, top} | null`
  - `useFocusTrap(ref, active, initialFocusRef?)`
  - `useOverlayStore` (`{count, push(), pop()}`) and `useOverlayRegistration(active)`
  - `Dialog({open, onOpenChange, title, hideTitle?, description?, placement?: 'center'|'top', className?, initialFocusRef?, children})`
  - `useToasts`, `toast(input): string`, `ToastViewport()`, `ToastInput {title, description?, tone?: 'neutral'|'success'|'warning'|'error', action?: {label, onClick}}`

- [ ] **Step 1: Write the failing tests**

`src/ui/floating.test.ts`:
```ts
import { expect, it } from 'vitest';
import { placeFloating } from './floating';

const vp = { width: 1000, height: 800 };
it('places below the anchor, aligned to start', () => {
  const r = placeFloating({ left: 100, top: 100, width: 80, height: 32 }, { width: 200, height: 100 }, { side: 'bottom', align: 'start', viewport: vp });
  expect(r).toEqual({ left: 100, top: 138, side: 'bottom' });
});
it('flips to top when there is no room below', () => {
  const r = placeFloating({ left: 100, top: 750, width: 80, height: 32 }, { width: 200, height: 100 }, { side: 'bottom', align: 'start', viewport: vp });
  expect(r.side).toBe('top');
  expect(r.top).toBe(750 - 6 - 100);
});
it('clamps inside the viewport margin', () => {
  const r = placeFloating({ left: 950, top: 100, width: 40, height: 32 }, { width: 200, height: 100 }, { side: 'bottom', align: 'start', viewport: vp });
  expect(r.left).toBe(1000 - 8 - 200);
});
```
`src/ui/Dialog.test.tsx`:
```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { Button } from './Button';
import { Dialog } from './Dialog';
import { useOverlayStore } from './overlay';

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open</Button>
      <Dialog open={open} onOpenChange={setOpen} title="Rename session">
        <Button>First</Button>
        <Button>Second</Button>
      </Dialog>
    </>
  );
}

it('is a labelled modal that traps focus, closes on Escape and restores focus', async () => {
  const user = userEvent.setup();
  render(<Harness />);
  const opener = screen.getByRole('button', { name: 'Open' });
  await user.click(opener);
  const dialog = screen.getByRole('dialog', { name: 'Rename session' });
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(useOverlayStore.getState().count).toBe(1);
  expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
  await user.tab();
  await user.tab();
  expect(screen.getByRole('button', { name: 'First' })).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(opener).toHaveFocus();
  expect(useOverlayStore.getState().count).toBe(0);
});
```
`src/ui/Toast.test.tsx`:
```tsx
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { toast, ToastViewport, useToasts } from './Toast';

it('shows, runs action and auto-dismisses', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const onClick = vi.fn();
  render(<ToastViewport />);
  act(() => { toast({ title: 'Update ready', tone: 'success', action: { label: 'Restart', onClick } }); });
  expect(screen.getByRole('status')).toHaveTextContent('Update ready');
  await userEvent.click(screen.getByRole('button', { name: 'Restart' }));
  expect(onClick).toHaveBeenCalled();
  act(() => { toast({ title: 'Second' }); vi.advanceTimersByTime(6000); });
  expect(useToasts.getState().items).toHaveLength(0);
  vi.useRealTimers();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/ui/floating src/ui/Dialog src/ui/Toast`
Expected: FAIL with "Failed to resolve import './floating'"

- [ ] **Step 3: Implement**

`src/ui/Portal.tsx`:
```tsx
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
export const Portal = ({ children }: { children: ReactNode }) => createPortal(children, document.body);
```
`src/ui/floating.ts`:
```ts
import { layout } from '@idx/tokens';
import { type RefObject, useLayoutEffect, useState } from 'react';

export interface Rect { left: number; top: number; width: number; height: number }
export interface FloatOpts { side: 'top' | 'bottom'; align: 'start' | 'end' | 'center' }

export function placeFloating(
  a: Rect,
  f: { width: number; height: number },
  o: FloatOpts & { viewport: { width: number; height: number } },
): { left: number; top: number; side: 'top' | 'bottom' } {
  const gap = layout.floatOffset;
  const m = layout.viewportMargin;
  const below = a.top + a.height + gap;
  const above = a.top - gap - f.height;
  let side = o.side;
  if (side === 'bottom' && below + f.height > o.viewport.height - m && above >= m) side = 'top';
  if (side === 'top' && above < m && below + f.height <= o.viewport.height - m) side = 'bottom';
  const top = side === 'bottom' ? below : above;
  const raw = o.align === 'start' ? a.left : o.align === 'end' ? a.left + a.width - f.width : a.left + (a.width - f.width) / 2;
  const left = Math.min(Math.max(raw, m), o.viewport.width - m - f.width);
  return { left, top, side };
}

export function useFloating(
  anchor: RefObject<HTMLElement | null>,
  floating: RefObject<HTMLElement | null>,
  open: boolean,
  opts: FloatOpts,
): { left: number; top: number } | null {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const a = anchor.current?.getBoundingClientRect();
      const f = floating.current?.getBoundingClientRect();
      if (!a || !f) return;
      const p = placeFloating(a, f, { ...opts, viewport: { width: window.innerWidth, height: window.innerHeight } });
      setPos({ left: p.left, top: p.top });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [anchor, floating, open, opts.side, opts.align]);
  return pos;
}
```
`src/ui/focus.ts`:
```ts
import { type RefObject, useEffect } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),[tabindex]:not([tabindex="-1"])';

export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean, initial?: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!active) return;
    const root = ref.current;
    if (!root) return;
    const previous = document.activeElement as HTMLElement | null;
    const items = () => Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
    (initial?.current ?? items()[0] ?? root).focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = items();
      if (list.length === 0) return;
      const first = list[0]!;
      const last = list[list.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    root.addEventListener('keydown', onKey);
    return () => {
      root.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [ref, active, initial]);
}
```
`src/ui/overlay.ts`:
```ts
import { useEffect } from 'react';
import { create } from 'zustand';

/** Counts open DOM overlays so native WebContentsViews can hide beneath them. */
export const useOverlayStore = create<{ count: number; push(): void; pop(): void }>((set) => ({
  count: 0,
  push: () => set((s) => ({ count: s.count + 1 })),
  pop: () => set((s) => ({ count: Math.max(0, s.count - 1) })),
}));

export function useOverlayRegistration(active: boolean) {
  useEffect(() => {
    if (!active) return;
    useOverlayStore.getState().push();
    return () => useOverlayStore.getState().pop();
  }, [active]);
}
```
`src/ui/Dialog.tsx`:
```tsx
import { type ReactNode, type RefObject, useEffect, useId, useRef } from 'react';
import { cn } from '../lib/cn';
import { useFocusTrap } from './focus';
import { useOverlayRegistration } from './overlay';
import { Portal } from './Portal';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  hideTitle?: boolean;
  description?: string;
  placement?: 'center' | 'top';
  className?: string;
  initialFocusRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

export function Dialog({ open, onOpenChange, title, hideTitle = false, description, placement = 'center', className, initialFocusRef, children }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descId = useId();
  useOverlayRegistration(open);
  useFocusTrap(ref, open, initialFocusRef);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onOpenChange(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onOpenChange]);
  if (!open) return null;
  return (
    <Portal>
      <div
        className={cn('dialog-backdrop fixed inset-0 z-50 flex justify-center px-4', placement === 'top' ? 'items-start pt-palette-top' : 'items-center')}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onOpenChange(false);
        }}
      >
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={description ? descId : undefined}
          tabIndex={-1}
          className={cn('glass w-full max-w-dialog animate-popup-in rounded-2xl border border-border text-foreground shadow-dialog outline-none', className)}
        >
          <h2 id={titleId} className={hideTitle ? 'sr-only' : 'px-4 pt-4 text-base font-semibold'}>{title}</h2>
          {description ? <p id={descId} className="px-4 pt-1 text-sm text-muted-foreground">{description}</p> : null}
          {children}
        </div>
      </div>
    </Portal>
  );
}
```
`src/ui/Toast.tsx`:
```tsx
import { RENDERER } from '@idx/protocol/config';
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { create } from 'zustand';
import { cn } from '../lib/cn';
import { uid } from '../lib/uid';
import { Button, IconButton } from './Button';

export interface ToastInput {
  title: string;
  description?: string;
  tone?: 'neutral' | 'success' | 'warning' | 'error';
  action?: { label: string; onClick: () => void };
}
interface ToastItem extends ToastInput { id: string }

export const useToasts = create<{ items: ToastItem[]; push(t: ToastInput): string; dismiss(id: string): void }>((set, get) => ({
  items: [],
  push(t) {
    const id = uid('toast');
    set({ items: [...get().items, { ...t, id }] });
    window.setTimeout(() => get().dismiss(id), RENDERER.toastDurationMs);
    return id;
  },
  dismiss(id) {
    set({ items: get().items.filter((i) => i.id !== id) });
  },
}));
export const toast = (t: ToastInput): string => useToasts.getState().push(t);

const ICON = { neutral: Info, success: CircleCheck, warning: TriangleAlert, error: CircleAlert } as const;
const TINT = { neutral: 'text-muted-foreground', success: 'text-success-foreground', warning: 'text-warning-foreground', error: 'text-error-foreground' } as const;

export function ToastViewport() {
  const items = useToasts((s) => s.items);
  const dismiss = useToasts((s) => s.dismiss);
  return (
    <div aria-live="polite" className="pointer-events-none fixed right-1 top-topbar z-50 flex w-toast flex-col gap-2">
      {items.map((t) => {
        const tone = t.tone ?? 'neutral';
        const Icon = ICON[tone];
        return (
          <div key={t.id} role="status" className="glass pointer-events-auto flex animate-popup-in gap-2.5 rounded-xl border border-border p-3 shadow-menu">
            <Icon aria-hidden className={cn('mt-0.5 size-icon shrink-0', TINT[tone])} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{t.title}</p>
              {t.description ? <p className="text-xs text-muted-foreground">{t.description}</p> : null}
              {t.action ? (
                <Button size="xs" variant="outline" className="mt-2" onClick={() => { t.action?.onClick(); dismiss(t.id); }}>
                  {t.action.label}
                </Button>
              ) : null}
            </div>
            <IconButton label="Dismiss" size="xs" variant="ghost-muted" onClick={() => dismiss(t.id)}><X /></IconButton>
          </div>
        );
      })}
    </div>
  );
}
```
Add `export * from './Portal'; export * from './floating'; export * from './focus'; export * from './overlay'; export * from './Dialog'; export * from './Toast';` to `src/ui/index.ts`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @idx/renderer test src/ui src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/ui
git commit -m "feat(ui): floating placement, focus trap, overlay registry, dialog, toasts"
```

---

### Task 9: Tooltip, DropdownMenu, Listbox, Tabs

**Files:**
- Create: `src/ui/Tooltip.tsx`, `src/ui/DropdownMenu.tsx`, `src/ui/Listbox.tsx`, `src/ui/Tabs.tsx`
- Modify: `src/ui/index.ts`
- Test: `src/ui/Tooltip.test.tsx`, `src/ui/DropdownMenu.test.tsx`, `src/ui/Listbox.test.tsx`, `src/ui/Tabs.test.tsx`

**Interfaces:**
- Produces:
  - `Tooltip({label, keys?, side?, children: ReactElement})`
  - `MenuEntry` (`{kind:'item', id, label, description?, icon?, keys?, disabled?, destructive?, checked?, onSelect} | {kind:'separator', id} | {kind:'label', id, label}`)
  - `DropdownMenu({label, entries, trigger?: (p: MenuTriggerProps) => ReactNode, anchorRef?, open?, onOpenChange?, side?, align?})`
  - `ListboxOption {id, label, description?, icon?, keys?, group?}`
  - `Listbox({id, label, options, activeId, onActiveChange, onSelect, emptyText})` and `moveActive(options, activeId, delta): string | null`
  - `Tabs<V>({label, items: {value: V, label, icon?}[], value, onValueChange, variant?: 'segmented'|'underline', idBase?})`

- [ ] **Step 1: Write the failing tests**

`src/ui/Tooltip.test.tsx`:
```tsx
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Button } from './Button';
import { Tooltip } from './Tooltip';

it('shows on focus immediately, on hover after a delay, and describes the trigger', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(<Tooltip label="Settings" keys="mod+,"><Button>gear</Button></Tooltip>);
  const btn = screen.getByRole('button', { name: 'gear' });
  await user.hover(btn);
  expect(screen.queryByRole('tooltip')).toBeNull();
  act(() => { vi.advanceTimersByTime(600); });
  expect(screen.getByRole('tooltip')).toHaveTextContent('Settings⌘,');
  await user.unhover(btn);
  expect(screen.queryByRole('tooltip')).toBeNull();
  act(() => btn.focus());
  expect(btn).toHaveAttribute('aria-describedby', screen.getByRole('tooltip').id);
  vi.useRealTimers();
});
```
`src/ui/DropdownMenu.test.tsx`:
```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Button } from './Button';
import { DropdownMenu, type MenuEntry } from './DropdownMenu';

it('opens a keyboard-navigable menu and selects an item', async () => {
  const user = userEvent.setup();
  const pin = vi.fn();
  const archive = vi.fn();
  const entries: MenuEntry[] = [
    { kind: 'label', id: 'l', label: 'Session' },
    { kind: 'item', id: 'pin', label: 'Pin', onSelect: pin },
    { kind: 'separator', id: 's' },
    { kind: 'item', id: 'archive', label: 'Archive', destructive: true, onSelect: archive },
  ];
  render(<DropdownMenu label="Session actions" entries={entries} trigger={(p) => <Button {...p}>More</Button>} />);
  const trigger = screen.getByRole('button', { name: 'More' });
  expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
  await user.click(trigger);
  expect(screen.getByRole('menu', { name: 'Session actions' })).toBeInTheDocument();
  await user.keyboard('{ArrowDown}{Enter}');
  expect(archive).toHaveBeenCalled();
  expect(screen.queryByRole('menu')).toBeNull();
  await user.click(trigger);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(trigger).toHaveFocus();
});
```
`src/ui/Listbox.test.tsx`:
```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { Listbox, moveActive } from './Listbox';

const options = [{ id: 'a', label: 'greet.js', group: 'Files' }, { id: 'b', label: 'README.md', group: 'Files' }];
it('moveActive wraps', () => {
  expect(moveActive(options, 'b', 1)).toBe('a');
  expect(moveActive(options, null, 1)).toBe('a');
  expect(moveActive([], null, 1)).toBeNull();
});
it('renders options with selection state and empty text', async () => {
  const onSelect = vi.fn();
  const { rerender } = render(<Listbox id="lb" label="Files" options={options} activeId="b" onActiveChange={() => {}} onSelect={onSelect} emptyText="No files" />);
  expect(screen.getByRole('option', { name: 'README.md' })).toHaveAttribute('aria-selected', 'true');
  await userEvent.click(screen.getByRole('option', { name: 'greet.js' }));
  expect(onSelect).toHaveBeenCalledWith('a');
  rerender(<Listbox id="lb" label="Files" options={[]} activeId={null} onActiveChange={() => {}} onSelect={onSelect} emptyText="No files" />);
  expect(screen.getByText('No files')).toBeInTheDocument();
});
```
`src/ui/Tabs.test.tsx`:
```tsx
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { Tabs } from './Tabs';

function H() {
  const [v, setV] = useState<'unified' | 'split'>('unified');
  return <Tabs label="Diff mode" value={v} onValueChange={setV} items={[{ value: 'unified', label: 'Unified' }, { value: 'split', label: 'Split' }]} />;
}
it('is a tablist with arrow-key selection', async () => {
  const user = userEvent.setup();
  render(<H />);
  expect(screen.getByRole('tablist', { name: 'Diff mode' })).toBeInTheDocument();
  const unified = screen.getByRole('tab', { name: 'Unified' });
  expect(unified).toHaveAttribute('aria-selected', 'true');
  unified.focus();
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('tab', { name: 'Split' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tab', { name: 'Split' })).toHaveFocus();
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/ui/Tooltip src/ui/DropdownMenu src/ui/Listbox src/ui/Tabs`
Expected: FAIL with "Failed to resolve import './Tooltip'"

- [ ] **Step 3: Implement**

`src/ui/Tooltip.tsx`:
```tsx
import { RENDERER } from '@idx/protocol/config';
import { cloneElement, type ReactElement, useEffect, useId, useRef, useState } from 'react';
import { useFloating } from './floating';
import { Kbd } from './Kbd';
import { Portal } from './Portal';

export function Tooltip({ label, keys, side = 'top', children }: { label: string; keys?: string; side?: 'top' | 'bottom'; children: ReactElement<Record<string, unknown>> }) {
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const anchor = useRef<HTMLSpanElement>(null);
  const floating = useRef<HTMLDivElement>(null);
  const id = useId();
  const pos = useFloating(anchor, floating, open, { side, align: 'center' });
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  const show = (delayed: boolean) => {
    window.clearTimeout(timer.current);
    if (delayed) timer.current = window.setTimeout(() => setOpen(true), RENDERER.tooltipDelayMs);
    else setOpen(true);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    setOpen(false);
  };
  return (
    <span ref={anchor} className="inline-flex" onPointerEnter={() => show(true)} onPointerLeave={hide} onFocus={() => show(false)} onBlur={hide}>
      {cloneElement(children, { 'aria-describedby': open ? id : undefined })}
      {open ? (
        <Portal>
          <div
            ref={floating}
            id={id}
            role="tooltip"
            style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
            className="pointer-events-none fixed z-50 flex max-w-tooltip animate-popup-in items-center gap-1.5 rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-menu"
          >
            {label}
            {keys ? <Kbd keys={keys} /> : null}
          </div>
        </Portal>
      ) : null}
    </span>
  );
}
```
`src/ui/DropdownMenu.tsx`:
```tsx
import type { LucideIcon } from 'lucide-react';
import { Check } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useFloating } from './floating';
import { Kbd } from './Kbd';
import { useOverlayRegistration } from './overlay';
import { Portal } from './Portal';

export type MenuEntry =
  | { kind: 'item'; id: string; label: string; description?: string; icon?: LucideIcon; keys?: string; disabled?: boolean; destructive?: boolean; checked?: boolean; onSelect: () => void }
  | { kind: 'separator'; id: string }
  | { kind: 'label'; id: string; label: string };

export interface MenuTriggerProps {
  ref: (el: HTMLElement | null) => void;
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  onClick: () => void;
}
export interface DropdownMenuProps {
  label: string;
  entries: MenuEntry[];
  trigger?: (p: MenuTriggerProps) => ReactNode;
  anchorRef?: RefObject<HTMLElement | null>;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  side?: 'top' | 'bottom';
  align?: 'start' | 'end';
}

export function DropdownMenu({ label, entries, trigger, anchorRef, open: openProp, onOpenChange, side = 'bottom', align = 'start' }: DropdownMenuProps) {
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = useCallback((o: boolean) => {
    setOpenState(o);
    onOpenChange?.(o);
  }, [onOpenChange]);
  const triggerEl = useRef<HTMLElement | null>(null);
  const anchor = anchorRef ?? triggerEl;
  const menu = useRef<HTMLDivElement>(null);
  const pos = useFloating(anchor, menu, open, { side, align });
  const items = entries.filter((e): e is Extract<MenuEntry, { kind: 'item' }> => e.kind === 'item' && !e.disabled);
  const [active, setActive] = useState(0);
  useOverlayRegistration(open);

  useEffect(() => {
    if (!open) return;
    setActive(0);
    menu.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !anchor.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, anchor, setOpen]);

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) anchor.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % Math.max(items.length, 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i - 1 + items.length) % Math.max(items.length, 1)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(items.length - 1); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); const it = items[active]; if (it) { close(true); it.onSelect(); } }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'Tab') close(false);
  };

  return (
    <>
      {trigger?.({
        ref: (el) => { triggerEl.current = el; },
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        onClick: () => setOpen(!open),
      })}
      {open ? (
        <Portal>
          <div
            ref={menu}
            role="menu"
            aria-label={label}
            tabIndex={-1}
            onKeyDown={onKeyDown}
            style={{ left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
            className="glass fixed z-50 min-w-menu-min animate-popup-in rounded-lg border border-border p-1 text-sm shadow-menu outline-none"
          >
            {entries.map((e) => {
              if (e.kind === 'separator') return <div key={e.id} role="separator" className="my-1 h-px bg-border" />;
              if (e.kind === 'label') return <div key={e.id} className="px-2 py-1 text-xs font-medium text-muted-foreground/70">{e.label}</div>;
              const idx = items.indexOf(e);
              const Icon = e.icon;
              return (
                <div
                  key={e.id}
                  role={e.checked === undefined ? 'menuitem' : 'menuitemcheckbox'}
                  aria-checked={e.checked}
                  aria-disabled={e.disabled || undefined}
                  data-active={idx === active || undefined}
                  onMouseEnter={() => idx >= 0 && setActive(idx)}
                  onClick={() => { if (!e.disabled) { close(true); e.onSelect(); } }}
                  className={cn(
                    'flex min-h-menu-item cursor-default items-center gap-2 rounded-sm px-2 py-1 transition-quick',
                    'data-[active]:bg-hover [&_svg]:size-icon [&_svg]:text-muted-foreground',
                    e.destructive && 'text-error-foreground',
                    e.disabled && 'opacity-(--idx-effect-disabled-opacity)',
                  )}
                >
                  {Icon ? <Icon aria-hidden /> : null}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{e.label}</span>
                    {e.description ? <span className="truncate text-xs text-muted-foreground">{e.description}</span> : null}
                  </span>
                  {e.checked ? <Check aria-hidden /> : null}
                  {e.keys ? <Kbd keys={e.keys} /> : null}
                </div>
              );
            })}
          </div>
        </Portal>
      ) : null}
    </>
  );
}
```
`src/ui/Listbox.tsx`:
```tsx
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Kbd } from './Kbd';

export interface ListboxOption { id: string; label: string; description?: string; icon?: ReactNode; keys?: string; group?: string }

export function moveActive(options: readonly ListboxOption[], activeId: string | null, delta: number): string | null {
  if (options.length === 0) return null;
  const i = options.findIndex((o) => o.id === activeId);
  const next = i === -1 ? (delta > 0 ? 0 : options.length - 1) : (i + delta + options.length) % options.length;
  return options[next]?.id ?? null;
}
export const optionDomId = (listId: string, optionId: string) => `${listId}-opt-${optionId}`;

export interface ListboxProps {
  id: string;
  label: string;
  options: readonly ListboxOption[];
  activeId: string | null;
  onActiveChange: (id: string) => void;
  onSelect: (id: string) => void;
  emptyText: string;
  className?: string;
}

/** Focus stays in the owning input (aria-activedescendant); this only renders + handles pointer. */
export function Listbox({ id, label, options, activeId, onActiveChange, onSelect, emptyText, className }: ListboxProps) {
  if (options.length === 0) return <p role="status" className="px-3 py-4 text-center text-sm text-muted-foreground">{emptyText}</p>;
  const groups = [...new Set(options.map((o) => o.group ?? ''))];
  return (
    <div id={id} role="listbox" aria-label={label} className={cn('flex flex-col p-1', className)}>
      {groups.map((g) => (
        <div key={g || 'default'} role="group" aria-label={g || label}>
          {g ? <div className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground/70">{g}</div> : null}
          {options.filter((o) => (o.group ?? '') === g).map((o) => (
            <div
              key={o.id}
              id={optionDomId(id, o.id)}
              role="option"
              aria-selected={o.id === activeId}
              onMouseMove={() => o.id !== activeId && onActiveChange(o.id)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onSelect(o.id)}
              className="flex min-h-menu-item cursor-default items-center gap-2 rounded-sm px-2 py-1 text-sm aria-selected:bg-hover [&_svg]:size-icon [&_svg]:text-muted-foreground"
            >
              {o.icon}
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {o.description ? <span className="truncate text-xs text-muted-foreground">{o.description}</span> : null}
              {o.keys ? <Kbd keys={o.keys} /> : null}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
```
`src/ui/Tabs.tsx`:
```tsx
import type { LucideIcon } from 'lucide-react';
import { type KeyboardEvent, useRef } from 'react';
import { cn } from '../lib/cn';

export interface TabItem<V extends string> { value: V; label: string; icon?: LucideIcon }
export interface TabsProps<V extends string> {
  label: string;
  items: readonly TabItem<V>[];
  value: V;
  onValueChange: (v: V) => void;
  variant?: 'segmented' | 'underline';
  idBase?: string;
}

export function Tabs<V extends string>({ label, items, value, onValueChange, variant = 'segmented', idBase }: TabsProps<V>) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKeyDown = (e: KeyboardEvent) => {
    const i = items.findIndex((t) => t.value === value);
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = items[(i + d + items.length) % items.length];
    if (!next) return;
    onValueChange(next.value);
    refs.current[next.value]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown}
      className={variant === 'segmented' ? 'inline-flex items-center gap-0.5 rounded-lg bg-input/40 p-0.5' : 'flex items-center gap-1'}>
      {items.map((t) => {
        const selected = t.value === value;
        const Icon = t.icon;
        return (
          <button
            key={t.value}
            ref={(el) => { refs.current[t.value] = el; }}
            type="button"
            role="tab"
            id={idBase ? `${idBase}-tab-${t.value}` : undefined}
            aria-controls={idBase ? `${idBase}-panel-${t.value}` : undefined}
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onValueChange(t.value)}
            className={cn(
              'inline-flex items-center gap-1.5 font-medium transition-quick focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-icon-sm',
              variant === 'segmented'
                ? cn('h-control-xs rounded-md px-2.5 text-xs', selected ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground')
                : cn('h-control-sm rounded-control px-2.5 text-sm', selected ? 'bg-hover text-foreground' : 'text-muted-foreground hover:text-foreground'),
            )}
          >
            {Icon ? <Icon aria-hidden /> : null}
            {t.label}
          </button>
        );
      })}
    </div>
  );
}
```
Add `export * from './Tooltip'; export * from './DropdownMenu'; export * from './Listbox'; export * from './Tabs';` to `src/ui/index.ts`.

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/ui src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/ui
git commit -m "feat(ui): tooltip, dropdown menu, listbox, tabs"
```

---

### Task 10: Store, event reducers, selectors, hydration

**Files:**
- Create: `src/store/store.ts`, `src/store/reduce.ts`, `src/store/selectors.ts`, `src/store/hydrate.ts`
- Test: `src/store/reduce.test.ts`, `src/store/selectors.test.ts`, `src/store/hydrate.test.ts`

**Interfaces:**
- Consumes: `HostClient`, `SessionEvent`, `AttentionItem`, `PanelTab`, `PermissionMode`, `AttachmentRef` (Task 4), `RENDERER`.
- Produces:
  - `Load`, `READY`, `IDLE`, `failed(e)`
  - `IdxState` (fields are listed in the code below), `IdxStore`, `createIdxStore(windowId, init?)`
  - `QueuedPrompt`, `DiffTarget`, `Draft`, `View`, `SettingsSection`
  - `EMPTY_MESSAGES`, `EMPTY_QUEUE`, `EMPTY_PERMISSIONS`
  - `upsertMessage`, `applySessionEvent`, `applyProjectChanged`, `applyWindowChanged`
  - `groupSessions`, `SessionGroups`, `orderAttention`, `nextAttention`, `selectActiveSessionId`, `projectSessions`, `isProjectBusy`
  - `hydrate(client, store): Promise<() => void>`, `loadSessions(client, store, projectId)`, `loadMessages(client, store, sessionId)`

- [ ] **Step 1: Write the failing tests**

`src/store/reduce.test.ts`:
```ts
import { describe, expect, it } from 'vitest';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { applySessionEvent, upsertMessage } from './reduce';
import { createIdxStore } from './store';

describe('reducers', () => {
  it('upserts streaming partials by id and keeps ts order', () => {
    const a = makeMessage({ id: 'a', role: 'assistant', parts: [textPart('Hel')], ts: 2 });
    const u = makeMessage({ id: 'u', role: 'user', parts: [textPart('hi')], ts: 1 });
    let list = upsertMessage([], a);
    list = upsertMessage(list, u);
    list = upsertMessage(list, { ...a, parts: [textPart('Hello')] });
    expect(list.map((m) => m.id)).toEqual(['u', 'a']);
    expect(list[1]!.parts).toEqual([textPart('Hello')]);
  });
  it('adds pending permissions and drops resolved ones', () => {
    const s = createIdxStore('w1').getState();
    const p = makePermission({ id: 'x', sessionId: 's1' });
    const added = { ...s, ...applySessionEvent(s, { sessionId: 's1', type: 'permission', permission: p }) };
    expect(added.permissions.s1).toHaveLength(1);
    const resolved = applySessionEvent(added, { sessionId: 's1', type: 'permission', permission: { ...p, resolvedAs: 'allow' } });
    expect(resolved.permissions?.s1).toHaveLength(0);
  });
  it('updates status of known sessions only', () => {
    const sess = makeSession({ id: 's1', status: 'idle' });
    const s = createIdxStore('w1', { sessions: { s1: sess } }).getState();
    expect(applySessionEvent(s, { sessionId: 's1', type: 'status', status: 'working' }).sessions?.s1?.status).toBe('working');
    expect(applySessionEvent(s, { sessionId: 'nope', type: 'status', status: 'working' })).toEqual({});
  });
});
```
`src/store/selectors.test.ts`:
```ts
import { expect, it } from 'vitest';
import { makeAttention, makeSession, T0 } from '../test/fixtures';
import { groupSessions, nextAttention } from './selectors';

const DAY = 86_400_000;
it('groups sessions into Needs you / Working / Idle / Settled', () => {
  const now = T0 + 3 * DAY;
  const g = groupSessions([
    makeSession({ id: 'n', status: 'needs_you', lastEventAt: now }),
    makeSession({ id: 'e', status: 'error', lastEventAt: now - 10 }),
    makeSession({ id: 'w', status: 'working', lastEventAt: now }),
    makeSession({ id: 'i', status: 'done', lastEventAt: now - 1000 }),
    makeSession({ id: 'old', status: 'done', lastEventAt: now - 2 * DAY }),
    makeSession({ id: 'pin', status: 'idle', lastEventAt: now - 2 * DAY, pinned: true }),
    makeSession({ id: 'arch', status: 'idle', archived: true, lastEventAt: now }),
  ], now, DAY);
  expect(g.needsYou.map((s) => s.id)).toEqual(['n', 'e']);
  expect(g.working.map((s) => s.id)).toEqual(['w']);
  expect(g.idle.map((s) => s.id)).toEqual(['pin', 'i']);
  expect(g.settled.map((s) => s.id)).toEqual(['old']);
});
it('cycles attention: urgent first, oldest first', () => {
  const items = [
    makeAttention({ sessionId: 'done1', kind: 'done', since: 1 }),
    makeAttention({ sessionId: 'q', kind: 'question', since: 5 }),
    makeAttention({ sessionId: 'p', kind: 'permission', since: 3 }),
  ];
  expect(nextAttention(items, null)?.sessionId).toBe('p');
  expect(nextAttention(items, 'p')?.sessionId).toBe('q');
  expect(nextAttention(items, 'q')?.sessionId).toBe('done1');
  expect(nextAttention(items, 'done1')?.sessionId).toBe('p');
  expect(nextAttention([], null)).toBeNull();
});
```
`src/store/hydrate.test.ts`:
```ts
import { expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { hydrate } from './hydrate';
import { createIdxStore } from './store';

it('hydrates window projects, sessions, attention, profiles and applies events', async () => {
  const p1 = makeProject({ id: 'p1' });
  const p2 = makeProject({ id: 'p2' });
  const host = createFakeHost({
    'project.list': () => [p1, p2],
    'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p2', 'p1'], activeProjectId: 'p2', layout: {} } as never],
    'session.list': ({ projectId }) => [makeSession({ id: `s-${projectId}`, projectId })],
    'profile.list': () => [makeProfile()],
  });
  const store = createIdxStore('w1');
  const off = await hydrate(host, store);
  const s = store.getState();
  expect(s.boot.status).toBe('ready');
  expect(s.windowProjectIds).toEqual(['p2', 'p1']);
  expect(s.activeProjectId).toBe('p2');
  expect(Object.keys(s.sessions).sort()).toEqual(['s-p1', 's-p2']);
  expect(s.draft.profileId).toBe('personal');
  host.emit('session.event', { sessionId: 's-p2', type: 'message', message: makeMessage({ id: 'm', sessionId: 's-p2', role: 'assistant', parts: [textPart('ok')] }) });
  expect(store.getState().messages['s-p2']).toHaveLength(1);
  host.emit('attention.changed', { items: [] });
  host.setStatus('closed');
  expect(store.getState().connection).toBe('closed');
  off();
});
it('records boot failure', async () => {
  const host = createFakeHost({ 'project.list': () => { throw new Error('host down'); } });
  const store = createIdxStore('w1');
  await hydrate(host, store);
  expect(store.getState().boot).toEqual({ status: 'error', error: 'host down' });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/store`
Expected: FAIL with "Failed to resolve import './reduce'"

- [ ] **Step 3: Implement**

`src/store/store.ts`:
```ts
import type { Message, Permission, Profile, Project, Session } from '@idx/protocol';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { AttachmentRef, AttentionItem, ConnectionStatus, PanelTab, PermissionMode } from '../host/rpc';
import { errorMessage } from '../lib/useAsync';

export interface Load { status: 'idle' | 'loading' | 'ready' | 'error'; error: string | null }
export const IDLE: Load = { status: 'idle', error: null };
export const LOADING: Load = { status: 'loading', error: null };
export const READY: Load = { status: 'ready', error: null };
export const failed = (e: unknown): Load => ({ status: 'error', error: errorMessage(e) });

export type View = 'chat' | 'settings';
export type SettingsSection = 'general' | 'appearance' | 'profiles' | 'shortcuts' | 'about';
export interface QueuedPrompt { id: string; text: string; attachments: AttachmentRef[] }
export interface DiffTarget { sessionId: string; messageId: string }
export interface Draft { model: string | null; mode: PermissionMode; profileId: string | null }

export const EMPTY_MESSAGES: readonly Message[] = Object.freeze([]);
export const EMPTY_QUEUE: readonly QueuedPrompt[] = Object.freeze([]);
export const EMPTY_PERMISSIONS: readonly Permission[] = Object.freeze([]);

export interface IdxState {
  windowId: string;
  connection: ConnectionStatus;
  boot: Load;
  windowProjectIds: string[];
  activeProjectId: string | null;
  projects: Record<string, Project>;
  sessions: Record<string, Session>;
  sessionsLoad: Record<string, Load>;
  activeSessionByProject: Record<string, string | null>;
  messages: Record<string, Message[]>;
  messagesLoad: Record<string, Load>;
  permissions: Record<string, Permission[]>;
  attention: AttentionItem[];
  profiles: Profile[];
  queued: Record<string, QueuedPrompt[]>;
  terminals: Record<string, string[]>;
  draft: Draft;
  sidebarOpen: boolean;
  rightPanel: { open: boolean; tab: PanelTab };
  diffTarget: DiffTarget | null;
  view: View;
  settingsSection: SettingsSection;
  paletteOpen: boolean;
}
export type IdxStore = StoreApi<IdxState>;

export function createIdxStore(windowId: string, init: Partial<IdxState> = {}): IdxStore {
  return createStore<IdxState>(() => ({
    windowId,
    connection: 'connecting',
    boot: IDLE,
    windowProjectIds: [],
    activeProjectId: null,
    projects: {},
    sessions: {},
    sessionsLoad: {},
    activeSessionByProject: {},
    messages: {},
    messagesLoad: {},
    permissions: {},
    attention: [],
    profiles: [],
    queued: {},
    terminals: {},
    draft: { model: null, mode: 'ask', profileId: null },
    sidebarOpen: true,
    rightPanel: { open: false, tab: 'files' },
    diffTarget: null,
    view: 'chat',
    settingsSection: 'general',
    paletteOpen: false,
    ...init,
  }));
}
```
`src/store/reduce.ts`:
```ts
import type { Message, Project, Window as IdxWindow } from '@idx/protocol';
import type { SessionEvent } from '../host/rpc';
import type { IdxState } from './store';

export function upsertMessage(list: readonly Message[], msg: Message): Message[] {
  const i = list.findIndex((m) => m.id === msg.id);
  if (i === -1) return [...list, msg].sort((a, b) => a.ts - b.ts);
  const next = list.slice();
  next[i] = msg;
  return next;
}

export function applySessionEvent(s: IdxState, ev: SessionEvent): Partial<IdxState> {
  switch (ev.type) {
    case 'message':
      return { messages: { ...s.messages, [ev.sessionId]: upsertMessage(s.messages[ev.sessionId] ?? [], ev.message) } };
    case 'permission': {
      const others = (s.permissions[ev.sessionId] ?? []).filter((p) => p.id !== ev.permission.id);
      return { permissions: { ...s.permissions, [ev.sessionId]: ev.permission.resolvedAs ? others : [...others, ev.permission] } };
    }
    case 'status': {
      const sess = s.sessions[ev.sessionId];
      return sess ? { sessions: { ...s.sessions, [ev.sessionId]: { ...sess, status: ev.status } } } : {};
    }
    case 'session':
      return { sessions: { ...s.sessions, [ev.session.id]: ev.session } };
  }
}

export const applyProjectChanged = (s: IdxState, project: Project): Partial<IdxState> => ({
  projects: { ...s.projects, [project.id]: project },
});

export function applyWindowChanged(s: IdxState, w: IdxWindow): Partial<IdxState> {
  if (w.id !== s.windowId) return {};
  return { windowProjectIds: [...w.projectIds], activeProjectId: w.activeProjectId ?? w.projectIds[0] ?? null };
}
```
`src/store/selectors.ts`:
```ts
import type { Session } from '@idx/protocol';
import type { AttentionItem } from '../host/rpc';
import type { IdxState } from './store';

export interface SessionGroups { needsYou: Session[]; working: Session[]; idle: Session[]; settled: Session[] }

export function groupSessions(list: readonly Session[], now: number, settleAfterMs: number): SessionGroups {
  const g: SessionGroups = { needsYou: [], working: [], idle: [], settled: [] };
  for (const s of list) {
    if (s.archived) continue;
    if (s.status === 'needs_you' || s.status === 'error') g.needsYou.push(s);
    else if (s.status === 'working') g.working.push(s);
    else if (s.pinned || now - s.lastEventAt < settleAfterMs) g.idle.push(s);
    else g.settled.push(s);
  }
  const order = (a: Session, b: Session) => Number(b.pinned) - Number(a.pinned) || b.lastEventAt - a.lastEventAt;
  for (const k of Object.keys(g) as (keyof SessionGroups)[]) g[k].sort(order);
  return g;
}

const URGENT = new Set(['permission', 'question', 'error']);
export function orderAttention(items: readonly AttentionItem[]): AttentionItem[] {
  return [...items].sort((a, b) => Number(URGENT.has(b.kind)) - Number(URGENT.has(a.kind)) || a.since - b.since);
}
export function nextAttention(items: readonly AttentionItem[], currentSessionId: string | null): AttentionItem | null {
  const ordered = orderAttention(items);
  if (ordered.length === 0) return null;
  const i = ordered.findIndex((a) => a.sessionId === currentSessionId);
  return ordered[(i + 1) % ordered.length] ?? null;
}

export const selectActiveSessionId = (s: IdxState): string | null =>
  s.activeProjectId ? s.activeSessionByProject[s.activeProjectId] ?? null : null;

export const projectSessions = (sessions: Record<string, Session>, projectId: string): Session[] =>
  Object.values(sessions).filter((x) => x.projectId === projectId);

export function isProjectBusy(s: IdxState, projectId: string): 'needs_you' | 'working' | null {
  if (s.attention.some((a) => a.projectId === projectId && URGENT.has(a.kind))) return 'needs_you';
  return Object.values(s.sessions).some((x) => x.projectId === projectId && x.status === 'working') ? 'working' : null;
}
```
`src/store/hydrate.ts`:
```ts
import type { HostClient } from '../host/rpc';
import { applyProjectChanged, applySessionEvent, applyWindowChanged } from './reduce';
import { failed, type IdxStore, LOADING, READY } from './store';

export async function loadSessions(client: HostClient, store: IdxStore, projectId: string): Promise<void> {
  const set = store.setState;
  set((s) => ({ sessionsLoad: { ...s.sessionsLoad, [projectId]: LOADING } }));
  try {
    const list = await client.call('session.list', { projectId });
    set((s) => ({
      sessions: { ...s.sessions, ...Object.fromEntries(list.map((x) => [x.id, x])) },
      sessionsLoad: { ...s.sessionsLoad, [projectId]: READY },
    }));
  } catch (e) {
    set((s) => ({ sessionsLoad: { ...s.sessionsLoad, [projectId]: failed(e) } }));
  }
}

export async function loadMessages(client: HostClient, store: IdxStore, sessionId: string): Promise<void> {
  const set = store.setState;
  set((s) => ({ messagesLoad: { ...s.messagesLoad, [sessionId]: LOADING } }));
  try {
    const list = await client.call('session.messages', { sessionId });
    set((s) => ({ messages: { ...s.messages, [sessionId]: list }, messagesLoad: { ...s.messagesLoad, [sessionId]: READY } }));
  } catch (e) {
    set((s) => ({ messagesLoad: { ...s.messagesLoad, [sessionId]: failed(e) } }));
  }
}

export async function hydrate(client: HostClient, store: IdxStore): Promise<() => void> {
  const { setState: set, getState: get } = store;
  const offs = [
    client.onStatus((connection) => set({ connection })),
    client.on('session.event', (ev) => set(applySessionEvent(get(), ev))),
    client.on('attention.changed', ({ items }) => set({ attention: items })),
    client.on('project.changed', ({ project }) => set(applyProjectChanged(get(), project))),
    client.on('window.changed', ({ window }) => {
      set(applyWindowChanged(get(), window));
      for (const id of get().windowProjectIds) if (!get().sessionsLoad[id]) void loadSessions(client, store, id);
    }),
  ];
  set({ boot: LOADING });
  try {
    const [projects, windows, attention, profiles] = await Promise.all([
      client.call('project.list', {}),
      client.call('window.list', {}),
      client.call('attention.list', {}),
      client.call('profile.list', {}),
    ]);
    const me = windows.find((w) => w.id === get().windowId);
    const recent = projects.filter((p) => !p.archived).sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
    const windowProjectIds = me ? [...me.projectIds] : recent[0] ? [recent[0].id] : [];
    set({
      projects: Object.fromEntries(projects.map((p) => [p.id, p])),
      attention,
      profiles,
      windowProjectIds,
      activeProjectId: me?.activeProjectId ?? windowProjectIds[0] ?? null,
      draft: { ...get().draft, profileId: get().draft.profileId ?? profiles[0]?.id ?? null },
      connection: 'open',
    });
    await Promise.all(windowProjectIds.map((id) => loadSessions(client, store, id)));
    set({ boot: READY });
  } catch (e) {
    set({ boot: failed(e) });
  }
  return () => offs.forEach((off) => off());
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @idx/renderer test src/store && pnpm --filter @idx/renderer typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/store
git commit -m "feat(renderer): zustand store hydrated from host RPC and events"
```

---

### Task 11: Actions, provider and the `renderWithIdx` test utility

**Files:**
- Create: `src/store/actions.ts`, `src/store/context.tsx`, `src/test/render.tsx`
- Test: `src/store/actions.test.ts`

**Interfaces:**
- Consumes: Task 10, `usePrefs` (Task 5), `toast` (Task 8).
- Produces:
  - `SendMode = 'send'|'queue'|'redirect'`
  - `Actions` with these members:
    - `openProject(id)`, `selectSession(projectId, sessionId|null)`
    - `newSession(): Promise<Session|null>`, `closeSession()`
    - `send({text, attachments, mode})`, `interrupt()`
    - `answerPermission(sessionId, permissionId, decision)`
    - `setModel(model)`, `setMode(mode)`, `setDraftProfile(id)`
    - `openPanel(tab)`, `togglePanel()`, `closePanel()`, `toggleSidebar()`
    - `openDiff(target)`, `openSettings(section?)`, `closeSettings()`, `setPaletteOpen(open)`
    - `createSandbox()`, `addFolder()`, `openTerminal(resumeSessionId?): Promise<string|null>`
    - `jumpToNextAttention()`, `dispose()`
  - `createActions(client, store): Actions`
  - `IdxProvider({store, client, children})`, `useIdx(selector)`, `useActions()`, `useClient()`, `useIdxStore()`
  - `renderWithIdx(ui, {client?, store?, state?})` returning RTL utils plus `{client, store, user}`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeSession } from '../test/fixtures';
import { createActions } from './actions';
import { createIdxStore } from './store';

function setup(status: 'idle' | 'working' | null) {
  const sessions = status ? { s1: makeSession({ id: 's1', projectId: 'p1', status }) } : {};
  const store = createIdxStore('w1', {
    activeProjectId: 'p1', windowProjectIds: ['p1'], sessions,
    activeSessionByProject: { p1: status ? 's1' : null },
    draft: { model: null, mode: 'ask', profileId: 'personal' },
  });
  const host = createFakeHost({ 'session.create': (p) => makeSession({ id: 'new', projectId: p.projectId }) });
  return { store, host, actions: createActions(host, store) };
}

describe('actions', () => {
  it('creates a session on first send', async () => {
    const { host, store, actions } = setup(null);
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(host.calls.map((c) => c.method)).toEqual(['session.create', 'session.send']);
    expect(host.calls[0]!.params).toMatchObject({ projectId: 'p1', profileId: 'personal', kind: 'claude', permissionMode: 'ask' });
    expect(store.getState().activeSessionByProject.p1).toBe('new');
  });
  it('queues while working and flushes when the turn ends', async () => {
    const { host, store, actions } = setup('working');
    await actions.send({ text: 'next', attachments: [], mode: 'queue' });
    expect(store.getState().queued.s1).toHaveLength(1);
    expect(host.calls).toHaveLength(0);
    store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'idle' } } }));
    await Promise.resolve();
    expect(host.calls.map((c) => c.method)).toEqual(['session.send']);
    expect(store.getState().queued.s1).toHaveLength(0);
  });
  it('redirect interrupts then sends', async () => {
    const { host, actions } = setup('working');
    await actions.send({ text: 'stop that', attachments: [], mode: 'redirect' });
    expect(host.calls.map((c) => c.method)).toEqual(['session.interrupt', 'session.send']);
  });
  it('answers permissions and jumps to the next attention item', async () => {
    const { host, store, actions } = setup('idle');
    await actions.answerPermission('s1', 'perm1', 'always');
    expect(host.calls[0]).toEqual({ method: 'session.answerPermission', params: { sessionId: 's1', permissionId: 'perm1', decision: 'always' } });
    store.setState({ attention: [makeAttention({ sessionId: 's9', projectId: 'p1' })] });
    actions.jumpToNextAttention();
    expect(store.getState().activeSessionByProject.p1).toBe('s9');
  });
  it('persists layout when panels toggle', async () => {
    const { host, actions } = setup('idle');
    actions.openPanel('diff');
    await Promise.resolve();
    expect(host.calls.at(-1)).toEqual({ method: 'window.saveLayout', params: { windowId: 'w1', layout: { sidebarOpen: true, rightPanel: { open: true, tab: 'diff' } } } });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/store/actions`
Expected: FAIL with "Failed to resolve import './actions'"

- [ ] **Step 3: Implement**

`src/store/actions.ts`:
```ts
import { RENDERER } from '@idx/protocol/config';
import type { Session } from '@idx/protocol';
import type { AttachmentRef, HostClient, PanelTab, PermissionDecision, PermissionMode } from '../host/rpc';
import { preload } from '../host/preload';
import { uid } from '../lib/uid';
import { toast } from '../ui/Toast';
import { loadMessages, loadSessions } from './hydrate';
import { nextAttention, selectActiveSessionId } from './selectors';
import type { DiffTarget, IdxStore, SettingsSection } from './store';

export type SendMode = 'send' | 'queue' | 'redirect';
export interface Actions {
  openProject(projectId: string): Promise<void>;
  selectSession(projectId: string, sessionId: string | null): void;
  newSession(): Promise<Session | null>;
  closeSession(): void;
  send(input: { text: string; attachments: AttachmentRef[]; mode: SendMode }): Promise<void>;
  interrupt(): Promise<void>;
  answerPermission(sessionId: string, permissionId: string, decision: PermissionDecision): Promise<void>;
  setModel(model: string): Promise<void>;
  setMode(mode: PermissionMode): Promise<void>;
  setDraftProfile(profileId: string): void;
  openPanel(tab: PanelTab): void;
  togglePanel(): void;
  closePanel(): void;
  toggleSidebar(): void;
  openDiff(target: DiffTarget): void;
  openSettings(section?: SettingsSection): void;
  closeSettings(): void;
  setPaletteOpen(open: boolean): void;
  createSandbox(): Promise<void>;
  addFolder(): Promise<void>;
  openTerminal(resumeSessionId?: string): Promise<string | null>;
  jumpToNextAttention(): void;
  dispose(): void;
}

export function createActions(client: HostClient, store: IdxStore): Actions {
  const { getState: get, setState: set } = store;
  const fail = (title: string) => (e: unknown) => {
    toast({ title, description: e instanceof Error ? e.message : String(e), tone: 'error' });
  };

  const selectSession = (projectId: string, sessionId: string | null) => {
    set((s) => ({ activeSessionByProject: { ...s.activeSessionByProject, [projectId]: sessionId }, view: 'chat' }));
    if (sessionId && !get().messagesLoad[sessionId]) void loadMessages(client, store, sessionId);
  };

  const openProject = async (projectId: string) => {
    set((s) => ({
      activeProjectId: projectId,
      view: 'chat',
      windowProjectIds: s.windowProjectIds.includes(projectId) ? s.windowProjectIds : [...s.windowProjectIds, projectId],
    }));
    await client.call('project.open', { projectId, windowId: get().windowId }).catch(fail("Couldn't open project"));
    if (!get().sessionsLoad[projectId]) await loadSessions(client, store, projectId);
  };

  const newSession = async (): Promise<Session | null> => {
    const s = get();
    if (!s.activeProjectId || !s.draft.profileId) return null;
    try {
      const session = await client.call('session.create', {
        projectId: s.activeProjectId,
        profileId: s.draft.profileId,
        kind: 'claude',
        permissionMode: s.draft.mode,
        ...(s.draft.model ? { model: s.draft.model } : {}),
      });
      set((st) => ({ sessions: { ...st.sessions, [session.id]: session }, messagesLoad: { ...st.messagesLoad, [session.id]: { status: 'ready', error: null } } }));
      selectSession(session.projectId, session.id);
      return session;
    } catch (e) {
      fail("Couldn't start a session")(e);
      return null;
    }
  };

  const sendNow = (sessionId: string, text: string, attachments: AttachmentRef[]) =>
    client.call('session.send', { sessionId, text, attachments }).catch(fail("Message wasn't sent"));

  // Flush queued prompts when a session leaves `working` (but not into needs_you).
  const prevStatus = new Map<string, Session['status']>();
  const unsub = store.subscribe((s) => {
    for (const [id, sess] of Object.entries(s.sessions)) {
      const before = prevStatus.get(id);
      prevStatus.set(id, sess.status);
      const queue = s.queued[id];
      if (before === 'working' && (sess.status === 'idle' || sess.status === 'done') && queue && queue.length > 0) {
        const [head, ...rest] = queue;
        set((st) => ({ queued: { ...st.queued, [id]: rest } }));
        if (head) void sendNow(id, head.text, head.attachments);
      }
    }
  });
  for (const [id, sess] of Object.entries(get().sessions)) prevStatus.set(id, sess.status);

  let lastLayout = '';
  const unsubLayout = store.subscribe((s) => {
    const layout = { sidebarOpen: s.sidebarOpen, rightPanel: s.rightPanel };
    const key = JSON.stringify(layout);
    if (key === lastLayout) return;
    lastLayout = key;
    void client.call('window.saveLayout', { windowId: s.windowId, layout }).catch(() => {});
  });
  lastLayout = JSON.stringify({ sidebarOpen: get().sidebarOpen, rightPanel: get().rightPanel });

  const withSession = (fn: (id: string) => Promise<unknown>) => async () => {
    const id = selectActiveSessionId(get());
    if (id) await fn(id);
  };

  return {
    openProject,
    selectSession,
    newSession,
    closeSession: () => {
      const p = get().activeProjectId;
      if (p) selectSession(p, null);
    },
    async send({ text, attachments, mode }) {
      let sessionId = selectActiveSessionId(get());
      if (!sessionId) {
        const created = await newSession();
        if (!created) return;
        sessionId = created.id;
      }
      const working = get().sessions[sessionId]?.status === 'working';
      if (working && mode === 'queue') {
        const id = sessionId;
        set((s) => ({ queued: { ...s.queued, [id]: [...(s.queued[id] ?? []), { id: uid('q'), text, attachments }] } }));
        return;
      }
      if (working && mode === 'redirect') await client.call('session.interrupt', { sessionId }).catch(fail("Couldn't interrupt"));
      await sendNow(sessionId, text, attachments);
    },
    interrupt: withSession((sessionId) => client.call('session.interrupt', { sessionId }).catch(fail("Couldn't stop"))),
    answerPermission: (sessionId, permissionId, decision) =>
      client.call('session.answerPermission', { sessionId, permissionId, decision }).catch(fail("Answer wasn't delivered")),
    async setModel(model) {
      set((s) => ({ draft: { ...s.draft, model } }));
      await withSession((sessionId) => client.call('session.setModel', { sessionId, model }).catch(fail("Couldn't switch model")))();
    },
    async setMode(mode) {
      set((s) => ({ draft: { ...s.draft, mode } }));
      await withSession((sessionId) => client.call('session.setMode', { sessionId, mode }).catch(fail("Couldn't switch mode")))();
    },
    setDraftProfile: (profileId) => set((s) => ({ draft: { ...s.draft, profileId } })),
    openPanel: (tab) => set({ rightPanel: { open: true, tab } }),
    togglePanel: () => set((s) => ({ rightPanel: { ...s.rightPanel, open: !s.rightPanel.open } })),
    closePanel: () => set((s) => ({ rightPanel: { ...s.rightPanel, open: false } })),
    toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen })),
    openDiff: (target) => set({ diffTarget: target, rightPanel: { open: true, tab: 'diff' } }),
    openSettings: (section) => set((s) => ({ view: 'settings', settingsSection: section ?? s.settingsSection })),
    closeSettings: () => set({ view: 'chat' }),
    setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
    async createSandbox() {
      const p = await client.call('project.createSandbox', {}).catch(fail("Couldn't create sandbox"));
      if (p) {
        set((s) => ({ projects: { ...s.projects, [p.id]: p } }));
        await openProject(p.id);
      }
    },
    async addFolder() {
      const path = await preload().pickFolder();
      if (!path) return;
      const p = await client.call('project.create', { path }).catch(fail("Couldn't add folder"));
      if (p) {
        set((s) => ({ projects: { ...s.projects, [p.id]: p } }));
        await openProject(p.id);
      }
    },
    async openTerminal(resumeSessionId) {
      const projectId = get().activeProjectId;
      if (!projectId) return null;
      try {
        const { terminalId } = await client.call('terminal.open', {
          projectId,
          ...RENDERER.terminalInitial,
          ...(resumeSessionId ? { resumeSessionId } : {}),
        });
        set((s) => ({ terminals: { ...s.terminals, [projectId]: [...(s.terminals[projectId] ?? []), terminalId] }, rightPanel: { open: true, tab: 'terminal' } }));
        return terminalId;
      } catch (e) {
        fail("Couldn't open a terminal")(e);
        return null;
      }
    },
    jumpToNextAttention() {
      const next = nextAttention(get().attention, selectActiveSessionId(get()));
      if (!next) return;
      if (get().activeProjectId !== next.projectId) void openProject(next.projectId);
      selectSession(next.projectId, next.sessionId);
    },
    dispose() {
      unsub();
      unsubLayout();
    },
  };
}
```
Note: `jumpToNextAttention` calls `selectSession` synchronously after starting `openProject`, so the test asserts synchronously.

`src/store/context.tsx`:
```tsx
import { createContext, type ReactNode, useContext, useEffect, useMemo } from 'react';
import { useStore } from 'zustand';
import type { HostClient } from '../host/rpc';
import { type Actions, createActions } from './actions';
import type { IdxState, IdxStore } from './store';

interface Ctx { store: IdxStore; client: HostClient; actions: Actions }
const IdxContext = createContext<Ctx | null>(null);

export function IdxProvider({ store, client, children }: { store: IdxStore; client: HostClient; children: ReactNode }) {
  const actions = useMemo(() => createActions(client, store), [client, store]);
  useEffect(() => () => actions.dispose(), [actions]);
  const value = useMemo(() => ({ store, client, actions }), [store, client, actions]);
  return <IdxContext.Provider value={value}>{children}</IdxContext.Provider>;
}
function useCtx(): Ctx {
  const c = useContext(IdxContext);
  if (!c) throw new Error('IdxProvider missing');
  return c;
}
export const useIdx = <T,>(selector: (s: IdxState) => T): T => useStore(useCtx().store, selector);
export const useActions = (): Actions => useCtx().actions;
export const useClient = (): HostClient => useCtx().client;
export const useIdxStore = (): IdxStore => useCtx().store;
```
`src/test/render.tsx`:
```tsx
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { IdxProvider } from '../store/context';
import { createIdxStore, type IdxState, type IdxStore } from '../store/store';
import { createFakeHost, type FakeHost } from './fakeHost';

export function renderWithIdx(ui: ReactElement, opts: { client?: FakeHost; store?: IdxStore; state?: Partial<IdxState> } = {}) {
  const client = opts.client ?? createFakeHost();
  const store = opts.store ?? createIdxStore('w1', opts.state);
  const user = userEvent.setup();
  const utils = render(<IdxProvider store={store} client={client}>{ui}</IdxProvider>);
  return { ...utils, client, store, user };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @idx/renderer test src/store && pnpm --filter @idx/renderer typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/store apps/renderer/src/test/render.tsx
git commit -m "feat(renderer): actions (send/queue/redirect, permissions, panels) and provider"
```

---

### Task 12: Keyboard map

**Files:**
- Create: `src/keys/shortcuts.ts`
- Test: `src/keys/shortcuts.test.ts`

**Interfaces:**
- Produces:
  - `ShortcutId = 'palette'|'attention.next'|'session.new'|'session.close'|'settings.open'|'project.switch'|'composer.pasteScreenshot'|'panel.toggle'|'sidebar.toggle'`
  - `SHORTCUTS: readonly ShortcutDef[]`, where `ShortcutDef = {id, keys, label}`
  - `matchShortcut(e, keys): boolean`, `matchProjectDigit(e): number | null`
  - `useShortcuts(handlers: Partial<Record<ShortcutId, (index?: number) => void>>)`

- [ ] **Step 1: Write the failing test**

```tsx
import { fireEvent, render } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { matchProjectDigit, matchShortcut, SHORTCUTS, useShortcuts } from './shortcuts';

const ev = (key: string, mods: Partial<Record<'metaKey' | 'shiftKey' | 'altKey' | 'ctrlKey', boolean>> = {}) =>
  ({ key, metaKey: false, shiftKey: false, altKey: false, ctrlKey: false, ...mods });

it('matches modifier combos exactly', () => {
  expect(matchShortcut(ev('k', { metaKey: true }), 'mod+k')).toBe(true);
  expect(matchShortcut(ev('K', { metaKey: true, shiftKey: true }), 'mod+k')).toBe(false);
  expect(matchShortcut(ev('U', { metaKey: true, shiftKey: true }), 'mod+shift+u')).toBe(true);
  expect(matchShortcut(ev(',', { metaKey: true }), 'mod+,')).toBe(true);
});
it('maps ⌘1–9 to indices', () => {
  expect(matchProjectDigit(ev('1', { metaKey: true }))).toBe(0);
  expect(matchProjectDigit(ev('9', { metaKey: true }))).toBe(8);
  expect(matchProjectDigit(ev('0', { metaKey: true }))).toBeNull();
  expect(matchProjectDigit(ev('1'))).toBeNull();
});
it('declares the spec keyboard map', () => {
  const byId = Object.fromEntries(SHORTCUTS.map((s) => [s.id, s.keys]));
  expect(byId).toMatchObject({ palette: 'mod+k', 'attention.next': 'mod+shift+u', 'session.new': 'mod+t', 'session.close': 'mod+w', 'settings.open': 'mod+,', 'composer.pasteScreenshot': 'mod+shift+v' });
});
it('dispatches handlers from window keydown', () => {
  const palette = vi.fn();
  const sw = vi.fn();
  function H() { useShortcuts({ palette, 'project.switch': sw }); return null; }
  render(<H />);
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  fireEvent.keyDown(window, { key: '3', metaKey: true });
  expect(palette).toHaveBeenCalledOnce();
  expect(sw).toHaveBeenCalledWith(2);
});
```
Name this file `src/keys/shortcuts.test.tsx` (it contains JSX).

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/keys`
Expected: FAIL with "Failed to resolve import './shortcuts'"

- [ ] **Step 3: Implement**

```ts
import { useEffect, useRef } from 'react';

export type ShortcutId =
  | 'palette' | 'attention.next' | 'session.new' | 'session.close' | 'settings.open'
  | 'project.switch' | 'composer.pasteScreenshot' | 'panel.toggle' | 'sidebar.toggle';
export interface ShortcutDef { id: ShortcutId; keys: string; label: string }

export const SHORTCUTS: readonly ShortcutDef[] = [
  { id: 'palette', keys: 'mod+k', label: 'Command palette' },
  { id: 'attention.next', keys: 'mod+shift+u', label: 'Next session waiting on you' },
  { id: 'session.new', keys: 'mod+t', label: 'New session' },
  { id: 'session.close', keys: 'mod+w', label: 'Close session view' },
  { id: 'settings.open', keys: 'mod+,', label: 'Settings' },
  { id: 'project.switch', keys: 'mod+1…9', label: 'Switch to project 1–9' },
  { id: 'composer.pasteScreenshot', keys: 'mod+shift+v', label: 'Attach latest screenshot' },
  { id: 'panel.toggle', keys: 'mod+j', label: 'Toggle right panel' },
  { id: 'sidebar.toggle', keys: 'mod+b', label: 'Toggle sidebar' },
];

type KeyLike = Pick<KeyboardEvent, 'key' | 'metaKey' | 'shiftKey' | 'altKey' | 'ctrlKey'>;

export function matchShortcut(e: KeyLike, keys: string): boolean {
  const parts = keys.split('+');
  const key = parts.at(-1) ?? '';
  const mods = new Set(parts.slice(0, -1));
  return (
    e.metaKey === mods.has('mod') && e.shiftKey === mods.has('shift') &&
    e.altKey === mods.has('alt') && e.ctrlKey === mods.has('ctrl') &&
    e.key.toLowerCase() === key.toLowerCase()
  );
}

export function matchProjectDigit(e: KeyLike): number | null {
  if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey) return null;
  return /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : null;
}

export function useShortcuts(handlers: Partial<Record<ShortcutId, (index?: number) => void>>): void {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const h = ref.current;
      const digit = matchProjectDigit(e);
      if (digit !== null && h['project.switch']) {
        e.preventDefault();
        h['project.switch'](digit);
        return;
      }
      for (const s of SHORTCUTS) {
        const fn = h[s.id];
        if (fn && s.id !== 'project.switch' && matchShortcut(e, s.keys)) {
          e.preventDefault();
          fn();
          return;
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @idx/renderer test src/keys`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/keys
git commit -m "feat(renderer): keyboard map and shortcut hook"
```

---

### Task 13: Shell layout (AppShell and TopBar)

**Files:**
- Create: `src/shell/AppShell.tsx`, `src/shell/TopBar.tsx`
- Test: `src/shell/AppShell.test.tsx`

**Interfaces:**
- Consumes: `useIdx`, `useActions`, `useMediaQuery`, `breakpoints` (tokens), `IconButton`, `Tooltip`, `Kbd`.
- Produces: `AppShell({topBar, sidebar, main, panel})` and `TopBar({strip})`. Landmarks: `banner` (top bar), `navigation` (sidebar, supplied by its slot), `main`, `complementary` (panel).

- [ ] **Step 1: Write the failing test**

```tsx
import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { AppShell } from './AppShell';
import { TopBar } from './TopBar';

const ui = (
  <AppShell
    topBar={<TopBar strip={<div>strip</div>} />}
    sidebar={<nav aria-label="Sessions">side</nav>}
    main={<div>chat</div>}
    panel={<div>panel</div>}
  />
);

it('lays out banner, sidebar, main and the panel when open', async () => {
  mockMatchMedia(() => true);
  const { user, store } = renderWithIdx(ui, { state: { rightPanel: { open: true, tab: 'files' } } });
  expect(screen.getByRole('banner')).toHaveClass('h-topbar');
  expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument();
  expect(screen.getByRole('main')).toHaveTextContent('chat');
  expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveTextContent('panel');
  await user.click(screen.getByRole('button', { name: 'Toggle right panel' }));
  expect(store.getState().rightPanel.open).toBe(false);
  expect(screen.queryByRole('complementary')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Search projects, sessions and commands' }));
  expect(store.getState().paletteOpen).toBe(true);
});

it('collapses the sidebar below 1000px and shows it as an overlay on toggle', async () => {
  mockMatchMedia(() => false);
  const { user } = renderWithIdx(ui);
  expect(screen.queryByRole('navigation', { name: 'Sessions' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Toggle sidebar' }));
  expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument();
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/shell/AppShell`
Expected: FAIL with "Failed to resolve import './AppShell'"

- [ ] **Step 3: Implement**

`src/shell/AppShell.tsx`:
```tsx
import { breakpoints } from '@idx/tokens';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { useMediaQuery } from '../lib/useMediaQuery';
import { useIdx } from '../store/context';

interface ShellCtx { wide: boolean; overlayOpen: boolean; setOverlayOpen(o: boolean): void }
const ShellContext = createContext<ShellCtx>({ wide: true, overlayOpen: false, setOverlayOpen: () => {} });
export const useShell = () => useContext(ShellContext);

export function AppShell({ topBar, sidebar, main, panel }: { topBar: ReactNode; sidebar: ReactNode; main: ReactNode; panel: ReactNode }) {
  const wide = useMediaQuery(`(min-width: ${breakpoints.wide}px)`);
  const sidebarOpen = useIdx((s) => s.sidebarOpen);
  const panelOpen = useIdx((s) => s.rightPanel.open);
  const [overlayOpen, setOverlayOpen] = useState(false);
  return (
    <ShellContext.Provider value={{ wide, overlayOpen, setOverlayOpen }}>
      <div className="flex h-full flex-col bg-background text-foreground">
        {topBar}
        <div className="relative flex min-h-0 flex-1">
          {wide && sidebarOpen ? <div className="flex w-sidebar min-w-sidebar-min shrink-0">{sidebar}</div> : null}
          {!wide && overlayOpen ? (
            <div className="absolute inset-y-0 left-0 z-40 flex w-sidebar shadow-menu">{sidebar}</div>
          ) : null}
          <main className="flex min-w-0 flex-1 flex-col">{main}</main>
          {panelOpen && panel ? (
            <aside aria-label="Panel" className="flex w-panel min-w-panel-min shrink-0 flex-col border-l border-border bg-background">
              {panel}
            </aside>
          ) : null}
        </div>
      </div>
    </ShellContext.Provider>
  );
}
```
`src/shell/TopBar.tsx`:
```tsx
import { PanelLeft, PanelRight, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { useActions } from '../store/context';
import { IconButton, Kbd, Tooltip } from '../ui';
import { useShell } from './AppShell';

export function TopBar({ strip }: { strip: ReactNode }) {
  const actions = useActions();
  const { wide, overlayOpen, setOverlayOpen } = useShell();
  return (
    <header role="banner" className="app-drag flex h-topbar shrink-0 items-center gap-2 border-b border-border bg-background pr-3">
      <div aria-hidden className="w-traffic-inset shrink-0" />
      <Tooltip label="Toggle sidebar" keys="mod+b">
        <IconButton label="Toggle sidebar" size="sm" variant="ghost-muted" className="app-no-drag"
          onClick={() => (wide ? actions.toggleSidebar() : setOverlayOpen(!overlayOpen))}>
          <PanelLeft />
        </IconButton>
      </Tooltip>
      <div className="min-w-0 flex-1">{strip}</div>
      <button type="button" aria-label="Search projects, sessions and commands" onClick={() => actions.setPaletteOpen(true)}
        className="app-no-drag inline-flex h-control-sm items-center gap-2 rounded-control border border-border px-2.5 text-sm text-muted-foreground transition-quick hover:bg-hover">
        <Search aria-hidden className="size-icon-sm" />
        <span>Search</span>
        <Kbd keys="mod+k" />
      </button>
      <Tooltip label="Toggle right panel" keys="mod+j">
        <IconButton label="Toggle right panel" size="sm" variant="ghost-muted" className="app-no-drag" onClick={() => actions.togglePanel()}>
          <PanelRight />
        </IconButton>
      </Tooltip>
    </header>
  );
}
```
The drag area is the header itself (`app-drag`). Every control opts out with `app-no-drag`. The 80px inset leaves room for the traffic lights at 16,19.

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/shell src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/shell
git commit -m "feat(shell): 52px top bar and responsive app shell"
```

---

### Task 14: Project strip with drag between windows

**Files:**
- Create: `src/shell/drag.ts`, `src/shell/ProjectStrip.tsx`
- Test: `src/shell/drag.test.ts`, `src/shell/ProjectStrip.test.tsx`

**Interfaces:**
- Consumes: `preload().moveProject`, `useIdx`, `useActions`, `useClient`, `isProjectBusy`, `DropdownMenu`, `StatusGlyph`.
- Produces: `PROJECT_MIME = 'application/x-idx-project'`, `classifyDragEnd(e, windowRect): 'new-window'|'none'`, `indexFromPointer(clientX, rects): number`, `ProjectStrip()`.

- [ ] **Step 1: Write the failing tests**

`src/shell/drag.test.ts`:
```ts
import { expect, it } from 'vitest';
import { classifyDragEnd, indexFromPointer } from './drag';

const win = { x: 100, y: 100, width: 800, height: 600 };
it('a drop outside every window with no drop target makes a new window', () => {
  expect(classifyDragEnd({ dropEffect: 'none', screenX: 50, screenY: 50 }, win)).toBe('new-window');
  expect(classifyDragEnd({ dropEffect: 'none', screenX: 300, screenY: 300 }, win)).toBe('none');
  expect(classifyDragEnd({ dropEffect: 'move', screenX: 50, screenY: 50 }, win)).toBe('none');
});
it('finds the insertion index from tab midpoints', () => {
  const rects = [{ left: 0, width: 100 }, { left: 100, width: 100 }, { left: 200, width: 100 }];
  expect(indexFromPointer(10, rects)).toBe(0);
  expect(indexFromPointer(160, rects)).toBe(2);
  expect(indexFromPointer(999, rects)).toBe(3);
});
```
`src/shell/ProjectStrip.test.tsx`:
```tsx
import { fireEvent, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectStrip } from './ProjectStrip';

const state = {
  windowProjectIds: ['p1', 'p2'],
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', name: 'idx' }), p2: makeProject({ id: 'p2', name: 'sandbox-7' }) },
  sessions: { s: makeSession({ id: 's', projectId: 'p2', status: 'working' as const }) },
};

it('renders project tabs with active state and a busy glyph', () => {
  renderWithIdx(<ProjectStrip />, { state });
  expect(screen.getByRole('tablist', { name: 'Projects' })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: /idx/ })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('img', { name: 'Working' })).toBeInTheDocument();
});
it('switches project on click', async () => {
  const { user, client } = renderWithIdx(<ProjectStrip />, { state });
  await user.click(screen.getByRole('tab', { name: /sandbox-7/ }));
  expect(client.calls.some((c) => c.method === 'project.open')).toBe(true);
});
it('drag out of the window calls moveProject(new-window)', () => {
  renderWithIdx(<ProjectStrip />, { state });
  const tab = screen.getByRole('tab', { name: /sandbox-7/ });
  const dt = { setData() {}, getData: () => 'p2', types: ['application/x-idx-project'], effectAllowed: '', dropEffect: 'none' };
  fireEvent.dragStart(tab, { dataTransfer: dt });
  fireEvent.dragEnd(tab, { dataTransfer: dt, screenX: -500, screenY: -500 });
  expect(window.idx.moveProject).toHaveBeenCalledWith('p2', { kind: 'new-window', screenX: -500, screenY: -500 });
});
it('drop from another window moves the project here', () => {
  renderWithIdx(<ProjectStrip />, { state });
  const strip = screen.getByRole('tablist', { name: 'Projects' });
  const dt = { getData: () => 'p9', types: ['application/x-idx-project'], dropEffect: '' };
  fireEvent.dragOver(strip, { dataTransfer: dt, clientX: 5 });
  fireEvent.drop(strip, { dataTransfer: dt, clientX: 5 });
  expect(window.idx.moveProject).toHaveBeenCalledWith('p9', { kind: 'window', windowId: 'w1', index: 0 });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/shell/drag src/shell/ProjectStrip`
Expected: FAIL with "Failed to resolve import './drag'"

- [ ] **Step 3: Implement**

`src/shell/drag.ts`:
```ts
export const PROJECT_MIME = 'application/x-idx-project';

export function classifyDragEnd(
  e: { dropEffect: string; screenX: number; screenY: number },
  win: { x: number; y: number; width: number; height: number },
): 'new-window' | 'none' {
  if (e.dropEffect !== 'none') return 'none';
  const inside = e.screenX >= win.x && e.screenX <= win.x + win.width && e.screenY >= win.y && e.screenY <= win.y + win.height;
  return inside ? 'none' : 'new-window';
}

export function indexFromPointer(clientX: number, rects: readonly { left: number; width: number }[]): number {
  const i = rects.findIndex((r) => clientX < r.left + r.width / 2);
  return i === -1 ? rects.length : i;
}
```
`src/shell/ProjectStrip.tsx`:
```tsx
import { AppWindow, ExternalLink, Plus } from 'lucide-react';
import { type DragEvent, useRef, useState } from 'react';
import { preload } from '../host/preload';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx } from '../store/context';
import { isProjectBusy } from '../store/selectors';
import { DropdownMenu, IconButton, type MenuEntry, StatusGlyph } from '../ui';
import { classifyDragEnd, indexFromPointer, PROJECT_MIME } from './drag';

export function ProjectStrip() {
  const ids = useIdx((s) => s.windowProjectIds);
  const projects = useIdx((s) => s.projects);
  const activeId = useIdx((s) => s.activeProjectId);
  const windowId = useIdx((s) => s.windowId);
  const busy = useIdx((s) => ids.map((id) => isProjectBusy(s, id)).join(','));
  const actions = useActions();
  const client = useClient();
  const tabs = useRef<Record<string, HTMLElement | null>>({});
  const menuAnchor = useRef<HTMLElement | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [windows, setWindows] = useState<{ id: string; label: string }[]>([]);
  const busyList = busy.split(',');

  const onDrop = (e: DragEvent) => {
    const id = e.dataTransfer.getData(PROJECT_MIME);
    if (!id) return;
    e.preventDefault();
    const rects = ids.map((pid) => tabs.current[pid]?.getBoundingClientRect() ?? { left: 0, width: 0 });
    void preload().moveProject(id, { kind: 'window', windowId, index: indexFromPointer(e.clientX, rects) });
  };

  const openMenu = async (projectId: string, el: HTMLElement) => {
    menuAnchor.current = el;
    setMenuFor(projectId);
    const list = await client.call('window.list', {}).catch(() => []);
    setWindows(list.filter((w) => w.id !== windowId).map((w, i) => ({ id: w.id, label: `Window ${i + 2}` })));
  };
  const entries: MenuEntry[] = menuFor
    ? [
        { kind: 'item', id: 'new', label: 'Move to new window', icon: ExternalLink,
          onSelect: () => void preload().moveProject(menuFor, { kind: 'new-window', screenX: window.screenX + 40, screenY: window.screenY + 40 }) },
        ...windows.map((w): MenuEntry => ({ kind: 'item', id: w.id, label: `Move to ${w.label}`, icon: AppWindow,
          onSelect: () => void preload().moveProject(menuFor, { kind: 'window', windowId: w.id, index: Number.MAX_SAFE_INTEGER }) })),
      ]
    : [];

  return (
    <div className="flex items-center gap-1">
      <div
        role="tablist"
        aria-label="Projects"
        className="app-no-drag flex min-w-0 items-center gap-1 overflow-x-auto"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(PROJECT_MIME)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }
        }}
        onDrop={onDrop}
      >
        {ids.map((id, i) => {
          const p = projects[id];
          if (!p) return null;
          const b = busyList[i];
          return (
            <button
              key={id}
              ref={(el) => { tabs.current[id] = el; }}
              type="button"
              role="tab"
              aria-selected={id === activeId}
              draggable
              onClick={() => void actions.openProject(id)}
              onContextMenu={(e) => { e.preventDefault(); void openMenu(id, e.currentTarget); }}
              onDragStart={(e) => {
                e.dataTransfer.setData(PROJECT_MIME, id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={(e) => {
                const where = classifyDragEnd(
                  { dropEffect: e.dataTransfer.dropEffect, screenX: e.screenX, screenY: e.screenY },
                  { x: window.screenX, y: window.screenY, width: window.outerWidth, height: window.outerHeight },
                );
                if (where === 'new-window') void preload().moveProject(id, { kind: 'new-window', screenX: e.screenX, screenY: e.screenY });
              }}
              className={cn(
                'inline-flex h-control-sm max-w-sidebar items-center gap-1.5 rounded-control px-2.5 text-sm font-medium transition-quick',
                id === activeId ? 'bg-hover text-foreground' : 'text-muted-foreground hover:bg-hover hover:text-foreground',
              )}
            >
              <span className="truncate">{p.name}</span>
              {b === 'needs_you' ? <StatusGlyph kind="approval" label="Needs you" /> : null}
              {b === 'working' ? <StatusGlyph kind="working" label="Working" /> : null}
            </button>
          );
        })}
      </div>
      <IconButton label="Open a project" size="sm" variant="ghost-muted" className="app-no-drag" onClick={() => actions.setPaletteOpen(true)}>
        <Plus />
      </IconButton>
      <DropdownMenu label="Project tab" entries={entries} anchorRef={menuAnchor} open={menuFor !== null} onOpenChange={(o) => !o && setMenuFor(null)} />
    </div>
  );
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @idx/renderer test src/shell src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/shell
git commit -m "feat(shell): project strip with cross-window drag and move menu"
```

---

### Task 15: Sidebar with grouped sessions

**Files:**
- Create: `src/sidebar/status.ts`, `src/sidebar/SessionRow.tsx`, `src/sidebar/SessionGroup.tsx`, `src/sidebar/Sidebar.tsx`
- Test: `src/sidebar/Sidebar.test.tsx`

**Interfaces:**
- Consumes: `groupSessions`, `projectSessions`, `loadSessions`, `useNow`, `formatAge`, `RENDERER.settleAfterMs`, primitives.
- Produces:
  - `glyphFor(status): {kind: GlyphKind; label: string}`
  - `SessionRow({session, active, slim?, now, onSelect})`
  - `SessionGroup({label, sessions, defaultOpen?, slim?, activeId, now, onSelect})`
  - `Sidebar({rail?})`

- [ ] **Step 1: Write the failing test**

```tsx
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Sidebar } from './Sidebar';

const base = { activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1', name: 'idx' }) } };

describe('Sidebar states', () => {
  it('loading', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, sessionsLoad: { p1: { status: 'loading', error: null } } } });
    expect(screen.getByRole('status', { name: 'Loading sessions' })).toBeInTheDocument();
  });
  it('error with retry', async () => {
    const client = createFakeHost();
    const { user } = renderWithIdx(<Sidebar />, { client, state: { ...base, sessionsLoad: { p1: { status: 'error', error: 'host gone' } } } });
    expect(screen.getByRole('alert')).toHaveTextContent('host gone');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(client.calls[0]).toEqual({ method: 'session.list', params: { projectId: 'p1' } });
  });
  it('empty', () => {
    renderWithIdx(<Sidebar />, { state: { ...base, sessionsLoad: { p1: { status: 'ready', error: null } } } });
    expect(screen.getByRole('status')).toHaveTextContent('No sessions in this project');
  });
  it('populated: groups in order, Settled collapsed, click selects', async () => {
    const now = Date.now();
    const sessions = {
      a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', status: 'needs_you', lastEventAt: now }),
      b: makeSession({ id: 'b', projectId: 'p1', title: 'Write docs', status: 'working', lastEventAt: now }),
      c: makeSession({ id: 'c', projectId: 'p1', title: 'Old spike', status: 'done', lastEventAt: now - 3 * 86_400_000 }),
    };
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...base, sessions, sessionsLoad: { p1: { status: 'ready', error: null } } } });
    const headers = screen.getAllByRole('button', { expanded: true }).map((b) => b.textContent);
    expect(headers).toEqual(['Needs you (1)', 'Working (1)']);
    const settled = screen.getByRole('button', { name: 'Settled (1)' });
    expect(settled).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Old spike')).toBeNull();
    await user.click(settled);
    expect(screen.getByText('Old spike')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Fix login/ }));
    expect(store.getState().activeSessionByProject.p1).toBe('a');
    expect(screen.getByRole('button', { name: /Fix login/ })).toHaveAttribute('aria-current', 'true');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/sidebar/Sidebar`
Expected: FAIL with "Failed to resolve import './Sidebar'"

- [ ] **Step 3: Implement**

`src/sidebar/status.ts`:
```ts
import type { Session } from '@idx/protocol';
import type { GlyphKind } from '../ui';

export function glyphFor(status: Session['status']): { kind: GlyphKind; label: string } {
  switch (status) {
    case 'needs_you': return { kind: 'approval', label: 'Needs you' };
    case 'working': return { kind: 'working', label: 'Working' };
    case 'error': return { kind: 'error', label: 'Error' };
    case 'done': return { kind: 'done', label: 'Done' };
    default: return { kind: 'idle', label: 'Idle' };
  }
}
```
`src/sidebar/SessionRow.tsx`:
```tsx
import type { Session } from '@idx/protocol';
import { Pin } from 'lucide-react';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { StatusGlyph } from '../ui';
import { glyphFor } from './status';

export function SessionRow({ session, active, slim = false, now, onSelect }: { session: Session; active: boolean; slim?: boolean; now: number; onSelect: () => void }) {
  const g = glyphFor(session.status);
  return (
    <button
      type="button"
      aria-current={active || undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full flex-col justify-center gap-0.5 rounded-md px-2.5 text-left transition-quick',
        slim ? 'h-row-slim' : 'h-session-card',
        active ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover',
      )}
    >
      {slim ? null : (
        <span className="flex items-center gap-1.5 text-xs text-sidebar-muted-foreground">
          <StatusGlyph kind={g.kind} label={g.label} />
          <span className="truncate">{session.model ?? 'default model'}</span>
          <span className="ml-auto flex items-center gap-1 tabular-nums">
            {session.pinned ? <Pin aria-label="Pinned" className="size-icon-status" /> : null}
            {formatAge(now - session.lastEventAt)}
          </span>
        </span>
      )}
      <span className={cn('truncate text-sm font-medium', slim ? 'text-sidebar-muted-foreground' : 'text-sidebar-foreground/90')}>
        {session.title}
      </span>
      {slim ? null : <span className="truncate text-xs text-sidebar-muted-foreground/80">{session.permissionMode ?? 'ask'} · {session.kind}</span>}
    </button>
  );
}
```
`src/sidebar/SessionGroup.tsx`:
```tsx
import type { Session } from '@idx/protocol';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { SessionRow } from './SessionRow';

export interface SessionGroupProps {
  label: string;
  sessions: Session[];
  defaultOpen?: boolean;
  slim?: boolean;
  activeId: string | null;
  now: number;
  onSelect: (id: string) => void;
}
export function SessionGroup({ label, sessions, defaultOpen = true, slim = false, activeId, now, onSelect }: SessionGroupProps) {
  const [open, setOpen] = useState(defaultOpen);
  if (sessions.length === 0) return null;
  return (
    <section className="flex flex-col gap-0.5">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex h-control items-center gap-2 px-2 text-xs font-medium text-sidebar-muted-foreground/60 hover:text-sidebar-muted-foreground">
        <span>{`${label} (${sessions.length})`}</span>
        <span aria-hidden className="h-px flex-1 bg-sidebar-border" />
        <ChevronDown aria-hidden className={cn('size-icon-status transition-quick', !open && '-rotate-90')} />
      </button>
      {open ? sessions.map((s) => <SessionRow key={s.id} session={s} slim={slim} now={now} active={s.id === activeId} onSelect={() => onSelect(s.id)} />) : null}
    </section>
  );
}
```
Note: the header's accessible name is its text content, "Settled (1)". The decorative spans are `aria-hidden`.

`src/sidebar/Sidebar.tsx`:
```tsx
import { RENDERER } from '@idx/protocol/config';
import { MessageSquareDashed, Settings, SquarePen } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { useNow } from '../lib/useNow';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadSessions } from '../store/hydrate';
import { groupSessions, projectSessions } from '../store/selectors';
import { AsyncBoundary, EmptyState, IconButton, SkeletonList, Tooltip } from '../ui';
import { SessionGroup } from './SessionGroup';

export function Sidebar({ rail }: { rail?: ReactNode }) {
  const projectId = useIdx((s) => s.activeProjectId);
  const project = useIdx((s) => (projectId ? s.projects[projectId] : undefined));
  const sessions = useIdx((s) => s.sessions);
  const load = useIdx((s) => (projectId ? s.sessionsLoad[projectId] : undefined));
  const activeId = useIdx((s) => (projectId ? s.activeSessionByProject[projectId] ?? null : null));
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  const now = useNow(RENDERER.clockTickMs * 30);
  const groups = useMemo(
    () => groupSessions(projectId ? projectSessions(sessions, projectId) : [], now, RENDERER.settleAfterMs),
    [sessions, projectId, now],
  );
  const total = groups.needsYou.length + groups.working.length + groups.idle.length + groups.settled.length;
  const select = (id: string) => projectId && actions.selectSession(projectId, id);
  return (
    <nav aria-label="Sessions" className="surface-grain flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      <div className="flex h-control items-center gap-2 px-3 pt-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{project?.name ?? 'No project'}</span>
        <Tooltip label="New session" keys="mod+t">
          <IconButton label="New session" size="sm" variant="ghost-muted" disabled={!projectId} onClick={() => void actions.newSession()}>
            <SquarePen />
          </IconButton>
        </Tooltip>
      </div>
      {rail}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {projectId ? (
          <AsyncBoundary
            status={load?.status ?? 'idle'}
            error={load?.error}
            isEmpty={total === 0}
            onRetry={() => void loadSessions(client, store, projectId)}
            errorTitle="Sessions didn't load"
            skeleton={<SkeletonList rows={4} label="Loading sessions" />}
            empty={<EmptyState compact icon={MessageSquareDashed} title="No sessions in this project" description="Type in the composer or press ⌘T." />}
          >
            <div className="flex flex-col gap-2">
              <SessionGroup label="Needs you" sessions={groups.needsYou} activeId={activeId} now={now} onSelect={select} />
              <SessionGroup label="Working" sessions={groups.working} activeId={activeId} now={now} onSelect={select} />
              <SessionGroup label="Idle" sessions={groups.idle} activeId={activeId} now={now} onSelect={select} />
              <SessionGroup label="Settled" sessions={groups.settled} defaultOpen={false} slim activeId={activeId} now={now} onSelect={select} />
            </div>
          </AsyncBoundary>
        ) : (
          <EmptyState compact icon={MessageSquareDashed} title="Open a project to see its sessions" />
        )}
      </div>
      <footer className="flex h-control items-center px-2 pb-2">
        <Tooltip label="Settings" keys="mod+,">
          <IconButton label="Settings" size="sm" variant="ghost-muted" onClick={() => actions.openSettings()}><Settings /></IconButton>
        </Tooltip>
      </footer>
    </nav>
  );
}
```

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/sidebar src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/sidebar
git commit -m "feat(sidebar): session groups with 78px cards and all list states"
```

---

### Task 16: Needs-you rail

**Files:**
- Create: `src/sidebar/NeedsYouRail.tsx`
- Test: `src/sidebar/NeedsYouRail.test.tsx`

**Interfaces:**
- Consumes: `orderAttention`, `useNow`, `formatAge`, `useActions`.
- Produces: `NeedsYouRail()`, a cross-project list where each row shows a glyph, a summary and the waiting time. `⌘⇧U` is wired in Task 29 to `actions.jumpToNextAttention`.

- [ ] **Step 1: Write the failing test**

```tsx
import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NeedsYouRail } from './NeedsYouRail';

it('shows a quiet empty state', () => {
  renderWithIdx(<NeedsYouRail />);
  expect(screen.getByRole('region', { name: 'Waiting on you' })).toHaveTextContent('Nothing is waiting on you');
});

it('lists attention across projects, urgent first, and jumps on click', async () => {
  const now = Date.now();
  const { user, store, client } = renderWithIdx(<NeedsYouRail />, {
    state: {
      activeProjectId: 'p1',
      projects: { p1: makeProject({ id: 'p1', name: 'idx' }), p2: makeProject({ id: 'p2', name: 'site' }) },
      sessions: { s2: makeSession({ id: 's2', projectId: 'p2', title: 'Deploy preview' }) },
      attention: [
        { ...makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'done', since: now - 60_000 }) },
        { ...makeAttention({ sessionId: 's2', projectId: 'p2', kind: 'permission', since: now - 5 * 60_000 }), summary: 'Run pnpm deploy?' },
      ],
    },
  });
  const rows = screen.getAllByRole('button');
  expect(rows[0]).toHaveTextContent('Run pnpm deploy?');
  expect(rows[0]).toHaveTextContent('site');
  expect(rows[0]).toHaveTextContent('5m');
  expect(screen.getByRole('img', { name: 'Permission request' })).toBeInTheDocument();
  await user.click(rows[0]!);
  expect(store.getState().activeProjectId).toBe('p2');
  expect(store.getState().activeSessionByProject.p2).toBe('s2');
  expect(client.calls.some((c) => c.method === 'project.open')).toBe(true);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/sidebar/NeedsYouRail`
Expected: FAIL with "Failed to resolve import './NeedsYouRail'"

- [ ] **Step 3: Implement**

```tsx
import { RENDERER } from '@idx/protocol/config';
import { useMemo } from 'react';
import type { AttentionItem } from '../host/rpc';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useActions, useIdx } from '../store/context';
import { orderAttention } from '../store/selectors';
import { Badge, type GlyphKind, StatusGlyph } from '../ui';

const GLYPH: Record<AttentionItem['kind'], { kind: GlyphKind; label: string; fallback: string }> = {
  permission: { kind: 'approval', label: 'Permission request', fallback: 'Waiting for permission' },
  question: { kind: 'input', label: 'Question', fallback: 'Asked you a question' },
  error: { kind: 'error', label: 'Error', fallback: 'Stopped with an error' },
  done: { kind: 'done', label: 'Finished', fallback: 'Finished' },
};

export function NeedsYouRail() {
  const attention = useIdx((s) => s.attention);
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const actions = useActions();
  const now = useNow(RENDERER.clockTickMs * 30);
  const items = useMemo(() => orderAttention(attention), [attention]);
  const open = async (a: AttentionItem) => {
    await actions.openProject(a.projectId);
    actions.selectSession(a.projectId, a.sessionId);
  };
  return (
    <section aria-label="Waiting on you" className="mx-2 mt-2 flex flex-col gap-0.5 border-b border-sidebar-border pb-2">
      <div className="flex h-control-sm items-center gap-2 px-2 text-xs font-medium text-sidebar-muted-foreground/60">
        <span className="flex-1">Waiting on you</span>
        {items.length > 0 ? <Badge tone="warning">{items.length}</Badge> : null}
      </div>
      {items.length === 0 ? (
        <p className="px-2 pb-1 text-xs text-sidebar-muted-foreground/70">Nothing is waiting on you</p>
      ) : (
        items.map((a) => {
          const g = GLYPH[a.kind];
          return (
            <button key={`${a.sessionId}-${a.kind}`} type="button" onClick={() => void open(a)}
              className="flex h-row-slim items-center gap-2 rounded-md px-2 text-left transition-quick hover:bg-sidebar-row-hover">
              <StatusGlyph kind={g.kind} label={g.label} />
              <span className="min-w-0 flex-1 truncate text-sm text-sidebar-foreground/90">
                {a.summary ?? sessions[a.sessionId]?.title ?? g.fallback}
                <span className="text-sidebar-muted-foreground"> · {projects[a.projectId]?.name ?? 'project'}</span>
              </span>
              <span className="text-xs tabular-nums text-sidebar-muted-foreground">{formatAge(now - a.since)}</span>
            </button>
          );
        })
      )}
    </section>
  );
}
```

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/sidebar src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/sidebar/NeedsYouRail.tsx apps/renderer/src/sidebar/NeedsYouRail.test.tsx
git commit -m "feat(sidebar): cross-project needs-you rail"
```

---

### Task 17: Markdown and highlighted code blocks

**Files:**
- Create: `src/chat/CodeBlock.tsx`, `src/chat/Markdown.tsx`
- Test: `src/chat/Markdown.test.tsx`

**Interfaces:**
- Produces: `CodeBlock({code, lang?, lineNumbers?})` (renders a dark well in both themes, uses the shiki css-variables theme, falls back to plain text) and `Markdown({text})`.

- [ ] **Step 1: Write the failing test**

```tsx
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'idx' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code><span class="line">${code}</span></code></pre>`),
}));
const { Markdown } = await import('./Markdown');

it('renders prose, inline code and highlighted blocks', async () => {
  render(<Markdown text={'## Plan\n\n- add `farewell()`\n\n```js\nconst a = 1\n```'} />);
  expect(screen.getByRole('heading', { level: 2, name: 'Plan' })).toBeInTheDocument();
  expect(screen.getByText('farewell()').tagName).toBe('CODE');
  const block = screen.getByTestId('code-block');
  expect(block).toHaveTextContent('js');
  await waitFor(() => expect(block.querySelector('.shiki')).not.toBeNull());
});

it('opens links externally', async () => {
  render(<Markdown text="[docs](https://example.com)" />);
  await userEvent.click(screen.getByRole('link', { name: 'docs' }));
  expect(window.idx.openExternal).toHaveBeenCalledWith('https://example.com');
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/chat/Markdown`
Expected: FAIL with "Failed to resolve import './Markdown'"

- [ ] **Step 3: Implement**

`src/chat/CodeBlock.tsx`:
```tsx
import { Check, Copy } from 'lucide-react';
import { codeToHtml, createCssVariablesTheme } from 'shiki';
import { useEffect, useState } from 'react';
import { IconButton } from '../ui';

const theme = createCssVariablesTheme({ name: 'idx', variablePrefix: '--shiki-', fontStyle: true });

export function CodeBlock({ code, lang, lineNumbers = false }: { code: string; lang?: string | undefined; lineNumbers?: boolean }) {
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    codeToHtml(code, { lang: lang ?? 'text', theme }).then(
      (h) => live && setHtml(h),
      () => live && setHtml(null),
    );
    return () => { live = false; };
  }, [code, lang]);
  return (
    <div data-testid="code-block" className="my-3 overflow-hidden rounded-code border border-well-border bg-well text-well-foreground">
      <div className="flex h-control-xs items-center justify-between pl-3 pr-1 text-2xs text-well-muted">
        <span>{lang ?? 'text'}</span>
        <IconButton label={copied ? 'Copied' : 'Copy code'} size="xs" variant="ghost-muted"
          onClick={() => { void navigator.clipboard?.writeText(code); setCopied(true); }}>
          {copied ? <Check /> : <Copy />}
        </IconButton>
      </div>
      {html ? (
        <div className="code-html overflow-x-auto px-3 pb-3 font-mono text-code" data-line-numbers={lineNumbers || undefined}
          dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="overflow-x-auto px-3 pb-3 font-mono text-code"><code>{code}</code></pre>
      )}
    </div>
  );
}
```
`src/chat/Markdown.tsx`:
```tsx
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { preload } from '../host/preload';
import { CodeBlock } from './CodeBlock';

const components: Components = {
  pre: ({ children }) => <>{children}</>,
  code({ className, children }) {
    const lang = /language-([\w+-]+)/.exec(className ?? '')?.[1];
    const text = String(children).replace(/\n$/, '');
    if (lang || text.includes('\n')) return <CodeBlock code={text} lang={lang} />;
    return <code className="rounded-sm border border-border bg-hover px-1 py-px font-mono text-code-inline">{children}</code>;
  },
  a: ({ href, children }) => (
    <a href={href} className="text-primary underline-offset-2 hover:underline"
      onClick={(e) => { e.preventDefault(); if (href) void preload().openExternal(href); }}>
      {children}
    </a>
  ),
};

export function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-idx text-foreground">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown>
    </div>
  );
}
```

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/chat src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/chat
git commit -m "feat(chat): markdown prose and dark-well code blocks via shiki css variables"
```

---

### Task 18: Transcript (timeline fold, worked rows, files-changed card, streaming)

**Files:**
- Create: `src/chat/timeline.ts`, `src/chat/tools.ts`, `src/chat/WorkRow.tsx`, `src/chat/FilesChangedCard.tsx`, `src/chat/Transcript.tsx`
- Test: `src/chat/timeline.test.ts`, `src/chat/Transcript.test.tsx`

**Interfaces:**
- Consumes: `Markdown`, `loadMessages`, `usePrefs.chatWidth`, `useNow`, `formatDuration`.
- Produces:
  - `ToolCall`, `WorkEntry`, `TimelineItem`, `ChangedFile`, `buildTimeline(messages, working): TimelineItem[]`
  - `toolSummary(name, input): string`, `toolIcon(name): LucideIcon`
  - `WorkRow({item, now})`, `FilesChangedCard({sessionId, messageId, files})`
  - `Transcript({sessionId})`, which renders `role="log"`. Task 19 adds the permission cards.

- [ ] **Step 1: Write the failing tests**

`src/chat/timeline.test.ts`:
```ts
import type { Part } from '@idx/protocol';
import { expect, it } from 'vitest';
import { makeMessage, textPart } from '../test/fixtures';
import { buildTimeline } from './timeline';

const tool = (id: string): Part => ({ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } });
const result = (id: string): Part => ({ type: 'tool_result', id, output: 'a.txt', isError: false });

it('folds tool calls, thinking and interim notes into one work item before the final prose', () => {
  const items = buildTimeline([
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('add farewell'), { type: 'image', path: '/s.png' }], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'thinking', text: 'hmm' }, textPart('Looking.'), tool('t1')], ts: 2 }),
    makeMessage({ id: 'r1', role: 'user', parts: [result('t1')], ts: 3 }),
    makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('Done.'), { type: 'worked', durationMs: 192_000, toolCount: 1 }, { type: 'files_changed', files: [{ path: 'greet.js', add: 4, del: 0 }] }], ts: 4 }),
  ], false);
  expect(items.map((i) => i.kind)).toEqual(['user', 'work', 'text', 'files']);
  const user = items[0]!;
  expect(user.kind === 'user' && user.images).toEqual(['/s.png']);
  const work = items[1]!;
  if (work.kind !== 'work') throw new Error('expected work');
  expect(work.durationMs).toBe(192_000);
  expect(work.entries.map((e) => e.kind)).toEqual(['thinking', 'note', 'tool']);
  const call = work.entries[2]!;
  expect(call.kind === 'tool' && call.call.output).toBe('a.txt');
});

it('marks a live turn and its trailing text as streaming', () => {
  const items = buildTimeline([
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 10 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [textPart('Partial ans')], ts: 11 }),
  ], true);
  expect(items.map((i) => i.kind)).toEqual(['user', 'work', 'text']);
  const w = items[1]!;
  expect(w.kind === 'work' && w.live && w.startedAt).toBe(10);
  const t = items[2]!;
  expect(t.kind === 'text' && t.streaming).toBe(true);
});
```
`src/chat/Transcript.test.tsx`:
```tsx
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

const session = makeSession({ id: 's1', projectId: 'p1', status: 'idle' });
const base = { activeProjectId: 'p1', sessions: { s1: session } };

describe('Transcript', () => {
  it('no session selected', () => {
    renderWithIdx(<Transcript sessionId={null} />, { state: base });
    expect(screen.getByRole('status')).toHaveTextContent('Start a session');
  });
  it('loads history on mount and shows loading', () => {
    const client = createFakeHost({ 'session.messages': () => new Promise(() => {}) });
    renderWithIdx(<Transcript sessionId="s1" />, { client, state: base });
    expect(client.calls[0]).toEqual({ method: 'session.messages', params: { sessionId: 's1' } });
    expect(screen.getByRole('status', { name: 'Loading transcript' })).toBeInTheDocument();
  });
  it('error offers retry', async () => {
    const { user, client } = renderWithIdx(<Transcript sessionId="s1" />, {
      state: { ...base, messagesLoad: { s1: { status: 'error', error: 'resume failed' } } },
    });
    expect(screen.getByRole('alert')).toHaveTextContent('resume failed');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(client.calls.at(-1)?.method).toBe('session.messages');
  });
  it('empty session', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: { ...base, messages: { s1: [] }, messagesLoad: { s1: { status: 'ready', error: null } } } });
    expect(screen.getByRole('status')).toHaveTextContent('No messages yet');
  });
  it('populated: bubble, folded work, prose, changed files → Open diff', async () => {
    const messages = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('add farewell')], ts: 1 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id: 't', name: 'Edit', input: { file_path: 'greet.js' } }], ts: 2 }),
      makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('Added it.'), { type: 'worked', durationMs: 11_000, toolCount: 1 }, { type: 'files_changed', files: [{ path: 'greet.js', add: 4, del: 0 }] }], ts: 3 }),
    ];
    const { user, store } = renderWithIdx(<Transcript sessionId="s1" />, {
      state: { ...base, messages: { s1: messages }, messagesLoad: { s1: { status: 'ready', error: null } } },
    });
    expect(screen.getByRole('log', { name: 'Transcript' })).toBeInTheDocument();
    expect(screen.getByText('add farewell').closest('[data-bubble]')).not.toBeNull();
    const fold = screen.getByRole('button', { name: /Worked for 11s/ });
    expect(fold).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('greet.js', { selector: '[data-tool-summary]' })).toBeNull();
    await user.click(fold);
    expect(screen.getByText('greet.js', { selector: '[data-tool-summary]' })).toBeInTheDocument();
    expect(screen.getByText('Added it.')).toBeInTheDocument();
    expect(screen.getByText('1 changed file')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open diff' }));
    expect(store.getState().diffTarget).toEqual({ sessionId: 's1', messageId: 'a2' });
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/chat/timeline src/chat/Transcript`
Expected: FAIL with "Failed to resolve import './timeline'"

- [ ] **Step 3: Implement**

`src/chat/timeline.ts`:
```ts
import type { Message, Part } from '@idx/protocol';

export interface ChangedFile { path: string; add: number; del: number }
export interface ToolCall { id: string; name: string; input: unknown; output: string | null; isError: boolean }
export type WorkEntry = { kind: 'tool'; call: ToolCall } | { kind: 'thinking'; text: string } | { kind: 'note'; text: string };
export type TimelineItem =
  | { kind: 'user'; id: string; text: string; images: string[] }
  | { kind: 'work'; id: string; durationMs: number | null; startedAt: number; entries: WorkEntry[]; live: boolean }
  | { kind: 'text'; id: string; text: string; streaming: boolean }
  | { kind: 'files'; id: string; messageId: string; files: ChangedFile[] };

interface Turn { startedAt: number; parts: { part: Part; messageId: string }[] }
const isWork = (p: Part) => p.type === 'tool_use' || p.type === 'tool_result' || p.type === 'thinking';
const stringify = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
const isPrompt = (m: Message) => m.role === 'user' && !m.parts.some((p) => p.type === 'tool_result');

function foldTurn(turn: Turn, live: boolean): TimelineItem[] {
  const { parts } = turn;
  let lastWork = -1;
  parts.forEach((p, i) => { if (isWork(p.part)) lastWork = i; });
  const items: TimelineItem[] = [];
  if (lastWork >= 0 || live) {
    const entries: WorkEntry[] = [];
    const calls = new Map<string, ToolCall>();
    for (const { part } of parts.slice(0, lastWork + 1)) {
      if (part.type === 'tool_use') {
        const call: ToolCall = { id: part.id, name: part.name, input: part.input, output: null, isError: false };
        calls.set(part.id, call);
        entries.push({ kind: 'tool', call });
      } else if (part.type === 'tool_result') {
        const c = calls.get(part.id);
        if (c) { c.output = stringify(part.output); c.isError = part.isError; }
      } else if (part.type === 'thinking') entries.push({ kind: 'thinking', text: part.text });
      else if (part.type === 'text' && part.text.trim()) entries.push({ kind: 'note', text: part.text });
    }
    const worked = parts.find((p) => p.part.type === 'worked')?.part;
    items.push({
      kind: 'work',
      id: `work-${parts[0]?.messageId ?? turn.startedAt}`,
      durationMs: worked?.type === 'worked' ? worked.durationMs : null,
      startedAt: turn.startedAt,
      entries,
      live,
    });
  }
  parts.slice(lastWork + 1).forEach(({ part, messageId }, i) => {
    if (part.type === 'text' && part.text.trim()) items.push({ kind: 'text', id: `${messageId}-${i}`, text: part.text, streaming: false });
    if (part.type === 'files_changed') items.push({ kind: 'files', id: `${messageId}-files`, messageId, files: part.files });
  });
  const last = items.at(-1);
  if (live && last?.kind === 'text') last.streaming = true;
  return items;
}

export function buildTimeline(messages: readonly Message[], working: boolean): TimelineItem[] {
  const out: TimelineItem[] = [];
  let turn: Turn | null = null;
  for (const m of messages) {
    if (isPrompt(m)) {
      if (turn) out.push(...foldTurn(turn, false));
      out.push({
        kind: 'user',
        id: m.id,
        text: m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'),
        images: m.parts.flatMap((p) => (p.type === 'image' ? [p.path] : [])),
      });
      turn = { startedAt: m.ts, parts: [] };
    } else {
      turn ??= { startedAt: m.ts, parts: [] };
      for (const part of m.parts) turn.parts.push({ part, messageId: m.id });
    }
  }
  if (turn) out.push(...foldTurn(turn, working));
  return out;
}
```
`src/chat/tools.ts`:
```ts
import { FilePen, FileSearch, Globe, type LucideIcon, SquareTerminal, Wrench } from 'lucide-react';

const field = (input: unknown, key: string): string | null => {
  if (input && typeof input === 'object' && key in input) {
    const v = (input as Record<string, unknown>)[key];
    return typeof v === 'string' ? v : null;
  }
  return null;
};

export function toolSummary(name: string, input: unknown): string {
  const byTool: Record<string, string> = { Bash: 'command', Read: 'file_path', Edit: 'file_path', Write: 'file_path', MultiEdit: 'file_path', Grep: 'pattern', Glob: 'pattern', WebFetch: 'url', WebSearch: 'query' };
  const key = byTool[name];
  return (key ? field(input, key) : null) ?? JSON.stringify(input ?? {}).slice(0, 160);
}

export function toolIcon(name: string): LucideIcon {
  if (name === 'Bash') return SquareTerminal;
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(name)) return FilePen;
  if (['Read', 'Grep', 'Glob'].includes(name)) return FileSearch;
  if (name.startsWith('Web')) return Globe;
  return Wrench;
}
```
`src/chat/WorkRow.tsx`:
```tsx
import { Brain, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { formatDuration } from '../lib/format';
import type { TimelineItem, WorkEntry } from './timeline';
import { toolIcon, toolSummary } from './tools';

function Entry({ entry }: { entry: WorkEntry }) {
  const [open, setOpen] = useState(false);
  if (entry.kind === 'note') return <p className="py-1 text-sm text-foreground/80">{entry.text}</p>;
  const isTool = entry.kind === 'tool';
  const Icon = isTool ? toolIcon(entry.call.name) : Brain;
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex w-full min-w-0 items-center gap-2 py-1 text-left text-sm text-foreground/80 hover:text-foreground">
        <Icon aria-hidden className="size-icon shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-medium">{isTool ? entry.call.name : 'Thinking'}</span>
        {isTool ? <span data-tool-summary className="min-w-0 truncate text-muted-foreground">{toolSummary(entry.call.name, entry.call.input)}</span> : null}
        {isTool && entry.call.isError ? <span className="text-xs text-error-foreground">failed</span> : null}
      </button>
      {open ? (
        <pre className="mb-2 max-h-composer-max overflow-auto rounded-md border border-well-border bg-well p-2 font-mono text-code-inline text-well-foreground">
          {isTool ? `${JSON.stringify(entry.call.input, null, 2)}${entry.call.output ? `\n\n${entry.call.output}` : ''}` : entry.text}
        </pre>
      ) : null}
    </div>
  );
}

export function WorkRow({ item, now }: { item: Extract<TimelineItem, { kind: 'work' }>; now: number }) {
  const [open, setOpen] = useState(false);
  const label = item.live
    ? `Working for ${formatDuration(now - item.startedAt)}`
    : item.durationMs !== null ? `Worked for ${formatDuration(item.durationMs)}` : `Worked · ${item.entries.length} steps`;
  return (
    <div className="border-b border-border/60">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} disabled={item.entries.length === 0}
        className="flex h-control w-full items-center gap-1 text-sm text-muted-foreground transition-quick hover:text-foreground">
        <span className={cn(item.live && 'animate-pulse-status')}>{label}</span>
        {item.entries.length > 0 ? <ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', open && 'rotate-90')} /> : null}
      </button>
      {open ? <div className="pb-2">{item.entries.map((e, i) => <Entry key={i} entry={e} />)}</div> : null}
    </div>
  );
}
```
`src/chat/FilesChangedCard.tsx`:
```tsx
import { FileDiff } from 'lucide-react';
import { useActions } from '../store/context';
import { Button } from '../ui';
import type { ChangedFile } from './timeline';

export function FilesChangedCard({ sessionId, messageId, files }: { sessionId: string; messageId: string; files: ChangedFile[] }) {
  const actions = useActions();
  const add = files.reduce((n, f) => n + f.add, 0);
  const del = files.reduce((n, f) => n + f.del, 0);
  return (
    <section aria-label="Changed files" className="my-3 rounded-lg bg-secondary dark:bg-input/20">
      <header className="sticky top-0 flex h-control items-center gap-2 px-3 text-xs font-medium">
        <span>{files.length === 1 ? '1 changed file' : `${files.length} changed files`}</span>
        <span className="text-success-foreground tabular-nums">+{add}</span>
        <span className="text-error-foreground tabular-nums">−{del}</span>
        <Button size="xs" variant="outline" className="ml-auto" onClick={() => actions.openDiff({ sessionId, messageId })}>
          <FileDiff /> Open diff
        </Button>
      </header>
      <ul className="px-3 pb-2">
        {files.map((f) => (
          <li key={f.path} className="flex h-control-xs items-center gap-2 font-mono text-2xs">
            <span className="min-w-0 flex-1 truncate">{f.path}</span>
            <span className="text-success-foreground tabular-nums">+{f.add}</span>
            <span className="text-error-foreground tabular-nums">−{f.del}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
```
The button's accessible name is "Open diff" because the icon is `aria-hidden` (lucide sets `aria-hidden="true"` by default).

`src/chat/Transcript.tsx`:
```tsx
import { RENDERER } from '@idx/protocol/config';
import { MessageSquareDashed, Sparkles } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { fileUrl } from '../lib/fileUrl';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { useClient, useIdx, useIdxStore } from '../store/context';
import { loadMessages } from '../store/hydrate';
import { EMPTY_MESSAGES } from '../store/store';
import { usePrefs } from '../theme/prefs';
import { AsyncBoundary, EmptyState, SkeletonList } from '../ui';
import { FilesChangedCard } from './FilesChangedCard';
import { Markdown } from './Markdown';
import { buildTimeline } from './timeline';
import { WorkRow } from './WorkRow';

const WIDTH = { normal: 'max-w-chat', wide: 'max-w-chat-wide', full: 'max-w-none' } as const;

export function Transcript({ sessionId }: { sessionId: string | null }) {
  const client = useClient();
  const store = useIdxStore();
  const project = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId] : undefined));
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const load = useIdx((s) => (sessionId ? s.messagesLoad[sessionId] : undefined));
  const working = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status === 'working' : false));
  const width = usePrefs((p) => p.chatWidth);
  const now = useNow(RENDERER.clockTickMs);
  const items = useMemo(() => buildTimeline(messages, working), [messages, working]);

  useEffect(() => {
    if (sessionId && !store.getState().messagesLoad[sessionId]) void loadMessages(client, store, sessionId);
  }, [sessionId, client, store]);

  if (!sessionId) {
    return <EmptyState icon={Sparkles} title={`Start a session in ${project?.name ?? 'this project'}`} description="Type below. ⌘T starts a fresh one." />;
  }
  return (
    <AsyncBoundary
      status={load?.status ?? 'idle'}
      error={load?.error}
      isEmpty={messages.length === 0}
      onRetry={() => void loadMessages(client, store, sessionId)}
      errorTitle="This session didn't load"
      compact={false}
      skeleton={<div className="mx-auto w-full max-w-chat px-gutter py-6"><SkeletonList rows={3} rowClassName="h-control" label="Loading transcript" /></div>}
      empty={<EmptyState icon={MessageSquareDashed} title="No messages yet" description="Your first prompt starts the conversation." />}
    >
      <div role="log" aria-label="Transcript" aria-live="polite" className={cn('mx-auto flex w-full flex-col gap-2 px-gutter py-6', WIDTH[width])}>
        <h2 className="sr-only">Transcript</h2>
        {items.map((item) => {
          switch (item.kind) {
            case 'user':
              return (
                <div key={item.id} className="flex justify-end">
                  <div data-bubble className="flex max-w-bubble-max flex-col gap-2 rounded-2xl bg-message p-3 text-sm">
                    {item.images.map((p) => <img key={p} src={fileUrl(p)} alt="Attached screenshot" className="max-h-composer-max rounded-lg" />)}
                    <p className="whitespace-pre-wrap">{item.text}</p>
                  </div>
                </div>
              );
            case 'work':
              return <WorkRow key={item.id} item={item} now={now} />;
            case 'text':
              return <div key={item.id} data-streaming={item.streaming || undefined} className="stream-in"><Markdown text={item.text} /></div>;
            case 'files':
              return <FilesChangedCard key={item.id} sessionId={sessionId} messageId={item.messageId} files={item.files} />;
          }
        })}
      </div>
    </AsyncBoundary>
  );
}
```

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/chat src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/chat
git commit -m "feat(chat): transcript with user bubbles, worked-for folds, changed-files card"
```

---

### Task 19: Inline permission card (Allow / Always / Deny, keys 1/2/3)

**Files:**
- Create: `src/chat/PermissionCard.tsx`
- Modify: `src/chat/Transcript.tsx` (render the pending permissions after the items)
- Test: `src/chat/PermissionCard.test.tsx`

**Interfaces:**
- Consumes: `actions.answerPermission`, `toolSummary`, `isEditableTarget`, `EMPTY_PERMISSIONS`.
- Produces: `PermissionCard({permission, active})`. Only the `active` card listens for keys 1, 2 and 3.

- [ ] **Step 1: Write the failing test**

```tsx
import { fireEvent, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makePermission } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { PermissionCard } from './PermissionCard';

const perm = makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'rm -rf dist' } });
const decisions = (calls: { method: string; params: unknown }[]) =>
  calls.filter((c) => c.method === 'session.answerPermission').map((c) => (c.params as { decision: string }).decision);

it('shows the tool and command and answers by click', async () => {
  const { user, client } = renderWithIdx(<PermissionCard permission={perm} active />);
  const card = screen.getByRole('group', { name: 'Permission request' });
  expect(card).toHaveTextContent('Bash');
  expect(card).toHaveTextContent('rm -rf dist');
  await user.click(screen.getByRole('button', { name: /Allow once/ }));
  expect(decisions(client.calls)).toEqual(['allow']);
});
it('answers with keys 2 and 3 but not while typing', () => {
  const { client } = renderWithIdx(<><input aria-label="other" /><PermissionCard permission={perm} active /></>);
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'other' }), { key: '3' });
  expect(decisions(client.calls)).toEqual([]);
  fireEvent.keyDown(window, { key: '2' });
  fireEvent.keyDown(window, { key: '3' });
  expect(decisions(client.calls)).toEqual(['always', 'deny']);
});
it('inactive cards ignore keys', () => {
  const { client } = renderWithIdx(<PermissionCard permission={perm} active={false} />);
  fireEvent.keyDown(window, { key: '1' });
  expect(decisions(client.calls)).toEqual([]);
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/chat/PermissionCard`
Expected: FAIL with "Failed to resolve import './PermissionCard'"

- [ ] **Step 3: Implement**

`src/chat/PermissionCard.tsx`:
```tsx
import type { Permission } from '@idx/protocol';
import { ShieldAlert } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { PermissionDecision } from '../host/rpc';
import { isEditableTarget } from '../lib/dom';
import { useActions } from '../store/context';
import { Button, Kbd } from '../ui';
import { toolSummary } from './tools';

const KEY: Record<string, PermissionDecision> = { '1': 'allow', '2': 'always', '3': 'deny' };

export function PermissionCard({ permission, active }: { permission: Permission; active: boolean }) {
  const actions = useActions();
  const allowRef = useRef<HTMLButtonElement>(null);
  const answer = (d: PermissionDecision) => void actions.answerPermission(permission.sessionId, permission.id, d);
  const answerRef = useRef(answer);
  answerRef.current = answer;

  useEffect(() => {
    if (!active) return;
    allowRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return;
      const d = KEY[e.key];
      if (d) {
        e.preventDefault();
        answerRef.current(d);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, permission.id]);

  return (
    <section role="group" aria-label="Permission request" className="my-2 rounded-xl border border-warning/30 bg-warning-surface p-3">
      <header className="flex items-center gap-2 text-sm font-medium text-warning-foreground">
        <ShieldAlert aria-hidden className="size-icon" />
        <span>Allow {permission.tool}?</span>
      </header>
      <div className="mt-2 truncate rounded-md bg-well px-3 py-2 font-mono text-code text-well-foreground">
        {toolSummary(permission.tool, permission.input)}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button ref={allowRef} size="sm" onClick={() => answer('allow')}>Allow once <Kbd keys="1" /></Button>
        <Button size="sm" variant="outline" onClick={() => answer('always')}>Always allow <Kbd keys="2" /></Button>
        <Button size="sm" variant="ghost" onClick={() => answer('deny')}>Deny <Kbd keys="3" /></Button>
      </div>
    </section>
  );
}
```
In `src/chat/Transcript.tsx`:
- Add the imports `import { EMPTY_PERMISSIONS } from '../store/store';` and `import { PermissionCard } from './PermissionCard';`.
- Add the selector `const pending = useIdx((s) => (sessionId ? s.permissions[sessionId] ?? EMPTY_PERMISSIONS : EMPTY_PERMISSIONS));`.
- Inside the `role="log"` div, after `items.map(...)`, add:
```tsx
        {pending.map((p, i) => <PermissionCard key={p.id} permission={p} active={i === 0} />)}
```
- Change `isEmpty={messages.length === 0}` to `isEmpty={messages.length === 0 && pending.length === 0}`.

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/chat src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/chat
git commit -m "feat(chat): inline permission card with 1/2/3 keyboard answers"
```

---

### Task 20: Composer core (glass slab, send, queue vs redirect, stop, history)

**Files:**
- Create: `src/composer/logic.ts`, `src/composer/Composer.tsx`
- Test: `src/composer/logic.test.ts`, `src/composer/Composer.test.tsx`

**Interfaces:**
- Consumes: `actions.send/interrupt`, store selectors, `RENDERER.historyLimit`.
- Produces:
  - `KeyIntent = 'send'|'queue'|'redirect'|'history-prev'|'history-next'|'none'`
  - `keyIntent(key, ctx): KeyIntent`
  - `HistoryState {index: number|null; draft: string}`, `HISTORY_IDLE`
  - `historyStep(state, dir, prompts, current): {state, text}`
  - `promptHistory(messages, limit): string[]`
  - `Composer()`, which exposes the internal hook points `attachments` (Task 21) and `menu` (Task 22) as the local variables named in those tasks

- [ ] **Step 1: Write the failing tests**

`src/composer/logic.test.ts`:
```ts
import { expect, it } from 'vitest';
import { makeMessage, textPart } from '../test/fixtures';
import { HISTORY_IDLE, historyStep, keyIntent, promptHistory } from './logic';

const k = (key: string, o: Partial<{ shiftKey: boolean; metaKey: boolean; isComposing: boolean }> = {}) => ({ key, shiftKey: false, metaKey: false, isComposing: false, ...o });
const ctx = (o: Partial<Parameters<typeof keyIntent>[1]> = {}) => ({ working: false, menuOpen: false, caretAtStart: false, caretAtEnd: true, empty: false, browsingHistory: false, ...o });

it('maps Enter by turn state', () => {
  expect(keyIntent(k('Enter'), ctx())).toBe('send');
  expect(keyIntent(k('Enter', { shiftKey: true }), ctx())).toBe('none');
  expect(keyIntent(k('Enter'), ctx({ working: true }))).toBe('queue');
  expect(keyIntent(k('Enter', { metaKey: true }), ctx({ working: true }))).toBe('redirect');
  expect(keyIntent(k('Enter', { isComposing: true }), ctx())).toBe('none');
  expect(keyIntent(k('Enter'), ctx({ menuOpen: true }))).toBe('none');
});
it('walks prompt history with ↑/↓', () => {
  expect(keyIntent(k('ArrowUp'), ctx({ empty: true, caretAtStart: true }))).toBe('history-prev');
  expect(keyIntent(k('ArrowUp'), ctx({ caretAtStart: true }))).toBe('none');
  const prompts = ['one', 'two'];
  let r = historyStep(HISTORY_IDLE, 'prev', prompts, 'draft');
  expect(r.text).toBe('two');
  r = historyStep(r.state, 'prev', prompts, r.text);
  expect(r.text).toBe('one');
  r = historyStep(r.state, 'next', prompts, r.text);
  expect(r.text).toBe('two');
  r = historyStep(r.state, 'next', prompts, r.text);
  expect(r).toEqual({ state: HISTORY_IDLE, text: 'draft' });
});
it('derives history from user messages', () => {
  const msgs = [makeMessage({ role: 'user', parts: [textPart('a')] }), makeMessage({ role: 'assistant', parts: [textPart('x')] }), makeMessage({ role: 'user', parts: [textPart('b')] })];
  expect(promptHistory(msgs, 10)).toEqual(['a', 'b']);
});
```
`src/composer/Composer.test.tsx`:
```tsx
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

const state = (status: 'idle' | 'working', extra = {}) => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier prompt')] })] },
  ...extra,
});
const methods = (calls: { method: string }[]) => calls.map((c) => c.method);

describe('Composer', () => {
  it('sends on Enter, newline on Shift+Enter, and clears', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('idle') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'line1{Shift>}{Enter}{/Shift}line2{Enter}');
    expect(client.calls.at(-1)).toEqual({ method: 'session.send', params: { sessionId: 's1', text: 'line1\nline2', attachments: [] } });
    expect(box).toHaveValue('');
  });
  it('queues while working and shows the queued chip', async () => {
    const { user, store } = renderWithIdx(<Composer />, { state: state('working') });
    expect(screen.getByText(/to queue/)).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'later{Enter}');
    expect(store.getState().queued.s1?.[0]?.text).toBe('later');
    expect(screen.getByText('later')).toBeInTheDocument();
  });
  it('redirects with ⌘Enter while working', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'stop{Meta>}{Enter}{/Meta}');
    expect(methods(client.calls)).toEqual(['session.interrupt', 'session.send']);
  });
  it('Stop button interrupts when empty and working', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state: state('working') });
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(methods(client.calls)).toEqual(['session.interrupt']);
  });
  it('recalls the previous prompt with ↑', async () => {
    const { user } = renderWithIdx(<Composer />, { state: state('idle') });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.click(box);
    await user.keyboard('{ArrowUp}');
    expect(box).toHaveValue('earlier prompt');
  });
  it('is disabled while a permission is pending', () => {
    renderWithIdx(<Composer />, { state: state('working', { permissions: { s1: [makePermission({ sessionId: 's1' })] } }) });
    const box = screen.getByRole('textbox', { name: 'Message' });
    expect(box).toBeDisabled();
    expect(box).toHaveAttribute('placeholder', 'Answer the request above to continue');
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/composer`
Expected: FAIL with "Failed to resolve import './logic'"

- [ ] **Step 3: Implement**

`src/composer/logic.ts`:
```ts
import type { Message } from '@idx/protocol';

export type KeyIntent = 'send' | 'queue' | 'redirect' | 'history-prev' | 'history-next' | 'none';
export interface KeyCtx { working: boolean; menuOpen: boolean; caretAtStart: boolean; caretAtEnd: boolean; empty: boolean; browsingHistory: boolean }

export function keyIntent(e: { key: string; shiftKey: boolean; metaKey: boolean; isComposing: boolean }, c: KeyCtx): KeyIntent {
  if (e.isComposing || c.menuOpen) return 'none';
  if (e.key === 'Enter' && !e.shiftKey) {
    if (e.metaKey) return c.working ? 'redirect' : 'send';
    return c.working ? 'queue' : 'send';
  }
  if (e.key === 'ArrowUp' && c.caretAtStart && (c.empty || c.browsingHistory)) return 'history-prev';
  if (e.key === 'ArrowDown' && c.browsingHistory && c.caretAtEnd) return 'history-next';
  return 'none';
}

export interface HistoryState { index: number | null; draft: string }
export const HISTORY_IDLE: HistoryState = { index: null, draft: '' };

export function historyStep(s: HistoryState, dir: 'prev' | 'next', prompts: readonly string[], current: string): { state: HistoryState; text: string } {
  if (dir === 'prev') {
    if (prompts.length === 0) return { state: s, text: current };
    const index = s.index === null ? prompts.length - 1 : Math.max(0, s.index - 1);
    return { state: { index, draft: s.index === null ? current : s.draft }, text: prompts[index] ?? current };
  }
  if (s.index === null) return { state: s, text: current };
  const index = s.index + 1;
  if (index >= prompts.length) return { state: HISTORY_IDLE, text: s.draft };
  return { state: { ...s, index }, text: prompts[index] ?? current };
}

export function promptHistory(messages: readonly Message[], limit: number): string[] {
  return messages
    .filter((m) => m.role === 'user')
    .map((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n'))
    .filter((t) => t.trim().length > 0)
    .slice(-limit);
}
```
`src/composer/Composer.tsx`:
```tsx
import { RENDERER } from '@idx/protocol/config';
import { ArrowUp, Paperclip, Square } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useMemo, useRef, useState } from 'react';
import type { AttachmentRef } from '../host/rpc';
import { cn } from '../lib/cn';
import type { SendMode } from '../store/actions';
import { useActions, useIdx } from '../store/context';
import { EMPTY_MESSAGES, EMPTY_QUEUE } from '../store/store';
import { IconButton, Tooltip } from '../ui';
import { HISTORY_IDLE, type HistoryState, historyStep, keyIntent, promptHistory } from './logic';

export function Composer() {
  const actions = useActions();
  const sessionId = useIdx((s) => (s.activeProjectId ? s.activeSessionByProject[s.activeProjectId] ?? null : null));
  const status = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status : undefined));
  const pending = useIdx((s) => (sessionId ? (s.permissions[sessionId]?.length ?? 0) > 0 : false));
  const queued = useIdx((s) => (sessionId ? s.queued[sessionId] ?? EMPTY_QUEUE : EMPTY_QUEUE));
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const prompts = useMemo(() => promptHistory(messages, RENDERER.historyLimit), [messages]);
  const [text, setText] = useState('');
  const [hist, setHist] = useState<HistoryState>(HISTORY_IDLE);
  const box = useRef<HTMLTextAreaElement>(null);
  const working = status === 'working';

  // Task 21 replaces these two lines with useAttachments().
  const attachmentRefs: AttachmentRef[] = [];
  const clearAttachments = () => {};
  // Task 22 replaces this with the menu state.
  const menuOpen = false;

  const submit = async (mode: SendMode) => {
    const body = text.trim();
    if (!body && attachmentRefs.length === 0) return;
    setText('');
    setHist(HISTORY_IDLE);
    const attachments = attachmentRefs;
    clearAttachments();
    await actions.send({ text: body, attachments, mode });
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    const intent = keyIntent(
      { key: e.key, shiftKey: e.shiftKey, metaKey: e.metaKey, isComposing: e.nativeEvent.isComposing },
      { working, menuOpen, caretAtStart: el.selectionStart === 0 && el.selectionEnd === 0, caretAtEnd: el.selectionStart === el.value.length, empty: text.length === 0, browsingHistory: hist.index !== null },
    );
    if (intent === 'none') return;
    e.preventDefault();
    if (intent === 'history-prev' || intent === 'history-next') {
      const r = historyStep(hist, intent === 'history-prev' ? 'prev' : 'next', prompts, text);
      setHist(r.state);
      setText(r.text);
      return;
    }
    void submit(intent);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submit(working ? 'queue' : 'send');
  };

  return (
    <div className="mx-auto w-full max-w-chat px-gutter pb-4">
      <form aria-label="Composer" onSubmit={onSubmit} className="composer-surface relative flex flex-col rounded-3xl">
        {queued.length > 0 ? (
          <ul aria-label="Queued messages" className="flex flex-wrap gap-1 px-3 pt-3">
            {queued.map((q) => (
              <li key={q.id} className="max-w-full truncate rounded-md bg-hover px-2 py-0.5 text-xs text-muted-foreground">
                <span className="sr-only">Queued: </span>{q.text}
              </li>
            ))}
          </ul>
        ) : null}
        <textarea
          ref={box}
          aria-label="Message"
          rows={1}
          value={text}
          disabled={pending}
          onChange={(e) => { setText(e.target.value); if (hist.index !== null) setHist(HISTORY_IDLE); }}
          onKeyDown={onKeyDown}
          placeholder={pending ? 'Answer the request above to continue' : 'Describe the change · @ for files · / for commands'}
          className="field-sizing-content max-h-composer-max min-h-composer-min w-full resize-none bg-transparent px-4 pt-3 text-prompt text-foreground outline-none placeholder:text-muted-foreground/70 disabled:opacity-(--idx-effect-disabled-opacity)"
        />
        <div className="flex items-center gap-1 px-2.5 pb-2.5">
          <div data-slot="pickers" className="flex min-w-0 items-center gap-1" />
          <div className="flex-1" />
          {working ? <span className="text-2xs text-muted-foreground">↵ to queue · ⌘↵ to redirect</span> : null}
          <Tooltip label="Attach files">
            <IconButton label="Attach files" size="sm" variant="ghost-muted" disabled={pending}><Paperclip /></IconButton>
          </Tooltip>
          {working && !text.trim() ? (
            <IconButton label="Stop" shape="round" size="sm" variant="destructive" onClick={() => void actions.interrupt()}><Square /></IconButton>
          ) : (
            <IconButton type="submit" label="Send" shape="round" size="sm" variant="primary" disabled={pending || (!text.trim() && attachmentRefs.length === 0)}
              className={cn(working && 'opacity-90')}>
              <ArrowUp />
            </IconButton>
          )}
        </div>
      </form>
    </div>
  );
}
```

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/composer src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/composer
git commit -m "feat(composer): glass slab with send, queue/redirect, stop and prompt history"
```

---

### Task 21: Composer attachments (paste, drag, picker, ⌘⇧V)

**Files:**
- Create: `src/composer/attachments.ts`, `src/composer/AttachmentStrip.tsx`
- Modify: `src/composer/Composer.tsx`
- Test: `src/composer/attachments.test.tsx`

**Interfaces:**
- Consumes: `preload().pathForFile/saveClipboardImage/pasteLastScreenshot`, `fileUrl`, `basename`, `uid`, `toast`, `useShortcuts`.
- Produces:
  - `Attachment {id, path, name, kind: 'image'|'file', previewUrl: string|null}`
  - `kindFor(name, mime)`, `attachmentsFromFiles(files, api): Promise<Attachment[]>`, `attachmentFromPath(path): Attachment`
  - `useAttachments()` returning `{items, add(list), addFiles(files), remove(id), clear(), refs: AttachmentRef[]}`
  - `AttachmentStrip({items, onRemove})`

- [ ] **Step 1: Write the failing test**

```tsx
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ToastViewport } from '../ui';
import { attachmentsFromFiles, kindFor } from './attachments';
import { Composer } from './Composer';

const state = { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } };
const png = () => Object.assign(new File(['x'], 'image.png', { type: 'image/png' }), { arrayBuffer: async () => new ArrayBuffer(1) });

describe('attachments', () => {
  it('classifies kinds', () => {
    expect(kindFor('a.PNG', '')).toBe('image');
    expect(kindFor('notes.md', 'text/markdown')).toBe('file');
  });
  it('saves clipboard images without a path; keeps on-disk paths', async () => {
    const api = { pathForFile: vi.fn((f: File) => (f.name === 'spec.pdf' ? '/Users/r/spec.pdf' : '')), saveClipboardImage: vi.fn(async () => '/tmp/p.png') };
    const out = await attachmentsFromFiles([png(), new File(['x'], 'spec.pdf', { type: 'application/pdf' })], api);
    expect(out.map((a) => [a.path, a.kind])).toEqual([['/tmp/p.png', 'image'], ['/Users/r/spec.pdf', 'file']]);
    expect(out[0]!.previewUrl).toBe('idx-file://local/tmp/p.png');
  });
  it('paste adds a thumbnail; remove deletes it; send includes refs', async () => {
    const { user, client } = renderWithIdx(<Composer />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.paste(box, { clipboardData: { files: [png()], types: ['Files'] } });
    await waitFor(() => expect(screen.getByRole('img', { name: 'p.png' })).toBeInTheDocument());
    await user.type(box, 'look{Enter}');
    expect(client.calls.at(-1)?.params).toEqual({ sessionId: 's1', text: 'look', attachments: [{ path: '/tmp/idx/paste-1.png', kind: 'image' }] });
  });
  it('drop adds a file chip that can be removed', async () => {
    vi.mocked(window.idx.pathForFile).mockReturnValue('/Users/r/notes.md');
    const { user } = renderWithIdx(<Composer />, { state });
    fireEvent.drop(screen.getByRole('form', { name: 'Composer' }), { dataTransfer: { files: [new File(['x'], 'notes.md')], types: ['Files'] } });
    await waitFor(() => expect(screen.getByText('notes.md')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Remove notes.md' }));
    expect(screen.queryByText('notes.md')).toBeNull();
  });
  it('⌘⇧V attaches the latest screenshot or explains why not', async () => {
    vi.mocked(window.idx.pasteLastScreenshot).mockResolvedValueOnce('/Users/r/Desktop/Shot.png').mockResolvedValueOnce(null);
    renderWithIdx(<><Composer /><ToastViewport /></>, { state });
    await act(async () => { fireEvent.keyDown(window, { key: 'v', metaKey: true, shiftKey: true }); });
    expect(await screen.findByRole('img', { name: 'Shot.png' })).toBeInTheDocument();
    await act(async () => { fireEvent.keyDown(window, { key: 'v', metaKey: true, shiftKey: true }); });
    expect(await screen.findByText('No recent screenshot found')).toBeInTheDocument();
  });
});
```
The `/tmp/idx/paste-1.png` path comes from the default preload mock. The alt text is the attachment's name, which is the path's basename for saved images.

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/composer/attachments`
Expected: FAIL with "Failed to resolve import './attachments'"

- [ ] **Step 3: Implement**

`src/composer/attachments.ts`:
```ts
import { useCallback, useMemo, useState } from 'react';
import type { IdxPreload } from '../host/preload';
import { preload } from '../host/preload';
import type { AttachmentRef } from '../host/rpc';
import { basename, fileUrl } from '../lib/fileUrl';
import { uid } from '../lib/uid';
import { toast } from '../ui/Toast';

export interface Attachment { id: string; path: string; name: string; kind: 'image' | 'file'; previewUrl: string | null }

export const kindFor = (name: string, mime: string): 'image' | 'file' =>
  mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|heic)$/i.test(name) ? 'image' : 'file';

export function attachmentFromPath(path: string): Attachment {
  const kind = kindFor(path, '');
  return { id: uid('att'), path, name: basename(path), kind, previewUrl: kind === 'image' ? fileUrl(path) : null };
}

export async function attachmentsFromFiles(files: readonly File[], api: Pick<IdxPreload, 'pathForFile' | 'saveClipboardImage'>): Promise<Attachment[]> {
  const out: Attachment[] = [];
  for (const file of files) {
    let path = api.pathForFile(file);
    if (!path) {
      if (!file.type.startsWith('image/')) continue;
      path = await api.saveClipboardImage(await file.arrayBuffer(), file.type);
    }
    out.push(attachmentFromPath(path));
  }
  return out;
}

export function useAttachments() {
  const [items, setItems] = useState<Attachment[]>([]);
  const add = useCallback((list: Attachment[]) => setItems((cur) => [...cur, ...list.filter((a) => !cur.some((c) => c.path === a.path))]), []);
  const addFiles = useCallback(async (files: readonly File[]) => {
    try {
      add(await attachmentsFromFiles(files, preload()));
    } catch (e) {
      toast({ title: "Couldn't attach that", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  }, [add]);
  const remove = useCallback((id: string) => setItems((cur) => cur.filter((a) => a.id !== id)), []);
  const clear = useCallback(() => setItems([]), []);
  const refs = useMemo<AttachmentRef[]>(() => items.map((a) => ({ path: a.path, kind: a.kind })), [items]);
  return { items, add, addFiles, remove, clear, refs };
}
```
`src/composer/AttachmentStrip.tsx`:
```tsx
import { FileText, X } from 'lucide-react';
import { IconButton } from '../ui';
import type { Attachment } from './attachments';

export function AttachmentStrip({ items, onRemove }: { items: Attachment[]; onRemove: (id: string) => void }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label="Attachments" className="flex flex-wrap gap-2 px-3 pt-3">
      {items.map((a) => (
        <li key={a.id} className="group relative flex items-center gap-1.5 rounded-lg border border-border bg-card pr-1 text-xs">
          {a.previewUrl ? (
            <img src={a.previewUrl} alt={a.name} className="size-attachment rounded-lg object-cover" />
          ) : (
            <span className="flex h-control-sm items-center gap-1.5 pl-2"><FileText aria-hidden className="size-icon-sm text-muted-foreground" />{a.name}</span>
          )}
          <IconButton label={`Remove ${a.name}`} size="xs" variant="ghost-muted" onClick={() => onRemove(a.id)}><X /></IconButton>
        </li>
      ))}
    </ul>
  );
}
```
Edits to `src/composer/Composer.tsx`:
1. Add the imports:
```tsx
import { preload } from '../host/preload';
import { useShortcuts } from '../keys/shortcuts';
import { toast } from '../ui';
import { attachmentFromPath, useAttachments } from './attachments';
import { AttachmentStrip } from './AttachmentStrip';
```
2. Replace the two "Task 21" lines with:
```tsx
  const att = useAttachments();
  const attachmentRefs = att.refs;
  const clearAttachments = att.clear;
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  useShortcuts({
    'composer.pasteScreenshot': () => {
      void preload().pasteLastScreenshot().then((path) => {
        if (path) att.add([attachmentFromPath(path)]);
        else toast({ title: 'No recent screenshot found', tone: 'warning' });
      });
    },
  });
```
3. Add these props to the `<form>`:
```tsx
        onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => { e.preventDefault(); setDragging(false); void att.addFiles(Array.from(e.dataTransfer.files)); }}
```
   and change its className to `cn('composer-surface relative flex flex-col rounded-3xl', dragging && 'ring-2 ring-ring/40')`.
4. Insert `<AttachmentStrip items={att.items} onRemove={att.remove} />` directly before the `<textarea>`.
5. Add this to the textarea:
```tsx
          onPaste={(e) => {
            const files = Array.from(e.clipboardData?.files ?? []);
            if (files.length > 0) { e.preventDefault(); void att.addFiles(files); }
          }}
```
6. Change the Attach button to `onClick={() => fileInput.current?.click()}` and add right after it:
```tsx
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => { void att.addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
```

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/composer src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/composer
git commit -m "feat(composer): paste/drag/pick attachments and ⌘⇧V latest screenshot"
```

---

### Task 22: Composer menus (@ files, / commands) and model, mode and profile pickers

**Files:**
- Create: `src/composer/trigger.ts`, `src/composer/ComposerMenu.tsx`, `src/composer/Pickers.tsx`
- Modify: `src/composer/Composer.tsx`
- Test: `src/composer/trigger.test.ts`, `src/composer/menus.test.tsx`

**Interfaces:**
- Consumes: `files.tree`, `session.commands`, `session.models`, `profile` state, `actions.setModel/setMode/setDraftProfile/openTerminal`, `RENDERER.terminalOnlyCommands`, `RENDERER.filePickerLimit`, `fuzzyScore`, `Listbox`, `moveActive`, `optionDomId`, `DropdownMenu`.
- Produces:
  - `Trigger {kind: '@'|'/'; query; start; end}`, `detectTrigger(text, caret)`, `applyCompletion(text, trigger, insert)`
  - `flattenTree(nodes): string[]`, `rankStrings(items, query, limit, key)`, `terminalCommand(text): string | null`
  - `ComposerMenu({trigger, projectId, sessionId, activeId, onActiveChange, onOptions, onSelect})`
  - `ModelPicker()`, `ModePicker()`, `ProfilePicker()`

- [ ] **Step 1: Write the failing tests**

`src/composer/trigger.test.ts`:
```ts
import { expect, it } from 'vitest';
import { applyCompletion, detectTrigger, flattenTree, terminalCommand } from './trigger';

it('detects @ anywhere after whitespace and / only at the start', () => {
  expect(detectTrigger('fix @gre', 8)).toEqual({ kind: '@', query: 'gre', start: 4, end: 8 });
  expect(detectTrigger('/rev', 4)).toEqual({ kind: '/', query: 'rev', start: 0, end: 4 });
  expect(detectTrigger('a/b', 3)).toBeNull();
  expect(detectTrigger('mail@x', 6)).toBeNull();
});
it('applies completions with a trailing space', () => {
  expect(applyCompletion('fix @gre now', { kind: '@', query: 'gre', start: 4, end: 8 }, '@greet.js')).toEqual({ text: 'fix @greet.js  now', caret: 14 });
});
it('flattens trees and spots terminal-only commands', () => {
  expect(flattenTree([{ name: 'src', path: 'src', kind: 'dir', children: [{ name: 'a.ts', path: 'src/a.ts', kind: 'file' }] }])).toEqual(['src', 'src/a.ts']);
  expect(terminalCommand('/login')).toBe('login');
  expect(terminalCommand('/review this')).toBeNull();
});
```
`src/composer/menus.test.tsx`:
```tsx
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

const state = (withSession = true) => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: withSession ? 's1' : null },
  sessions: withSession ? { s1: makeSession({ id: 's1', projectId: 'p1', model: 'default' }) } : {},
  profiles: [makeProfile({ id: 'personal', label: 'Personal' }), makeProfile({ id: 'work', label: 'Work' })],
  draft: { model: null, mode: 'ask' as const, profileId: 'personal' },
});
const host = () => createFakeHost({
  'files.tree': () => [{ name: 'greet.js', path: 'greet.js', kind: 'file' }, { name: 'README.md', path: 'README.md', kind: 'file' }],
  'session.commands': () => [{ name: 'review', description: 'Review changes' }, { name: 'login', description: 'Sign in' }],
  'session.models': () => [{ value: 'default', displayName: 'Default' }, { value: 'm-large', displayName: 'Large' }],
});

describe('composer menus', () => {
  it('@ opens a file listbox; Enter inserts the path', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'see @gre');
    expect(await screen.findByRole('option', { name: 'greet.js' })).toHaveAttribute('aria-selected', 'true');
    expect(box).toHaveAttribute('aria-activedescendant');
    await user.keyboard('{Enter}');
    expect(box).toHaveValue('see @greet.js ');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
  it('/ lists commands from the host; Escape closes; empty state', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state() });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, '/');
    expect(await screen.findByRole('option', { name: /review/ })).toBeInTheDocument();
    await user.type(box, 'zzz');
    expect(await screen.findByText('No matching commands')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByText('No matching commands')).toBeNull();
  });
  it('terminal-only commands open a terminal instead of sending', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    await user.type(screen.getByRole('textbox', { name: 'Message' }), '/login{Escape}{Enter}');
    const methods = client.calls.map((c) => c.method);
    expect(methods).toContain('terminal.open');
    expect(methods).not.toContain('session.send');
  });
  it('model and mode pickers call the host; profile picker locks once a session exists', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: state() });
    await user.click(await screen.findByRole('button', { name: /Model: default/ }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'Large' }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.setModel', params: { sessionId: 's1', model: 'm-large' } });
    await user.click(screen.getByRole('button', { name: /Mode: Ask first/ }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Plan only/ }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'plan' } });
    expect(screen.getByRole('button', { name: /Profile: Personal/ })).toBeDisabled();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/composer/trigger src/composer/menus`
Expected: FAIL with "Failed to resolve import './trigger'"

- [ ] **Step 3: Implement**

`src/composer/trigger.ts`:
```ts
import { RENDERER } from '@idx/protocol/config';
import type { FileNode } from '../host/rpc';
import { fuzzyScore } from '../lib/fuzzy';

export interface Trigger { kind: '@' | '/'; query: string; start: number; end: number }

export function detectTrigger(text: string, caret: number): Trigger | null {
  const before = text.slice(0, caret);
  const slash = /^\/([\w:-]*)$/.exec(before);
  if (slash) return { kind: '/', query: slash[1] ?? '', start: 0, end: caret };
  const at = /(?:^|\s)@([^\s@]*)$/.exec(before);
  if (at) {
    const q = at[1] ?? '';
    return { kind: '@', query: q, start: caret - q.length - 1, end: caret };
  }
  return null;
}

export function applyCompletion(text: string, t: Trigger, insert: string): { text: string; caret: number } {
  return { text: `${text.slice(0, t.start)}${insert} ${text.slice(t.end)}`, caret: t.start + insert.length + 1 };
}

export function flattenTree(nodes: readonly FileNode[]): string[] {
  return nodes.flatMap((n) => [n.path, ...(n.children ? flattenTree(n.children) : [])]);
}

export function rankStrings<T>(items: readonly T[], query: string, limit: number, key: (t: T) => string): T[] {
  return items
    .map((item) => ({ item, score: fuzzyScore(query, key(item)) }))
    .filter((x): x is { item: T; score: number } => x.score !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.item);
}

export function terminalCommand(text: string): string | null {
  const m = /^\/([\w:-]+)\s*$/.exec(text.trim());
  const name = m?.[1];
  return name && (RENDERER.terminalOnlyCommands as readonly string[]).includes(name) ? name : null;
}
```
`src/composer/ComposerMenu.tsx`:
```tsx
import { RENDERER } from '@idx/protocol/config';
import { File, Folder, SquareSlash } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Listbox, type ListboxOption, SkeletonList } from '../ui';
import { flattenTree, rankStrings, type Trigger } from './trigger';

export const COMPOSER_MENU_ID = 'composer-menu';

export interface ComposerMenuProps {
  trigger: Trigger;
  projectId: string;
  sessionId: string | null;
  activeId: string | null;
  onActiveChange: (id: string) => void;
  onOptions: (options: ListboxOption[]) => void;
  onSelect: (insert: string) => void;
}

export function ComposerMenu({ trigger, projectId, sessionId, activeId, onActiveChange, onOptions, onSelect }: ComposerMenuProps) {
  const client = useClient();
  const files = useAsync(() => client.call('files.tree', { projectId }).then(flattenTree), [projectId]);
  const commands = useAsync(() => client.call('session.commands', { projectId, ...(sessionId ? { sessionId } : {}) }), [projectId, sessionId]);
  const source = trigger.kind === '@' ? files : commands;

  const options = useMemo<ListboxOption[]>(() => {
    if (trigger.kind === '@') {
      return rankStrings(files.data ?? [], trigger.query, RENDERER.filePickerLimit, (p) => p).map((p) => ({
        id: p, label: p, icon: p.includes('.') ? <File aria-hidden /> : <Folder aria-hidden />,
      }));
    }
    return rankStrings(commands.data ?? [], trigger.query, RENDERER.filePickerLimit, (c) => c.name).map((c) => ({
      id: c.name, label: `/${c.name}`, description: c.description, icon: <SquareSlash aria-hidden />,
    }));
  }, [trigger, files.data, commands.data]);

  useEffect(() => onOptions(options), [options, onOptions]);

  return (
    <div className="glass absolute inset-x-0 bottom-full z-30 mb-2 max-h-composer-max overflow-y-auto rounded-xl border border-border shadow-menu">
      {source.status === 'loading' && !source.data ? (
        <div className="p-2"><SkeletonList rows={3} rowClassName="h-menu-item" label="Loading suggestions" /></div>
      ) : source.status === 'error' ? (
        <p role="alert" className="px-3 py-4 text-center text-sm text-error-foreground">
          {source.error} · <button type="button" className="underline" onClick={source.retry}>Retry</button>
        </p>
      ) : (
        <Listbox
          id={COMPOSER_MENU_ID}
          label={trigger.kind === '@' ? 'Files' : 'Commands'}
          options={options}
          activeId={activeId}
          onActiveChange={onActiveChange}
          onSelect={(id) => onSelect(trigger.kind === '@' ? `@${id}` : `/${id}`)}
          emptyText={trigger.kind === '@' ? 'No matching files' : 'No matching commands'}
        />
      )}
    </div>
  );
}
```
`src/composer/Pickers.tsx`:
```tsx
import { ChevronDown, Cpu, ShieldCheck, UserRound } from 'lucide-react';
import type { PermissionMode } from '../host/rpc';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button, DropdownMenu, type MenuEntry } from '../ui';

const chip = 'h-control-sm gap-1 px-2 text-muted-foreground';

export function ModelPicker() {
  const client = useClient();
  const actions = useActions();
  const profileId = useIdx((s) => s.draft.profileId);
  const current = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.model : null) ?? s.draft.model ?? 'default'; });
  const models = useAsync(() => (profileId ? client.call('session.models', { profileId }) : Promise.resolve([])), [profileId]);
  const entries: MenuEntry[] = (models.data ?? []).map((m) => ({
    kind: 'item', id: m.value, label: m.displayName, checked: m.value === current,
    ...(m.description ? { description: m.description } : {}),
    onSelect: () => void actions.setModel(m.value),
  }));
  return (
    <DropdownMenu label="Model" side="top" entries={entries.length ? entries : [{ kind: 'label', id: 'none', label: models.status === 'error' ? "Models didn't load" : 'Loading models…' }]}
      trigger={(p) => <Button {...p} aria-label={`Model: ${current}`} variant="ghost" className={chip}><Cpu />{current}<ChevronDown /></Button>} />
  );
}

const MODES: { value: PermissionMode; label: string; description: string }[] = [
  { value: 'ask', label: 'Ask first', description: 'Approve each tool call' },
  { value: 'plan', label: 'Plan only', description: 'Read and plan, no edits' },
  { value: 'auto', label: 'Auto-approve', description: 'Run tools without asking' },
];

export function ModePicker() {
  const actions = useActions();
  const mode = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.permissionMode : null) ?? s.draft.mode; });
  const label = MODES.find((m) => m.value === mode)?.label ?? mode;
  return (
    <DropdownMenu label="Permission mode" side="top"
      entries={MODES.map((m) => ({ kind: 'item', id: m.value, label: m.label, description: m.description, checked: m.value === mode, onSelect: () => void actions.setMode(m.value) }))}
      trigger={(p) => <Button {...p} aria-label={`Mode: ${label}`} variant="ghost" className={chip}><ShieldCheck />{label}<ChevronDown /></Button>} />
  );
}

export function ProfilePicker() {
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const locked = useIdx((s) => selectActiveSessionId(s) !== null);
  const profileId = useIdx((s) => { const id = selectActiveSessionId(s); return (id ? s.sessions[id]?.profileId : null) ?? s.draft.profileId; });
  const label = profiles.find((p) => p.id === profileId)?.label ?? 'No profile';
  return (
    <DropdownMenu label="Profile" side="top"
      entries={profiles.map((p) => ({ kind: 'item', id: p.id, label: p.label, description: p.provider, checked: p.id === profileId, onSelect: () => actions.setDraftProfile(p.id) }))}
      trigger={(p) => (
        <Button {...p} disabled={locked} title={locked ? 'Profile is fixed for this session' : undefined}
          aria-label={`Profile: ${label}`} variant="ghost" className={chip}><UserRound />{label}<ChevronDown /></Button>
      )} />
  );
}
```
Edits to `src/composer/Composer.tsx`:
1. Add the imports:
```tsx
import { useCallback } from 'react';
import { optionDomId, type ListboxOption, moveActive } from '../ui';
import { COMPOSER_MENU_ID, ComposerMenu } from './ComposerMenu';
import { ModelPicker, ModePicker, ProfilePicker } from './Pickers';
import { applyCompletion, detectTrigger, terminalCommand, type Trigger } from './trigger';
```
   Also add a `projectId` selector: `const projectId = useIdx((s) => s.activeProjectId);`.
2. Replace the "Task 22" line with:
```tsx
  const [trigger, setTrigger] = useState<Trigger | null>(null);
  const [menuOptions, setMenuOptions] = useState<ListboxOption[]>([]);
  const [activeOpt, setActiveOpt] = useState<string | null>(null);
  const menuOpen = trigger !== null;
  const onOptions = useCallback((opts: ListboxOption[]) => {
    setMenuOptions(opts);
    setActiveOpt((cur) => (opts.some((o) => o.id === cur) ? cur : opts[0]?.id ?? null));
  }, []);
  const complete = (insert: string) => {
    if (!trigger) return;
    const r = applyCompletion(text, trigger, insert);
    setText(r.text);
    setTrigger(null);
    requestAnimationFrame(() => box.current?.setSelectionRange(r.caret, r.caret));
  };
```
3. At the start of `submit`, before `setText('')`, add:
```tsx
    const termCmd = terminalCommand(body);
    if (termCmd) {
      setText('');
      await actions.openTerminal(sessionId ?? undefined);
      toast({ title: `/${termCmd} opened in a terminal` });
      return;
    }
```
4. At the top of `onKeyDown`, add:
```tsx
    if (trigger) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActiveOpt(moveActive(menuOptions, activeOpt, e.key === 'ArrowDown' ? 1 : -1)); return; }
      if ((e.key === 'Enter' || e.key === 'Tab') && activeOpt) { e.preventDefault(); const opt = menuOptions.find((o) => o.id === activeOpt); if (opt) complete(trigger.kind === '@' ? `@${opt.id}` : `/${opt.id}`); return; }
      if (e.key === 'Escape') { e.preventDefault(); setTrigger(null); return; }
    }
```
5. In the textarea `onChange`, after `setText`, add `setTrigger(detectTrigger(e.target.value, e.target.selectionStart));`. Add these attributes to the textarea:
```tsx
          role="combobox"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? COMPOSER_MENU_ID : undefined}
          aria-activedescendant={menuOpen && activeOpt ? optionDomId(COMPOSER_MENU_ID, activeOpt) : undefined}
          aria-autocomplete="list"
```
   With `role="combobox"`, the test query `getByRole('textbox', { name: 'Message' })` no longer matches. Update the tests in Tasks 20, 21 and 22 to use `getByRole('combobox', { name: 'Message' })`, or keep `textbox` by putting `role="combobox"` on a wrapper div. **Chosen approach:** do not add `role="combobox"`. Keep the native textbox role and add only `aria-controls`, `aria-activedescendant` and `aria-autocomplete`. Those are valid on a textbox and keep every test query unchanged.
6. As the first child of `<form>`, render:
```tsx
        {trigger && projectId ? (
          <ComposerMenu trigger={trigger} projectId={projectId} sessionId={sessionId} activeId={activeOpt}
            onActiveChange={setActiveOpt} onOptions={onOptions} onSelect={complete} />
        ) : null}
```
7. Replace `<div data-slot="pickers" className="flex min-w-0 items-center gap-1" />` with:
```tsx
          <div className="flex min-w-0 items-center gap-1"><ModelPicker /><ModePicker /><ProfilePicker /></div>
```

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/composer src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/composer
git commit -m "feat(composer): @ file picker, / command menu, model/mode/profile pickers"
```

---

### Task 23: ⌘K command palette

**Files:**
- Create: `src/palette/palette.ts`, `src/palette/CommandPalette.tsx`
- Test: `src/palette/palette.test.ts`, `src/palette/CommandPalette.test.tsx`

**Interfaces:**
- Consumes: `fuzzyScore`, `Dialog`, `Listbox`, `moveActive`, `optionDomId`, `useTheme`, `actions`, `isProjectBusy`, `RENDERER.paletteLimit`.
- Produces: `PaletteItem {id, group: 'Projects'|'Sessions'|'Commands', label, hint?, keys?, recency, running, run}`, `rankPalette(items, query, now, limit)`, `CommandPalette()`.

- [ ] **Step 1: Write the failing tests**

`src/palette/palette.test.ts`:
```ts
import { expect, it } from 'vitest';
import { type PaletteItem, rankPalette } from './palette';

const item = (o: Partial<PaletteItem>): PaletteItem => ({ id: o.label ?? 'x', group: 'Projects', label: 'x', recency: 0, running: false, run: () => {}, ...o });
const now = 10 * 86_400_000;

it('with no query: running projects first, then recency; commands last', () => {
  const r = rankPalette([
    item({ label: 'cmd', group: 'Commands' }),
    item({ label: 'old', recency: 1 }),
    item({ label: 'busy', running: true, recency: 0 }),
    item({ label: 'fresh', recency: now - 1000 }),
  ], '', now, 10);
  expect(r.map((i) => i.label)).toEqual(['busy', 'fresh', 'old', 'cmd']);
});
it('with a query: fuzzy filters, boosts running', () => {
  const r = rankPalette([item({ label: 'idx' }), item({ label: 'idx-site', running: true }), item({ label: 'blog' })], 'han', now, 10);
  expect(r.map((i) => i.label)).toEqual(['idx-site', 'idx']);
});
```
`src/palette/CommandPalette.test.tsx`:
```tsx
import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { CommandPalette } from './CommandPalette';

const state = {
  paletteOpen: true,
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', name: 'idx', lastOpenedAt: 2 }), p2: makeProject({ id: 'p2', name: 'blog', lastOpenedAt: 1 }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p2', title: 'Write launch post', status: 'working' }) },
};

it('opens with grouped results, filters, runs on Enter and closes', async () => {
  const { user, client, store } = renderWithIdx(<CommandPalette />, { state });
  expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
  const input = screen.getByRole('textbox', { name: 'Search projects, sessions and commands' });
  expect(screen.getByRole('group', { name: 'Projects' })).toBeInTheDocument();
  expect(screen.getAllByRole('option')[0]).toHaveTextContent('blog');
  await user.type(input, 'launch');
  expect(screen.getAllByRole('option')).toHaveLength(1);
  await user.keyboard('{Enter}');
  expect(store.getState().activeSessionByProject.p2).toBe('s1');
  expect(client.calls.some((c) => c.method === 'project.open')).toBe(true);
  expect(store.getState().paletteOpen).toBe(false);
});
it('shows an empty state', async () => {
  const { user } = renderWithIdx(<CommandPalette />, { state });
  await user.type(screen.getByRole('textbox', { name: 'Search projects, sessions and commands' }), 'qqqqqq');
  expect(screen.getByText('No matches')).toBeInTheDocument();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
});
```
The first option is `blog` because its session is working (the running boost), even though `idx` is more recent.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/palette`
Expected: FAIL with "Failed to resolve import './palette'"

- [ ] **Step 3: Implement**

`src/palette/palette.ts`:
```ts
import { fuzzyScore } from '../lib/fuzzy';

export interface PaletteItem {
  id: string;
  group: 'Projects' | 'Sessions' | 'Commands';
  label: string;
  hint?: string;
  keys?: string;
  recency: number;
  running: boolean;
  run: () => void;
}
const GROUP_ORDER = { Projects: 0, Sessions: 1, Commands: 2 } as const;
const recencyBoost = (recency: number, now: number) => (recency > 0 ? Math.max(0, 5 - (now - recency) / 86_400_000) : 0);

export function rankPalette(items: readonly PaletteItem[], query: string, now: number, limit: number): PaletteItem[] {
  if (!query.trim()) {
    return [...items]
      .sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group] || Number(b.running) - Number(a.running) || b.recency - a.recency)
      .slice(0, limit);
  }
  return items
    .map((i) => ({ i, s: fuzzyScore(query, `${i.label} ${i.hint ?? ''}`) }))
    .filter((x): x is { i: PaletteItem; s: number } => x.s !== null)
    .map((x) => ({ i: x.i, s: x.s + (x.i.running ? 5 : 0) + recencyBoost(x.i.recency, now) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.i);
}
```
`src/palette/CommandPalette.tsx`:
```tsx
import { RENDERER } from '@idx/protocol/config';
import { Search } from 'lucide-react';
import { type KeyboardEvent, useMemo, useRef, useState } from 'react';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { isProjectBusy } from '../store/selectors';
import { useTheme } from '../theme/theme';
import { Dialog, Kbd, Listbox, moveActive, optionDomId } from '../ui';
import { type PaletteItem, rankPalette } from './palette';

const LIST_ID = 'palette-list';

export function CommandPalette() {
  const open = useIdx((s) => s.paletteOpen);
  const projects = useIdx((s) => s.projects);
  const sessions = useIdx((s) => s.sessions);
  const store = useIdxStore();
  const actions = useActions();
  const setTheme = useTheme((t) => t.setPreference);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const items = useMemo<PaletteItem[]>(() => {
    const st = store.getState();
    const projectItems = Object.values(projects).filter((p) => !p.archived).map((p): PaletteItem => ({
      id: `project:${p.id}`, group: 'Projects', label: p.name, hint: p.path, recency: p.lastOpenedAt,
      running: isProjectBusy(st, p.id) !== null, run: () => void actions.openProject(p.id),
    }));
    const sessionItems = Object.values(sessions).filter((x) => !x.archived).map((x): PaletteItem => ({
      id: `session:${x.id}`, group: 'Sessions', label: x.title, hint: projects[x.projectId]?.name ?? '', recency: x.lastEventAt,
      running: x.status === 'working' || x.status === 'needs_you',
      run: () => { void actions.openProject(x.projectId); actions.selectSession(x.projectId, x.id); },
    }));
    const cmd = (id: string, label: string, run: () => void, keys?: string): PaletteItem =>
      ({ id: `cmd:${id}`, group: 'Commands', label, recency: 0, running: false, run, ...(keys ? { keys } : {}) });
    const commands = [
      cmd('new-session', 'New session', () => void actions.newSession(), 'mod+t'),
      cmd('new-sandbox', 'New sandbox project', () => void actions.createSandbox()),
      cmd('add-folder', 'Add a folder as project', () => void actions.addFolder()),
      cmd('next-attention', 'Jump to next waiting session', () => actions.jumpToNextAttention(), 'mod+shift+u'),
      cmd('files', 'Show files', () => actions.openPanel('files')),
      cmd('browser', 'Show browser', () => actions.openPanel('browser')),
      cmd('diff', 'Show diff', () => actions.openPanel('diff')),
      cmd('terminal', 'New terminal', () => void actions.openTerminal()),
      cmd('settings', 'Open settings', () => actions.openSettings(), 'mod+,'),
      cmd('theme-dark', 'Appearance: dark', () => setTheme('dark')),
      cmd('theme-light', 'Appearance: light', () => setTheme('light')),
      cmd('theme-system', 'Appearance: match system', () => setTheme('system')),
    ];
    return [...projectItems, ...sessionItems, ...commands];
  }, [projects, sessions, store, actions, setTheme]);

  const results = useMemo(() => rankPalette(items, query, Date.now(), RENDERER.paletteLimit), [items, query]);
  const activeId = results.some((r) => r.id === active) ? active : results[0]?.id ?? null;

  const close = () => { actions.setPaletteOpen(false); setQuery(''); setActive(null); };
  const run = (id: string) => { const it = results.find((r) => r.id === id); close(); it?.run(); };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive(moveActive(results, activeId, e.key === 'ArrowDown' ? 1 : -1)); }
    else if (e.key === 'Enter' && activeId) { e.preventDefault(); run(activeId); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && close()} title="Command palette" hideTitle placement="top" className="max-w-palette" initialFocusRef={input}>
      <div className="flex h-control items-center gap-2 border-b border-border px-4">
        <Search aria-hidden className="size-icon text-muted-foreground" />
        <input ref={input} aria-label="Search projects, sessions and commands" placeholder="Search projects, sessions and commands"
          aria-controls={LIST_ID} aria-activedescendant={activeId ? optionDomId(LIST_ID, activeId) : undefined}
          value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown}
          className="h-full flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/70" />
      </div>
      <div className="max-h-composer-max overflow-y-auto">
        <Listbox id={LIST_ID} label="Results" activeId={activeId} onActiveChange={setActive} onSelect={run} emptyText="No matches"
          options={results.map((r) => ({ id: r.id, label: r.label, group: r.group, ...(r.hint ? { description: r.hint } : {}), ...(r.keys ? { keys: r.keys } : {}) }))} />
      </div>
      <footer className="flex h-control items-center gap-3 border-t border-border px-4 text-xs text-muted-foreground">
        <span className="flex items-center gap-1"><Kbd keys="up" /><Kbd keys="down" /> Move</span>
        <span className="flex items-center gap-1"><Kbd keys="enter" /> Open</span>
        <span className="flex items-center gap-1"><Kbd keys="esc" /> Close</span>
      </footer>
    </Dialog>
  );
}
```

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/palette src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/palette
git commit -m "feat(palette): ⌘K over projects (recency + running), sessions and commands"
```

---

### Task 24: Right panel, native-view host and Browser view

**Files:**
- Create: `src/panel/RightPanel.tsx`, `src/panel/NativeViewHost.tsx`, `src/panel/BrowserView.tsx`
- Test: `src/panel/RightPanel.test.tsx`, `src/panel/BrowserView.test.tsx`

**Interfaces:**
- Consumes: `preload().browser`, `useOverlayStore`, `Tabs`, `actions.openPanel/closePanel`.
- Produces: `RightPanel({views: Record<PanelTab, ReactNode>})`, `NativeViewHost({projectId})`, `rectToBounds(rect)`, `normalizeUrl(input)`, `BrowserView({projectId})`.

- [ ] **Step 1: Write the failing tests**

`src/panel/RightPanel.test.tsx`:
```tsx
import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { renderWithIdx } from '../test/render';
import { RightPanel } from './RightPanel';

it('switches tabs and closes', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { rightPanel: { open: true, tab: 'files' } } });
  expect(screen.getByRole('tabpanel')).toHaveTextContent('files view');
  await user.click(screen.getByRole('tab', { name: 'Diff' }));
  expect(store.getState().rightPanel.tab).toBe('diff');
  expect(screen.getByRole('tabpanel')).toHaveTextContent('diff view');
  await user.click(screen.getByRole('button', { name: 'Close panel' }));
  expect(store.getState().rightPanel.open).toBe(false);
});
```
`src/panel/BrowserView.test.tsx`:
```tsx
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserState } from '../host/preload';
import { useOverlayStore } from '../ui';
import { BrowserView, normalizeUrl } from './BrowserView';

describe('BrowserView', () => {
  it('normalizes addresses without inventing a search engine', () => {
    expect(normalizeUrl('localhost:3000')).toBe('http://localhost:3000');
    expect(normalizeUrl('https://x.dev')).toBe('https://x.dev');
    expect(normalizeUrl('example.com/a')).toBe('https://example.com/a');
  });
  it('mounts the native view, hides under overlays and on unmount', () => {
    const { unmount } = render(<BrowserView projectId="p1" />);
    expect(window.idx.browser.show).toHaveBeenCalledWith('p1', { x: 0, y: 0, width: 0, height: 0 });
    act(() => useOverlayStore.getState().push());
    expect(window.idx.browser.hide).toHaveBeenCalledWith('p1');
    act(() => useOverlayStore.getState().pop());
    unmount();
    expect(window.idx.browser.hide).toHaveBeenCalledTimes(2);
  });
  it('shows empty state, then tabs from host state; navigates on Enter', async () => {
    let push: (s: BrowserState) => void = () => {};
    vi.mocked(window.idx.browser.onState).mockImplementation((_p, cb) => { push = cb; return () => {}; });
    render(<BrowserView projectId="p1" />);
    expect(screen.getByRole('status')).toHaveTextContent('No page open');
    act(() => push({ tabs: [{ id: 't1', url: 'http://localhost:3000', title: 'Dev', active: true }], canGoBack: false, canGoForward: false, loading: false }));
    expect(screen.getByRole('tab', { name: 'Dev' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    const addr = screen.getByRole('textbox', { name: 'Address' });
    await userEvent.clear(addr);
    await userEvent.type(addr, 'localhost:5173{Enter}');
    expect(window.idx.browser.navigate).toHaveBeenCalledWith('p1', 'http://localhost:5173');
    await userEvent.click(screen.getByRole('button', { name: 'Open in default browser' }));
    expect(window.idx.openExternal).toHaveBeenCalledWith('http://localhost:3000');
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/panel/RightPanel src/panel/BrowserView`
Expected: FAIL with "Failed to resolve import './RightPanel'"

- [ ] **Step 3: Implement**

`src/panel/RightPanel.tsx`:
```tsx
import { FileDiff, FolderTree, Globe, SquareTerminal, X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { PanelTab } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { IconButton, Tabs } from '../ui';

const TABS = [
  { value: 'files', label: 'Files', icon: FolderTree },
  { value: 'browser', label: 'Browser', icon: Globe },
  { value: 'diff', label: 'Diff', icon: FileDiff },
  { value: 'terminal', label: 'Terminal', icon: SquareTerminal },
] as const;

export function RightPanel({ views }: { views: Record<PanelTab, ReactNode> }) {
  const tab = useIdx((s) => s.rightPanel.tab);
  const actions = useActions();
  return (
    <>
      <div className="flex h-topbar shrink-0 items-center gap-2 border-b border-border px-2">
        <Tabs label="Panel" variant="underline" idBase="panel" items={TABS} value={tab} onValueChange={(t) => actions.openPanel(t)} />
        <div className="flex-1" />
        <IconButton label="Close panel" size="sm" variant="ghost-muted" onClick={() => actions.closePanel()}><X /></IconButton>
      </div>
      <div role="tabpanel" id={`panel-panel-${tab}`} aria-labelledby={`panel-tab-${tab}`} className="flex min-h-0 flex-1 flex-col">
        {views[tab]}
      </div>
    </>
  );
}
```
`src/panel/NativeViewHost.tsx`:
```tsx
import { useLayoutEffect, useRef } from 'react';
import { type Bounds, preload } from '../host/preload';
import { useOverlayStore } from '../ui';

export const rectToBounds = (r: DOMRect): Bounds => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });

/** A placeholder box whose screen rect the native WebContentsView tracks. */
export function NativeViewHost({ projectId }: { projectId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const overlays = useOverlayStore((s) => s.count);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const api = preload().browser;
    if (overlays > 0) {
      api.hide(projectId);
      return;
    }
    const bounds = () => rectToBounds(el.getBoundingClientRect());
    api.show(projectId, bounds());
    const sync = () => api.setBounds(projectId, bounds());
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener('resize', sync);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', sync);
      api.hide(projectId);
    };
  }, [projectId, overlays]);
  return <div ref={ref} data-testid="native-view-host" className="min-h-0 flex-1 bg-card" />;
}
```
`src/panel/BrowserView.tsx`:
```tsx
import { ArrowLeft, ArrowRight, ExternalLink, Globe, Plus, RotateCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type BrowserState, preload } from '../host/preload';
import { cn } from '../lib/cn';
import { EmptyState, IconButton, Input } from '../ui';
import { NativeViewHost } from './NativeViewHost';

export function normalizeUrl(input: string): string {
  const v = input.trim();
  if (/^[a-z][\w+.-]*:\/\//i.test(v)) return v;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(v)) return `http://${v}`;
  return `https://${v}`;
}
const EMPTY: BrowserState = { tabs: [], canGoBack: false, canGoForward: false, loading: false };

export function BrowserView({ projectId }: { projectId: string }) {
  const api = preload().browser;
  const [state, setState] = useState<BrowserState>(EMPTY);
  const active = state.tabs.find((t) => t.active) ?? null;
  const [address, setAddress] = useState('');
  useEffect(() => api.onState(projectId, setState), [api, projectId]);
  useEffect(() => setAddress(active?.url ?? ''), [active?.url]);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="tablist" aria-label="Browser tabs" className="flex items-center gap-1 overflow-x-auto px-2 pt-2">
        {state.tabs.map((t) => (
          <div key={t.id} className={cn('flex h-control-xs items-center rounded-md text-xs', t.active ? 'bg-hover text-foreground' : 'text-muted-foreground')}>
            <button type="button" role="tab" aria-selected={t.active} onClick={() => api.selectTab(projectId, t.id)} className="max-w-file-tree truncate px-2">{t.title || t.url}</button>
            <IconButton label={`Close ${t.title || t.url}`} size="xs" variant="ghost-muted" onClick={() => api.closeTab(projectId, t.id)}><X /></IconButton>
          </div>
        ))}
        <IconButton label="New tab" size="xs" variant="ghost-muted" onClick={() => api.newTab(projectId)}><Plus /></IconButton>
      </div>
      <form className="flex items-center gap-1 p-2" onSubmit={(e) => { e.preventDefault(); if (address.trim()) api.navigate(projectId, normalizeUrl(address)); }}>
        <IconButton label="Back" size="sm" variant="ghost-muted" disabled={!state.canGoBack} onClick={() => api.back(projectId)}><ArrowLeft /></IconButton>
        <IconButton label="Forward" size="sm" variant="ghost-muted" disabled={!state.canGoForward} onClick={() => api.forward(projectId)}><ArrowRight /></IconButton>
        <IconButton label="Reload" size="sm" variant="ghost-muted" onClick={() => api.reload(projectId)}><RotateCw className={cn(state.loading && 'animate-pulse-status')} /></IconButton>
        <Input aria-label="Address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="localhost:3000" />
        <IconButton label="Open in default browser" size="sm" variant="ghost-muted" disabled={!active} onClick={() => active && void preload().openExternal(active.url)}><ExternalLink /></IconButton>
      </form>
      {state.tabs.length === 0 ? (
        <EmptyState icon={Globe} title="No page open" description="Type an address above. Each project keeps its own cookies and logins." />
      ) : null}
      <NativeViewHost projectId={projectId} />
    </div>
  );
}
```

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/panel src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/panel
git commit -m "feat(panel): right panel tabs and browser view over native WebContentsView"
```

---

### Task 25: Files view (tree and preview)

**Files:**
- Create: `src/panel/FileTree.tsx`, `src/panel/FilePreview.tsx`, `src/panel/FilesView.tsx`
- Test: `src/panel/FilesView.test.tsx`

**Interfaces:**
- Consumes: `files.tree`, `files.read`, `files.watch`, the `files.changed` event, `Markdown`, `CodeBlock`, `fileUrl`, `joinPath`, `preload().revealInFinder/openInEditor`.
- Produces: `previewKind(path): 'markdown'|'image'|'video'|'pdf'|'code'`, `langFor(path)`, `FileTree({nodes, selected, onSelect})`, `FilePreview({projectId, root, path})`, `FilesView({projectId})`.

- [ ] **Step 1: Write the failing test**

```tsx
import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre class="shiki">${c}</pre>` }));
const { FilesView, previewKind } = await import('./FilesView');

const tree = [
  { name: 'src', path: 'src', kind: 'dir' as const, children: [{ name: 'greet.js', path: 'src/greet.js', kind: 'file' as const }] },
  { name: 'README.md', path: 'README.md', kind: 'file' as const },
  { name: 'shot.png', path: 'shot.png', kind: 'file' as const },
  { name: '.env.example', path: '.env.example', kind: 'file' as const },
];
const state = { projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) } };

describe('FilesView', () => {
  it('classifies previews', () => {
    expect(previewKind('a.md')).toBe('markdown');
    expect(previewKind('a.MOV')).toBe('video');
    expect(previewKind('a.pdf')).toBe('pdf');
    expect(previewKind('a.ts')).toBe('code');
  });
  it('loading → error → retry', async () => {
    let fail = true;
    const client = createFakeHost({ 'files.tree': () => (fail ? Promise.reject(new Error('EACCES')) : tree) });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    expect(screen.getByRole('status', { name: 'Loading files' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('EACCES');
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('tree', { name: 'Project files' })).toBeInTheDocument();
  });
  it('empty project', async () => {
    renderWithIdx(<FilesView projectId="p1" />, { state });
    expect(await screen.findByText('This project has no files yet')).toBeInTheDocument();
  });
  it('opens code, markdown and images; reveals in Finder; refreshes on files.changed', async () => {
    const client = createFakeHost({
      'files.tree': () => tree,
      'files.read': ({ path }) => ({ kind: 'text', text: path === 'README.md' ? '# IDX' : 'export const hi = 1' }),
    });
    const { user } = renderWithIdx(<FilesView projectId="p1" />, { client, state });
    await user.click(await screen.findByRole('treeitem', { name: 'src' }));
    await user.click(screen.getByRole('treeitem', { name: 'greet.js' }));
    expect(await screen.findByTestId('code-block')).toHaveTextContent('export const hi = 1');
    await user.click(screen.getByRole('treeitem', { name: 'README.md' }));
    expect(await screen.findByRole('heading', { name: 'IDX' })).toBeInTheDocument();
    await user.click(screen.getByRole('treeitem', { name: 'shot.png' }));
    expect(screen.getByRole('img', { name: 'shot.png' })).toHaveAttribute('src', 'idx-file://local/work/idx/shot.png');
    await user.click(screen.getByRole('button', { name: 'Reveal in Finder' }));
    expect(window.idx.revealInFinder).toHaveBeenCalledWith('/work/idx/shot.png');
    await user.click(screen.getByRole('button', { name: 'Open in Cursor' }));
    expect(window.idx.openInEditor).toHaveBeenCalledWith('/work/idx/shot.png', 'cursor');
    const before = client.calls.filter((c) => c.method === 'files.tree').length;
    act(() => client.emit('files.changed', { projectId: 'p1', paths: ['new.txt'] }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'files.tree').length).toBe(before + 1));
    expect(client.calls.some((c) => c.method === 'files.watch')).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/panel/FilesView`
Expected: FAIL with "Failed to resolve import './FilesView'"

- [ ] **Step 3: Implement**

`src/panel/FileTree.tsx`:
```tsx
import { ChevronRight, File, Folder } from 'lucide-react';
import { useState } from 'react';
import type { FileNode } from '../host/rpc';
import { cn } from '../lib/cn';

function Node({ node, depth, selected, onSelect }: { node: FileNode; depth: number; selected: string | null; onSelect: (p: string) => void }) {
  const [open, setOpen] = useState(false);
  const isDir = node.kind === 'dir';
  const dim = node.name.startsWith('.');
  return (
    <li role="none">
      <button
        type="button"
        role="treeitem"
        aria-expanded={isDir ? open : undefined}
        aria-selected={node.path === selected}
        onClick={() => (isDir ? setOpen(!open) : onSelect(node.path))}
        style={{ paddingInlineStart: `calc(var(--idx-size-spacing) * ${2 + depth * 3})` }}
        className={cn(
          'flex h-control-xs w-full items-center gap-1.5 rounded-sm pr-2 text-left text-xs transition-quick hover:bg-hover',
          node.path === selected && 'bg-hover text-foreground',
          dim && 'text-muted-foreground/60',
        )}
      >
        {isDir ? <ChevronRight aria-hidden className={cn('size-icon-status', open && 'rotate-90')} /> : <span aria-hidden className="size-icon-status" />}
        {isDir ? <Folder aria-hidden className="size-icon-sm text-muted-foreground" /> : <File aria-hidden className="size-icon-sm text-muted-foreground" />}
        <span className="truncate">{node.name}</span>
      </button>
      {isDir && open && node.children ? (
        <ul role="group">{node.children.map((c) => <Node key={c.path} node={c} depth={depth + 1} selected={selected} onSelect={onSelect} />)}</ul>
      ) : null}
    </li>
  );
}

export function FileTree({ nodes, selected, onSelect }: { nodes: FileNode[]; selected: string | null; onSelect: (p: string) => void }) {
  return (
    <ul role="tree" aria-label="Project files" className="flex flex-col p-1">
      {nodes.map((n) => <Node key={n.path} node={n} depth={0} selected={selected} onSelect={onSelect} />)}
    </ul>
  );
}
```
The inline `paddingInlineStart` uses the spacing token through `var(--idx-size-spacing)`, so the guard passes because it contains no `px` or `#`.

`src/panel/FilePreview.tsx`:
```tsx
import { FileQuestion } from 'lucide-react';
import { CodeBlock } from '../chat/CodeBlock';
import { Markdown } from '../chat/Markdown';
import { fileUrl, joinPath } from '../lib/fileUrl';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { AsyncBoundary, EmptyState, SkeletonList } from '../ui';

export type PreviewKind = 'markdown' | 'image' | 'video' | 'pdf' | 'code';
export function previewKind(path: string): PreviewKind {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (['md', 'mdx', 'markdown'].includes(ext)) return 'markdown';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic'].includes(ext)) return 'image';
  if (['mp4', 'mov', 'webm', 'm4v'].includes(ext)) return 'video';
  if (ext === 'pdf') return 'pdf';
  return 'code';
}
const LANG: Record<string, string> = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'tsx', jsx: 'jsx', json: 'json', css: 'css', html: 'html', py: 'python', sh: 'bash', yml: 'yaml', yaml: 'yaml', toml: 'toml', rs: 'rust', go: 'go', swift: 'swift', sql: 'sql' };
export const langFor = (path: string): string | undefined => LANG[path.split('.').pop()?.toLowerCase() ?? ''];

export function FilePreview({ projectId, root, path }: { projectId: string; root: string; path: string }) {
  const client = useClient();
  const kind = previewKind(path);
  const abs = joinPath(root, path);
  const text = useAsync(
    () => (kind === 'markdown' || kind === 'code' ? client.call('files.read', { projectId, path }) : Promise.resolve(null)),
    [projectId, path, kind],
  );
  if (kind === 'image') return <img src={fileUrl(abs)} alt={path.split('/').pop() ?? path} className="m-auto max-h-full max-w-full object-contain p-3" />;
  if (kind === 'video') return <video src={fileUrl(abs)} controls className="m-auto max-h-full max-w-full p-3" />;
  if (kind === 'pdf') return <iframe title={path} src={fileUrl(abs)} className="min-h-0 w-full flex-1 border-0" />;
  return (
    <AsyncBoundary status={text.status} error={text.error} isEmpty={!text.data} onRetry={text.retry} errorTitle="Couldn't read this file"
      skeleton={<div className="p-3"><SkeletonList rows={6} rowClassName="h-control-xs" label="Loading file" /></div>}
      empty={<EmptyState compact icon={FileQuestion} title="Nothing to show" />}>
      {text.data?.kind === 'binary' ? (
        <EmptyState compact icon={FileQuestion} title="No preview for this file type" description={text.data.mime} />
      ) : text.data?.kind === 'text' ? (
        kind === 'markdown'
          ? <div className="overflow-y-auto p-4"><Markdown text={text.data.text} /></div>
          : <div className="overflow-auto px-2"><CodeBlock code={text.data.text} lang={langFor(path)} lineNumbers /></div>
      ) : null}
    </AsyncBoundary>
  );
}
```
`src/panel/FilesView.tsx`:
```tsx
import { Code, FolderOpen, FolderTree } from 'lucide-react';
import { useEffect, useState } from 'react';
import { preload } from '../host/preload';
import { joinPath } from '../lib/fileUrl';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { AsyncBoundary, EmptyState, IconButton, SkeletonList } from '../ui';
import { FilePreview } from './FilePreview';
import { FileTree } from './FileTree';

export { previewKind } from './FilePreview';

export function FilesView({ projectId }: { projectId: string }) {
  const client = useClient();
  const root = useIdx((s) => s.projects[projectId]?.path ?? '');
  const [version, setVersion] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const tree = useAsync(() => client.call('files.tree', { projectId }), [projectId, version]);

  useEffect(() => {
    void client.call('files.watch', { projectId }).catch(() => {});
    return client.on('files.changed', (e) => { if (e.projectId === projectId) setVersion((v) => v + 1); });
  }, [client, projectId]);

  const abs = selected ? joinPath(root, selected) : null;
  return (
    <div className="flex min-h-0 flex-1">
      <section aria-label="Preview" className="flex min-w-0 flex-1 flex-col border-r border-border">
        {selected && abs ? (
          <>
            <div className="flex h-control items-center gap-1 border-b border-border px-2">
              <span className="min-w-0 flex-1 truncate font-mono text-2xs text-muted-foreground">{selected}</span>
              <IconButton label="Reveal in Finder" size="xs" variant="ghost-muted" onClick={() => void preload().revealInFinder(abs)}><FolderOpen /></IconButton>
              <IconButton label="Open in Cursor" size="xs" variant="ghost-muted" onClick={() => void preload().openInEditor(abs, 'cursor')}><Code /></IconButton>
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-auto"><FilePreview projectId={projectId} root={root} path={selected} /></div>
          </>
        ) : (
          <EmptyState compact icon={FolderTree} title="Pick a file to preview" />
        )}
      </section>
      <div className="w-file-tree shrink-0 overflow-y-auto">
        <AsyncBoundary status={tree.status} error={tree.error} isEmpty={!tree.data || tree.data.length === 0} onRetry={tree.retry} errorTitle="Files didn't load"
          skeleton={<div className="p-2"><SkeletonList rows={8} rowClassName="h-control-xs" label="Loading files" /></div>}
          empty={<EmptyState compact icon={FolderTree} title="This project has no files yet" />}>
          <FileTree nodes={tree.data ?? []} selected={selected} onSelect={setSelected} />
        </AsyncBoundary>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/panel src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/panel
git commit -m "feat(panel): files tree with md/image/video/pdf/code preview and Finder/Cursor"
```

---

### Task 26: Diff view (per turn, unified and split, read-only)

**Files:**
- Create: `src/panel/diff.ts`, `src/panel/DiffView.tsx`
- Test: `src/panel/diff.test.ts`, `src/panel/DiffView.test.tsx`

**Interfaces:**
- Consumes: `session.diff`, `diffTarget`, active session messages (`files_changed` parts), `Tabs`.
- Produces: `DiffLine`, `Hunk`, `parsePatch(patch): Hunk[]`, `SplitRow`, `toSplitRows(hunk): SplitRow[]`, `turnsWithChanges(messages): {messageId, files: number}[]`, `DiffView({projectId})`.

- [ ] **Step 1: Write the failing tests**

`src/panel/diff.test.ts`:
```ts
import { expect, it } from 'vitest';
import { parsePatch, toSplitRows } from './diff';

const patch = ['--- a/greet.js', '+++ b/greet.js', '@@ -1,3 +1,4 @@', ' const a = 1', '-const b = 2', '+const b = 3', '+const c = 4', ' export {}', ''].join('\n');

it('parses hunks with line numbers', () => {
  const [h] = parsePatch(patch);
  expect(h!.lines.map((l) => [l.kind, l.oldNo, l.newNo, l.text])).toEqual([
    ['ctx', 1, 1, 'const a = 1'],
    ['del', 2, null, 'const b = 2'],
    ['add', null, 2, 'const b = 3'],
    ['add', null, 3, 'const c = 4'],
    ['ctx', 3, 4, 'export {}'],
  ]);
});
it('pairs deletions with additions for split view', () => {
  const rows = toSplitRows(parsePatch(patch)[0]!);
  expect(rows.map((r) => [r.left?.text ?? null, r.right?.text ?? null])).toEqual([
    ['const a = 1', 'const a = 1'],
    ['const b = 2', 'const b = 3'],
    [null, 'const c = 4'],
    ['export {}', 'export {}'],
  ]);
});
```
`src/panel/DiffView.test.tsx`:
```tsx
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DiffView } from './DiffView';

const patch = '@@ -1,1 +1,1 @@\n-old\n+new\n';
const base = (withChanges: boolean) => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
  messages: { s1: withChanges ? [makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [{ type: 'files_changed', files: [{ path: 'greet.js', add: 1, del: 1 }] }] })] : [] },
});

describe('DiffView', () => {
  it('empty when the session has no changes', () => {
    renderWithIdx(<DiffView projectId="p1" />, { state: base(false) });
    expect(screen.getByRole('status')).toHaveTextContent('No changes in this session yet');
  });
  it('error with retry', async () => {
    const client = createFakeHost({ 'session.diff': () => Promise.reject(new Error('not a git repo')) });
    renderWithIdx(<DiffView projectId="p1" />, { client, state: base(true) });
    expect(await screen.findByRole('alert')).toHaveTextContent('not a git repo');
  });
  it('unified then split for the latest turn', async () => {
    const client = createFakeHost({ 'session.diff': () => [{ path: 'greet.js', patch, add: 1, del: 1 }] });
    const { user } = renderWithIdx(<DiffView projectId="p1" />, { client, state: base(true) });
    expect(screen.getByRole('status', { name: 'Loading diff' })).toBeInTheDocument();
    expect(await screen.findByText('greet.js')).toBeInTheDocument();
    expect(client.calls[0]).toEqual({ method: 'session.diff', params: { sessionId: 's1', messageId: 'a1' } });
    expect(screen.getAllByTestId('diff-row').map((r) => r.dataset.kind)).toEqual(['del', 'add']);
    await user.click(screen.getByRole('tab', { name: 'Split' }));
    expect(screen.getAllByTestId('split-row')).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @idx/renderer test src/panel/diff src/panel/DiffView`
Expected: FAIL with "Failed to resolve import './diff'"

- [ ] **Step 3: Implement**

`src/panel/diff.ts`:
```ts
import type { Message } from '@idx/protocol';

export interface DiffLine { kind: 'add' | 'del' | 'ctx'; text: string; oldNo: number | null; newNo: number | null }
export interface Hunk { header: string; lines: DiffLine[] }
export interface SplitRow { left: DiffLine | null; right: DiffLine | null }

export function parsePatch(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  let cur: Hunk | null = null;
  let o = 0;
  let n = 0;
  for (const raw of patch.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (h) {
      cur = { header: raw, lines: [] };
      hunks.push(cur);
      o = Number(h[1]);
      n = Number(h[2]);
      continue;
    }
    if (!cur || raw.startsWith('\\')) continue;
    if (raw.startsWith('+')) cur.lines.push({ kind: 'add', text: raw.slice(1), oldNo: null, newNo: n++ });
    else if (raw.startsWith('-')) cur.lines.push({ kind: 'del', text: raw.slice(1), oldNo: o++, newNo: null });
    else if (raw.startsWith(' ')) cur.lines.push({ kind: 'ctx', text: raw.slice(1), oldNo: o++, newNo: n++ });
  }
  return hunks;
}

export function toSplitRows(h: Hunk): SplitRow[] {
  const rows: SplitRow[] = [];
  let dels: DiffLine[] = [];
  let adds: DiffLine[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) rows.push({ left: dels[i] ?? null, right: adds[i] ?? null });
    dels = [];
    adds = [];
  };
  for (const l of h.lines) {
    if (l.kind === 'del') { if (adds.length) flush(); dels.push(l); }
    else if (l.kind === 'add') adds.push(l);
    else { flush(); rows.push({ left: l, right: l }); }
  }
  flush();
  return rows;
}

export function turnsWithChanges(messages: readonly Message[]): { messageId: string; files: number }[] {
  return messages.flatMap((m) =>
    m.parts.flatMap((p) => (p.type === 'files_changed' ? [{ messageId: m.id, files: p.files.length }] : [])),
  );
}
```
`src/panel/DiffView.tsx`:
```tsx
import { ChevronRight, FileDiff } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { FileDiff as FileDiffData } from '../host/rpc';
import { cn } from '../lib/cn';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { EMPTY_MESSAGES } from '../store/store';
import { AsyncBoundary, DropdownMenu, Button, EmptyState, SkeletonList, Tabs } from '../ui';
import { type DiffLine, parsePatch, toSplitRows, turnsWithChanges } from './diff';

const tone = { add: 'bg-diff-add-surface border-l-3 border-diff-add', del: 'bg-diff-del-surface border-l-3 border-diff-del', ctx: 'border-l-3 border-transparent' } as const;
const num = 'w-10 shrink-0 select-none pr-2 text-right text-well-muted tabular-nums';

function Cell({ line }: { line: DiffLine | null }) {
  if (!line) return <div className="min-w-0 flex-1 bg-hover" />;
  return (
    <div className={cn('flex min-w-0 flex-1', tone[line.kind])}>
      <span className={num}>{line.kind === 'add' ? line.newNo : line.oldNo}</span>
      <span className="whitespace-pre">{line.text}</span>
    </div>
  );
}

function FileSection({ file, mode }: { file: FileDiffData; mode: 'unified' | 'split' }) {
  const [open, setOpen] = useState(true);
  const hunks = useMemo(() => parsePatch(file.patch), [file.patch]);
  return (
    <section className="border-b border-border">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex h-control w-full items-center gap-2 px-3 text-left text-xs">
        <ChevronRight aria-hidden className={cn('size-icon-status', open && 'rotate-90')} />
        <span className="min-w-0 flex-1 truncate font-mono">{file.path}</span>
        <span className="text-success-foreground tabular-nums">+{file.add}</span>
        <span className="text-error-foreground tabular-nums">−{file.del}</span>
      </button>
      {open ? (
        <div className="overflow-x-auto bg-well font-mono text-code-inline text-well-foreground">
          {hunks.map((h) => (
            <div key={h.header}>
              <div className="px-3 py-1 text-well-muted">{h.header}</div>
              {mode === 'unified'
                ? h.lines.map((l, i) => (
                    <div key={i} data-testid="diff-row" data-kind={l.kind} className={cn('flex', tone[l.kind])}>
                      <span className={num}>{l.oldNo ?? ''}</span>
                      <span className={num}>{l.newNo ?? ''}</span>
                      <span className="whitespace-pre">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}{l.text}</span>
                    </div>
                  ))
                : toSplitRows(h).map((r, i) => (
                    <div key={i} data-testid="split-row" className="flex">
                      <Cell line={r.left} />
                      <Cell line={r.right} />
                    </div>
                  ))}
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function DiffView({ projectId }: { projectId: string }) {
  const client = useClient();
  const sessionId = useIdx((s) => (s.activeProjectId === projectId ? selectActiveSessionId(s) : null));
  const messages = useIdx((s) => (sessionId ? s.messages[sessionId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const target = useIdx((s) => s.diffTarget);
  const turns = useMemo(() => turnsWithChanges(messages), [messages]);
  const [picked, setPicked] = useState<string | null>(null);
  const [mode, setMode] = useState<'unified' | 'split'>('unified');
  const messageId = (target?.sessionId === sessionId ? target.messageId : null) ?? picked ?? turns.at(-1)?.messageId ?? null;
  const diff = useAsync(
    () => (sessionId && messageId ? client.call('session.diff', { sessionId, messageId }) : Promise.resolve([])),
    [sessionId, messageId],
  );

  if (!sessionId || turns.length === 0) return <EmptyState compact icon={FileDiff} title="No changes in this session yet" />;
  const turnIndex = turns.findIndex((t) => t.messageId === messageId);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-control items-center gap-2 border-b border-border px-2">
        <DropdownMenu label="Turn" entries={turns.map((t, i) => ({ kind: 'item', id: t.messageId, label: `Turn ${i + 1} · ${t.files} files`, checked: t.messageId === messageId, onSelect: () => setPicked(t.messageId) }))}
          trigger={(p) => <Button {...p} size="xs" variant="ghost">{turnIndex === turns.length - 1 ? 'Latest turn' : `Turn ${turnIndex + 1}`}</Button>} />
        <div className="flex-1" />
        <Tabs label="Diff layout" value={mode} onValueChange={setMode} items={[{ value: 'unified', label: 'Unified' }, { value: 'split', label: 'Split' }]} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <AsyncBoundary status={diff.status} error={diff.error} isEmpty={!diff.data || diff.data.length === 0} onRetry={diff.retry} errorTitle="Diff didn't load"
          skeleton={<div className="p-3"><SkeletonList rows={4} rowClassName="h-control" label="Loading diff" /></div>}
          empty={<EmptyState compact icon={FileDiff} title="This turn changed no files" />}>
          {(diff.data ?? []).map((f) => <FileSection key={f.path} file={f} mode={mode} />)}
        </AsyncBoundary>
      </div>
    </div>
  );
}
```
In the test, `turns.at(-1)` resolves to `a1`, so the call params match.

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/panel src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/panel
git commit -m "feat(panel): per-turn diff view with unified and split modes"
```

---

### Task 27: Terminal panel (xterm 6 with WebGL and a DOM fallback)

**Files:**
- Create: `src/panel/TerminalPanel.tsx`
- Test: `src/panel/TerminalPanel.test.tsx`

**Interfaces:**
- Consumes: `terminal.write/resize`, the `terminal.data` event, `actions.openTerminal`, `terminalTheme`, `terminalFont` (tokens), `useTheme`.
- Produces: `TerminalView({terminalId})` and `TerminalPanel({projectId})`.

- [ ] **Step 1: Write the failing test**

```tsx
import { act, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { renderWithIdx } from '../test/render';

const h = vi.hoisted(() => ({ terms: [] as { write: ReturnType<typeof vi.fn>; data?: (d: string) => void }[] }));
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 100; rows = 30;
    write = vi.fn();
    constructor() { h.terms.push(this); }
    loadAddon() {}
    open() {}
    onData(cb: (d: string) => void) { (this as unknown as { data: typeof cb }).data = cb; return { dispose() {} }; }
    dispose() {}
  },
}));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit() {} } }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class { onContextLoss() {} dispose() {} } }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));
const { TerminalPanel } = await import('./TerminalPanel');

it('empty → new terminal → streams data both ways and reports size', async () => {
  const { user, client } = renderWithIdx(<TerminalPanel projectId="p1" />, { state: { activeProjectId: 'p1' } });
  expect(screen.getByRole('status')).toHaveTextContent('No terminal yet');
  await user.click(screen.getByRole('button', { name: 'New terminal' }));
  expect(client.calls[0]).toEqual({ method: 'terminal.open', params: { projectId: 'p1', cols: 80, rows: 24 } });
  expect(client.calls[1]).toEqual({ method: 'terminal.resize', params: { terminalId: 't1', cols: 100, rows: 30 } });
  act(() => client.emit('terminal.data', { terminalId: 't1', data: 'hello' }));
  expect(h.terms[0]!.write).toHaveBeenCalledWith('hello');
  act(() => h.terms[0]!.data?.('ls\r'));
  expect(client.calls.at(-1)).toEqual({ method: 'terminal.write', params: { terminalId: 't1', data: 'ls\r' } });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/panel/TerminalPanel`
Expected: FAIL with "Failed to resolve import './TerminalPanel'"

- [ ] **Step 3: Implement**

```tsx
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { terminalFont, terminalTheme } from '@idx/tokens';
import { Plus, SquareTerminal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useActions, useClient, useIdx } from '../store/context';
import { useTheme } from '../theme/theme';
import { Button, EmptyState, IconButton, Tabs } from '../ui';

const EMPTY_IDS: readonly string[] = Object.freeze([]);

export function TerminalView({ terminalId }: { terminalId: string }) {
  const client = useClient();
  const theme = useTheme((t) => t.resolved);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const term = new Terminal({ fontFamily: terminalFont.family, fontSize: terminalFont.size, lineHeight: terminalFont.lineHeight, theme: terminalTheme(theme), cursorBlink: true });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    try {
      const gl = new WebglAddon();
      gl.onContextLoss(() => gl.dispose());
      term.loadAddon(gl);
    } catch {
      // WebGL unavailable: xterm falls back to its DOM renderer.
    }
    // Spec §7: the PTY is told the size on every fit.
    const doFit = () => {
      fit.fit();
      void client.call('terminal.resize', { terminalId, cols: term.cols, rows: term.rows });
    };
    doFit();
    const off = client.on('terminal.data', (p) => { if (p.terminalId === terminalId) term.write(p.data); });
    const sub = term.onData((data) => void client.call('terminal.write', { terminalId, data }));
    const ro = new ResizeObserver(doFit);
    ro.observe(el);
    return () => { ro.disconnect(); off(); sub.dispose(); term.dispose(); };
  }, [terminalId, client, theme]);
  return <div ref={host} data-testid="terminal" className="min-h-0 flex-1 bg-well p-2" />;
}

export function TerminalPanel({ projectId }: { projectId: string }) {
  const ids = useIdx((s) => s.terminals[projectId] ?? EMPTY_IDS);
  const actions = useActions();
  const [active, setActive] = useState<string | null>(null);
  const current = ids.includes(active ?? '') ? active : ids.at(-1) ?? null;
  if (ids.length === 0 || !current) {
    return (
      <EmptyState icon={SquareTerminal} title="No terminal yet" description="Opens in the project folder."
        action={<Button size="sm" onClick={() => void actions.openTerminal()}>New terminal</Button>} />
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 px-2 py-1">
        <Tabs label="Terminals" value={current} onValueChange={setActive} items={ids.map((id, i) => ({ value: id, label: `Shell ${i + 1}` }))} />
        <IconButton label="New terminal tab" size="xs" variant="ghost-muted" onClick={() => void actions.openTerminal()}><Plus /></IconButton>
      </div>
      <TerminalView key={current} terminalId={current} />
    </div>
  );
}
```
In the test the empty state's button is named "New terminal". After the terminal opens, the "+" button is named "New terminal tab", so the names stay distinct.

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/panel src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/panel/TerminalPanel.tsx apps/renderer/src/panel/TerminalPanel.test.tsx
git commit -m "feat(panel): xterm 6 terminal tab with WebGL and per-fit PTY resize"
```

---

### Task 28: Settings (General, Appearance, Profiles, Shortcuts, About/Update)

**Files:**
- Create: `src/settings/SettingsNav.tsx`, `src/settings/SettingsView.tsx`
- Test: `src/settings/Settings.test.tsx`

**Interfaces:**
- Consumes: `usePrefs`, `useTheme`, `profile.list`, `host.version`, `preload().appVersion/update`, `SHORTCUTS`, `Kbd`, `Tabs`.
- Produces: `SettingsNav()` (replaces the sidebar while `view==='settings'`) and `SettingsView()`.

- [ ] **Step 1: Write the failing test**

```tsx
import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateStatus } from '../host/preload';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { SettingsNav } from './SettingsNav';
import { SettingsView } from './SettingsView';

const ui = <><SettingsNav /><SettingsView /></>;

describe('Settings', () => {
  it('navigates sections and goes back', async () => {
    const { user, store } = renderWithIdx(ui, { state: { view: 'settings' } });
    expect(screen.getByRole('heading', { name: 'General' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Shortcuts' }));
    expect(screen.getByRole('heading', { name: 'Shortcuts' })).toBeInTheDocument();
    expect(screen.getByText('⌘K')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to sessions' }));
    expect(store.getState().view).toBe('chat');
  });
  it('general prefs persist', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings' } });
    await user.click(screen.getByRole('tab', { name: 'Wide' }));
    expect(usePrefs.getState().chatWidth).toBe('wide');
  });
  it('appearance radio sets the theme', async () => {
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'appearance' } });
    await user.click(screen.getByRole('radio', { name: 'Light' }));
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getByRole('radio', { name: 'Light' })).toBeChecked();
  });
  it('profiles: loading, error, populated with masked env', async () => {
    let fail = true;
    const client = createFakeHost({ 'profile.list': () => (fail ? Promise.reject(new Error('nope')) : [makeProfile({ label: 'Bedrock', env: { CLAUDE_CODE_USE_BEDROCK: '1' } })]) });
    const { user } = renderWithIdx(ui, { client, state: { view: 'settings', settingsSection: 'profiles' } });
    expect(screen.getByRole('status', { name: 'Loading profiles' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('nope');
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Bedrock')).toBeInTheDocument();
    expect(screen.getByText('CLAUDE_CODE_USE_BEDROCK=••••')).toBeInTheDocument();
  });
  it('about shows versions and drives updates', async () => {
    let push: (s: UpdateStatus) => void = () => {};
    vi.mocked(window.idx.update.onStatus).mockImplementation((cb) => { push = cb; return () => {}; });
    const { user } = renderWithIdx(ui, { state: { view: 'settings', settingsSection: 'about' } });
    expect(await screen.findByText('0.0.0-test')).toBeInTheDocument();
    expect(screen.getByText('0.1.0-test')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(window.idx.update.check).toHaveBeenCalled();
    act(() => push({ state: 'ready', version: '0.2.0' }));
    await user.click(screen.getByRole('button', { name: 'Restart to update' }));
    expect(window.idx.update.install).toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/settings`
Expected: FAIL with "Failed to resolve import './SettingsNav'"

- [ ] **Step 3: Implement**

`src/settings/SettingsNav.tsx`:
```tsx
import { ArrowLeft, Info, Keyboard, Palette, SlidersHorizontal, UserRound } from 'lucide-react';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import type { SettingsSection } from '../store/store';

export const SECTIONS: { id: SettingsSection; label: string; icon: typeof Info }[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'profiles', label: 'Profiles', icon: UserRound },
  { id: 'shortcuts', label: 'Shortcuts', icon: Keyboard },
  { id: 'about', label: 'About & updates', icon: Info },
];

export function SettingsNav() {
  const current = useIdx((s) => s.settingsSection);
  const actions = useActions();
  return (
    <nav aria-label="Settings" className="surface-grain flex h-full w-full flex-col gap-0.5 border-r border-sidebar-border bg-sidebar p-2 text-sidebar-foreground">
      {SECTIONS.map((s) => (
        <button key={s.id} type="button" aria-current={s.id === current || undefined} onClick={() => actions.openSettings(s.id)}
          className={cn('flex h-control items-center gap-2 rounded-md px-2 text-sm transition-quick [&_svg]:size-icon [&_svg]:text-sidebar-muted-foreground',
            s.id === current ? 'bg-sidebar-row-active' : 'hover:bg-sidebar-row-hover')}>
          <s.icon aria-hidden />{s.label === 'About & updates' ? 'About' : s.label}
        </button>
      ))}
      <div className="flex-1" />
      <button type="button" onClick={() => actions.closeSettings()} className="flex h-control items-center gap-2 rounded-md px-2 text-sm hover:bg-sidebar-row-hover">
        <ArrowLeft aria-hidden className="size-icon" />Back to sessions
      </button>
    </nav>
  );
}
```
`src/settings/SettingsView.tsx`:
```tsx
import { SHORTCUTS } from '../keys/shortcuts';
import { Monitor, Moon, Sun, UserRound } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { preload, type UpdateStatus } from '../host/preload';
import { cn } from '../lib/cn';
import { useAsync } from '../lib/useAsync';
import { useClient, useIdx } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { type ThemePreference, useTheme } from '../theme/theme';
import { AsyncBoundary, Badge, Button, EmptyState, Kbd, SkeletonList, Tabs } from '../ui';

function Row({ label, description, children }: { label: string; description?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-session-card items-center gap-4 border-b border-border px-4 py-3 last:border-b-0">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{label}</p>
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </div>
  );
}
const Card = ({ children }: { children: ReactNode }) => <div className="rounded-xl border border-border bg-card">{children}</div>;

function General() {
  const prefs = usePrefs();
  return (
    <Card>
      <Row label="Default permission mode" description="Used for new sessions.">
        <Tabs label="Default permission mode" value={prefs.defaultMode} onValueChange={(v) => prefs.update({ defaultMode: v })}
          items={[{ value: 'ask', label: 'Ask first' }, { value: 'plan', label: 'Plan only' }, { value: 'auto', label: 'Auto-approve' }]} />
      </Row>
      <Row label="Chat width" description="How wide the transcript can grow.">
        <Tabs label="Chat width" value={prefs.chatWidth} onValueChange={(v) => prefs.update({ chatWidth: v })}
          items={[{ value: 'normal', label: 'Normal' }, { value: 'wide', label: 'Wide' }, { value: 'full', label: 'Full' }]} />
      </Row>
    </Card>
  );
}

const SCHEMES: { value: ThemePreference; label: string; icon: typeof Sun; preview: 'light' | 'dark' | null }[] = [
  { value: 'system', label: 'System', icon: Monitor, preview: null },
  { value: 'light', label: 'Light', icon: Sun, preview: 'light' },
  { value: 'dark', label: 'Dark', icon: Moon, preview: 'dark' },
];
function Appearance() {
  const pref = useTheme((t) => t.preference);
  const set = useTheme((t) => t.setPreference);
  return (
    <div role="radiogroup" aria-label="Color scheme" className="grid grid-cols-3 gap-3">
      {SCHEMES.map((s) => (
        <label key={s.value} className={cn('flex cursor-pointer flex-col gap-2 rounded-xl border p-2', pref === s.value ? 'border-ring' : 'border-border')}>
          <div data-theme={s.preview ?? undefined} className="flex h-session-card overflow-hidden rounded-lg border border-border bg-background">
            <div className="w-1/3 bg-sidebar" />
            <div className="flex flex-1 flex-col justify-end gap-1 p-2">
              <div className="h-2 w-2/3 self-end rounded-sm bg-message" />
              <div className="h-2 w-1/2 rounded-sm bg-muted-foreground/30" />
              <div className="h-2 w-6 self-end rounded-full bg-primary" />
            </div>
          </div>
          <span className="flex items-center gap-2 text-sm">
            <input type="radio" name="scheme" className="accent-primary" checked={pref === s.value} onChange={() => set(s.value)} aria-label={s.label} />
            <s.icon aria-hidden className="size-icon-sm text-muted-foreground" />{s.label}
          </span>
        </label>
      ))}
    </div>
  );
}

function Profiles() {
  const client = useClient();
  const profiles = useAsync(() => client.call('profile.list', {}), []);
  return (
    <AsyncBoundary status={profiles.status} error={profiles.error} isEmpty={!profiles.data || profiles.data.length === 0} onRetry={profiles.retry}
      errorTitle="Profiles didn't load" skeleton={<SkeletonList rows={2} label="Loading profiles" />}
      empty={<EmptyState compact icon={UserRound} title="No profiles configured" description="The personal profile uses your normal login." />}>
      <Card>
        {(profiles.data ?? []).map((p) => (
          <Row key={p.id} label={p.label} description={Object.keys(p.env).length ? undefined : 'No extra environment'}>
            <div className="flex flex-col items-end gap-1">
              <Badge>{p.provider}</Badge>
              {Object.keys(p.env).map((k) => <code key={k} className="font-mono text-2xs text-muted-foreground">{`${k}=••••`}</code>)}
            </div>
          </Row>
        ))}
      </Card>
    </AsyncBoundary>
  );
}

function Shortcuts() {
  return (
    <Card>
      {SHORTCUTS.map((s) => <Row key={s.id} label={s.label}><Kbd keys={s.keys} /></Row>)}
    </Card>
  );
}

function About() {
  const client = useClient();
  const host = useAsync(() => client.call('host.version', {}), []);
  const [status, setStatus] = useState<UpdateStatus>({ state: 'idle' });
  useEffect(() => preload().update.onStatus(setStatus), []);
  return (
    <Card>
      <Row label="IDX"><span className="text-sm tabular-nums">{preload().appVersion}</span></Row>
      <Row label="Host"><span className="text-sm tabular-nums">{host.data?.version ?? '…'}</span></Row>
      <Row label="Updates" description={
        status.state === 'ready' ? `Version ${status.version} is ready.` :
        status.state === 'available' || status.state === 'downloading' ? `Downloading ${status.version}…` :
        status.state === 'error' ? status.message : status.state === 'none' ? "You're up to date." : undefined}>
        {status.state === 'ready'
          ? <Button size="sm" onClick={() => preload().update.install()}>Restart to update</Button>
          : <Button size="sm" variant="outline" disabled={status.state === 'checking'} onClick={() => void preload().update.check()}>Check for updates</Button>}
      </Row>
    </Card>
  );
}

const TITLES = { general: 'General', appearance: 'Appearance', profiles: 'Profiles', shortcuts: 'Shortcuts', about: 'About' } as const;
const BODY = { general: General, appearance: Appearance, profiles: Profiles, shortcuts: Shortcuts, about: About } as const;

export function SettingsView() {
  const section = useIdx((s) => s.settingsSection);
  const Body = BODY[section];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-chat flex-col gap-4 px-gutter py-8">
        <h1 className="text-xl font-semibold">{TITLES[section]}</h1>
        <Body />
      </div>
    </div>
  );
}
```
Fix the nav label inline. The code above uses `s.label === 'About & updates' ? 'About' : s.label`, which is redundant. Set `SECTIONS`' about label to `'About'` and render `{s.label}` directly.

- [ ] **Step 4: Run tests and the guard**

Run: `pnpm --filter @idx/renderer test src/settings src/lib/tokenGuard`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add apps/renderer/src/settings
git commit -m "feat(settings): general, appearance, profiles, shortcuts, about/update"
```

---

### Task 29: App composition, global shortcuts, boot states and the final gate

**Files:**
- Create: `src/app/ChatView.tsx`, `src/app/ErrorBoundary.tsx`, `src/app/useGlobalShortcuts.ts`
- Modify: `src/app/App.tsx` (replace the placeholder), `src/app/App.test.tsx` (replace)
- Test: `src/app/App.test.tsx`

**Interfaces:**
- Consumes: everything above.
- Produces: `App({client?, store?})`, the renderer entry used by desktop through `apps/renderer/index.html` and `dist/index.html`.

- [ ] **Step 1: Write the failing test**

```tsx
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { createFakeHost } from '../test/fakeHost';
import { makeAttention, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { createIdxStore } from '../store/store';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
vi.mock('@xterm/xterm', () => ({ Terminal: class {} }));
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class {} }));
vi.mock('@xterm/addon-webgl', () => ({ WebglAddon: class {} }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));
const { App } = await import('./App');

const populated = () => createFakeHost({
  'project.list': () => [makeProject({ id: 'p1', name: 'idx' }), makeProject({ id: 'p2', name: 'site' })],
  'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1', 'p2'], activeProjectId: 'p1', layout: {} } as never],
  'session.list': ({ projectId }) => (projectId === 'p2' ? [makeSession({ id: 's2', projectId: 'p2', title: 'Deploy' })] : []),
  'attention.list': () => [makeAttention({ sessionId: 's2', projectId: 'p2' })],
  'profile.list': () => [makeProfile()],
});

describe('App', () => {
  it('shows boot skeleton, then the shell', async () => {
    mockMatchMedia(() => true);
    render(<App client={populated()} store={createIdxStore('w1')} />);
    expect(screen.getByRole('status', { name: `Starting ${PRODUCT_NAME}` })).toBeInTheDocument();
    expect(await screen.findByRole('tab', { name: /idx/ })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Sessions' })).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'Composer' })).toBeInTheDocument();
  });
  it('boot error offers retry', async () => {
    let fail = true;
    const client = createFakeHost({ 'project.list': () => (fail ? Promise.reject(new Error('ECONNREFUSED')) : []) });
    render(<App client={client} store={createIdxStore('w1')} />);
    expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach the IDX host");
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No projects yet')).toBeInTheDocument();
  });
  it('global shortcuts: ⌘K, ⌘2, ⌘⇧U, ⌘,', async () => {
    mockMatchMedia(() => true);
    const store = createIdxStore('w1');
    render(<App client={populated()} store={store} />);
    await screen.findByRole('tab', { name: /idx/ });
    act(() => { fireEvent.keyDown(window, { key: 'k', metaKey: true }); });
    expect(screen.getByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
    act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
    await act(async () => { fireEvent.keyDown(window, { key: '2', metaKey: true }); });
    expect(store.getState().activeProjectId).toBe('p2');
    await act(async () => { fireEvent.keyDown(window, { key: 'u', metaKey: true, shiftKey: true }); });
    expect(store.getState().activeSessionByProject.p2).toBe('s2');
    act(() => { fireEvent.keyDown(window, { key: ',', metaKey: true }); });
    expect(screen.getByRole('navigation', { name: 'Settings' })).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `pnpm --filter @idx/renderer test src/app`
Expected: FAIL. The placeholder App has no `client` prop and no shell.

- [ ] **Step 3: Implement**

`src/app/ErrorBoundary.tsx`:
```tsx
import { Bug } from 'lucide-react';
import { Component, type ReactNode } from 'react';
import { Button, EmptyState } from '../ui';

export class ErrorBoundary extends Component<{ children: ReactNode; label: string }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <EmptyState tone="error" icon={Bug} title={`${this.props.label} hit a problem`} description={this.state.error.message}
        action={<Button size="sm" variant="outline" onClick={() => this.setState({ error: null })}>Reload view</Button>} />
    );
  }
}
```
`src/app/ChatView.tsx`:
```tsx
import { FolderPlus, Rocket } from 'lucide-react';
import { Transcript } from '../chat/Transcript';
import { Composer } from '../composer/Composer';
import { useActions, useIdx } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button, EmptyState } from '../ui';
import { ErrorBoundary } from './ErrorBoundary';

export function ChatView() {
  const projectId = useIdx((s) => s.activeProjectId);
  const sessionId = useIdx(selectActiveSessionId);
  const actions = useActions();
  if (!projectId) {
    return (
      <EmptyState icon={Rocket} title="No projects yet" description="Start a throwaway sandbox or add a folder you already work in."
        action={<div className="flex gap-2">
          <Button onClick={() => void actions.createSandbox()}>New sandbox</Button>
          <Button variant="outline" onClick={() => void actions.addFolder()}><FolderPlus />Add folder</Button>
        </div>} />
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <ErrorBoundary label="The transcript"><Transcript sessionId={sessionId} /></ErrorBoundary>
      </div>
      <Composer />
    </div>
  );
}
```
`src/app/useGlobalShortcuts.ts`:
```ts
import { useShortcuts } from '../keys/shortcuts';
import { useActions, useIdxStore } from '../store/context';

export function useGlobalShortcuts() {
  const actions = useActions();
  const store = useIdxStore();
  useShortcuts({
    palette: () => actions.setPaletteOpen(true),
    'attention.next': () => actions.jumpToNextAttention(),
    'session.new': () => void actions.newSession(),
    'session.close': () => actions.closeSession(),
    'settings.open': () => actions.openSettings(),
    'panel.toggle': () => actions.togglePanel(),
    'sidebar.toggle': () => actions.toggleSidebar(),
    'project.switch': (i) => {
      const id = store.getState().windowProjectIds[i ?? 0];
      if (id) void actions.openProject(id);
    },
  });
}
```
`src/app/App.tsx`:
```tsx
import { PlugZap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createHostClient } from '../host/client';
import { preload } from '../host/preload';
import type { HostClient } from '../host/rpc';
import { CommandPalette } from '../palette/CommandPalette';
import { BrowserView } from '../panel/BrowserView';
import { DiffView } from '../panel/DiffView';
import { FilesView } from '../panel/FilesView';
import { RightPanel } from '../panel/RightPanel';
import { TerminalPanel } from '../panel/TerminalPanel';
import { SettingsNav } from '../settings/SettingsNav';
import { SettingsView } from '../settings/SettingsView';
import { AppShell } from '../shell/AppShell';
import { ProjectStrip } from '../shell/ProjectStrip';
import { TopBar } from '../shell/TopBar';
import { NeedsYouRail } from '../sidebar/NeedsYouRail';
import { Sidebar } from '../sidebar/Sidebar';
import { IdxProvider, useClient, useIdx, useIdxStore } from '../store/context';
import { hydrate } from '../store/hydrate';
import { createIdxStore, type IdxStore } from '../store/store';
import { usePrefs } from '../theme/prefs';
import { Button, EmptyState, Skeleton, ToastViewport } from '../ui';
import { ChatView } from './ChatView';
import { ErrorBoundary } from './ErrorBoundary';
import { useGlobalShortcuts } from './useGlobalShortcuts';

function useHydration() {
  const client = useClient();
  const store = useIdxStore();
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let off: () => void = () => {};
    void hydrate(client, store).then((f) => { if (cancelled) f(); else off = f; });
    return () => { cancelled = true; off(); };
  }, [client, store, nonce]);
  return () => setNonce((n) => n + 1);
}

function Root() {
  const retry = useHydration();
  useGlobalShortcuts();
  const boot = useIdx((s) => s.boot);
  const connection = useIdx((s) => s.connection);
  const view = useIdx((s) => s.view);
  const projectId = useIdx((s) => s.activeProjectId);

  if (boot.status === 'idle' || boot.status === 'loading') {
    return (
      <div role="status" aria-label={`Starting ${PRODUCT_NAME}`} className="flex h-full flex-col">
        <div className="h-topbar border-b border-border" />
        <div className="flex flex-1">
          <div className="w-sidebar bg-sidebar p-2"><Skeleton className="h-session-card w-full rounded-md" /></div>
          <div className="flex-1" />
        </div>
      </div>
    );
  }
  if (boot.status === 'error') {
    return (
      <div className="flex h-full items-center justify-center">
        <EmptyState tone="error" icon={PlugZap} title="Can't reach the IDX host" description={boot.error}
          action={<Button onClick={retry}>Try again</Button>} />
      </div>
    );
  }
  return (
    <>
      <AppShell
        topBar={<TopBar strip={<ProjectStrip />} />}
        sidebar={view === 'settings' ? <SettingsNav /> : <Sidebar rail={<NeedsYouRail />} />}
        main={view === 'settings' ? <SettingsView /> : <ChatView />}
        panel={projectId ? (
          <ErrorBoundary label="This panel">
            <RightPanel views={{
              files: <FilesView projectId={projectId} />,
              browser: <BrowserView projectId={projectId} />,
              diff: <DiffView projectId={projectId} />,
              terminal: <TerminalPanel projectId={projectId} />,
            }} />
          </ErrorBoundary>
        ) : null}
      />
      {connection === 'closed' ? (
        <div role="status" className="fixed bottom-3 left-1/2 z-50 -translate-x-1/2 rounded-full border border-border bg-warning-surface px-3 py-1 text-xs text-warning-foreground">
          Reconnecting to the host…
        </div>
      ) : null}
      <CommandPalette />
      <ToastViewport />
    </>
  );
}

export function App({ client: injected, store: injectedStore }: { client?: HostClient; store?: IdxStore } = {}) {
  const [client] = useState(() => injected ?? createHostClient({ port: preload().hostPort, token: preload().hostToken }));
  const [store] = useState(() => injectedStore ?? createIdxStore(preload().windowId, {
    draft: { model: null, mode: usePrefs.getState().defaultMode, profileId: usePrefs.getState().defaultProfileId },
  }));
  return (
    <IdxProvider store={store} client={client}>
      <div data-testid="app-root" className="h-full">
        <Root />
      </div>
    </IdxProvider>
  );
}
```
Replace `src/app/App.test.tsx` with the test from Step 1. The Task 3 smoke assertion on `app-root` still holds.

- [ ] **Step 4: Run the full gate**

Run: `pnpm typecheck && pnpm test && pnpm build`
Expected: all packages PASS. `apps/renderer/dist/index.html` is built. The token guard passes for every `.tsx` file.

- [ ] **Step 5: Manual visual check (no screenshots are committed)**

Run `pnpm --filter @idx/renderer dev` with the host running, or open it through `pnpm dev` (desktop). Compare it against `../idx-design-refs/t3-gallery/24-thread-completed-changed-files-{dark,light}.png` and `../idx-design-refs/specimen-dark.png`. Check each of these:
- The top bar is 52px.
- The sidebar is 256px and black in dark mode.
- The user bubble has an 18px radius, and there is no assistant bubble.
- "Worked for" rows have a hairline rule.
- The composer has a 22px radius and an indigo send button.
- Code wells are dark in light mode.
- Switching System, Light and Dark in Settings swaps the theme without animated transitions.
- Resizing the window below 1000px collapses the sidebar.

- [ ] **Step 6: Commit**

```bash
git add apps/renderer/src/app
git commit -m "feat(renderer): compose shell, chat, panels, palette, settings with global shortcuts"
```

---

## Self-review

**Spec coverage (§9 and §10, plus the brief):**

| Requirement | Task |
|---|---|
| Tokens: zinc light, `#0a0a0a` dark with alpha layers, black sidebar | 1, 2 |
| Indigo accent at reference L/C (oklch computed, gamut-checked) | 1 |
| Dark code wells in both themes | 1, 17 |
| System fonts, 14/12 chrome, 32px controls, 8px radius | 1, 2, 7 |
| Hairlines, floating-only shadows, 150–200ms motion | 1, 2, 3 |
| Light, dark and system themes with override | 5 |
| Stepped skeleton pulse | 3, 7 |
| Primitives: Button, IconButton, Input, Menu, Dialog, Tooltip, Tabs, Badge, Toast, Kbd, Skeleton, EmptyState | 7–9 |
| Shell: 52px bar, traffic inset, drag-to-move | 13, 14 |
| 256px sidebar with four groups, collapse below 1000px | 13, 15 |
| Right panel: Files, Browser, Diff, Terminal | 24–27 |
| Chat transcript (bubble, prose, markdown and code, Worked-for fold, files card, streaming, thinking collapsed) | 17, 18 |
| Permission card with 1/2/3 keys | 19 |
| Composer core | 20 |
| Composer attachments, paste and ⌘⇧V | 21 |
| `@`, `/`, model, mode and profile pickers, terminal-only commands | 22 |
| Queue vs redirect | 11, 20 |
| Needs-you rail and ⌘⇧U | 16, 29 |
| ⌘K palette | 23 |
| Settings (all five sections) | 28 |
| Keyboard map | 12, 29 |
| Empty, loading and error states for every list (sidebar, transcript, files, diff, profiles, palette, rail, composer menus, terminal, browser, boot) | 7 plus each surface task |
| zustand store hydrated by RPC and events | 10, 11 |
| Token snapshot test | 2 |
| a11y roles tested (tablist, tab, tabpanel, dialog, menu, listbox, option, tree, treeitem, log, alert, status, radio, banner, main, complementary, navigation) | throughout |
| No hardcoded colours or sizes | palette reset in Task 2 and guard test in Task 6 |
| IDX copy and identity | own copy everywhere; no T3 names |

The Dock badge and notifications belong to the desktop subsystem and are out of scope here.

**Placeholder scan:** none remain.
- Three points were resolved inline in the task text: the Settings nav label in Task 28, the combobox role decision in Task 22, and the `index.ts` staging in Task 1. Executors must apply those inline instructions exactly.

**Type consistency:** these names are used identically everywhere.
- Host types: `HostClient.call/on/onStatus`, `RpcMap` keys (including the gap methods `session.messages`, `session.commands`, `session.models`, `session.diff`), `SessionEvent.type`.
- Store and action types: `Load.status`, `IdxState` fields (`activeSessionByProject`, `rightPanel`, `diffTarget`, `queued`, `terminals`, `draft`), `Actions` method names, `SendMode`.
- UI and helper types: `GlyphKind`, `MenuEntry.kind`, `ListboxOption`, `optionDomId`, `moveActive`, `PanelTab`, `AttachmentRef`.

`useIdxStore` and `useClient` are defined in Task 11 and used from Task 15 onward.

**Known risks for the executor:**
1. Confirm the current majors for zustand, shiki, react-markdown and the xterm addons when installing (Task 3).
2. If `@idx/protocol`'s client or entity shapes differ, adapt only `src/host/client.ts` and `src/host/rpc.ts`.
3. The ten protocol gaps listed at the top must land in the protocol plan before end-to-end use. Unit tests do not depend on them because they run against `FakeHost`.
