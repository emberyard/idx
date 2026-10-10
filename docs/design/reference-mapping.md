# Yantra → T3 design language mapping

> Colour values below are historical (pre IDX-11). Current palette and contrast rules: `design-language.md` §0 and `packages/tokens`.

Yantra paths are relative to `desktop/`: `css` = `src/renderer/src/assets/index.css`, `tok` = `src/shared/design/tokens.ts`, `ui/` = `src/renderer/src/components/ui/`. T3 values and citations come from `spec.md` and `t3-tokens.dtcg.json`.

**Strategy.** Keep Yantra's semantic token *names* (`--surface-*`, `--fg-*`, `--border*`, `--primary*`), because about 1,300 lines of primitives plus the Dockview bridge already consume them. Re-point their **values** to T3's achromatic system and add the handful of roles T3 has that Yantra lacks. This makes it a value swap rather than a rename. Then restyle the primitives.

## 1. Tokens

| Yantra token (css line) | Current Paper / Midnight | T3 equivalent | Change |
|---|---|---|---|
| `--surface-0` (113/184) | #fbfaf7 warm / #0b0e16 navy | background zinc-25 #fcfcfc / neutral-950 #0a0a0a | Swap; this removes the warm and navy tints |
| `--surface-1` panels/sidebar (114/185) | #f5f2ec / #0f131d | sidebar zinc-50 #fafafa / **#000** | Swap. In dark, sidebar becomes darker than the canvas |
| `--surface-2` rows/cards (115/186) | #f2eee6 / #131826 | card white / bg+3% white (#111) | Swap |
| `--surface-3` popover (116/187) | #fffdf9 / #151b2b | popover white / #111 + glass | Swap; add glass utility (§3) |
| `--surface-hover` (117/188) | #eae5da / #1a2132 | accent zinc-100 / **white 4%** | Make it alpha in dark |
| `--surface-active` (118/189) | #e2dccd / #212a40 | sidebar-row-active white / fg 11% | Alpha in dark |
| `--input-bg` (119/190) | #fffdf9 / #131826 | background / input 32% of white 8% | Swap |
| `--border` (122/192) | #e2dccd / #1e2638 | zinc-200 / **white 6%** | Alpha in dark |
| `--border-subtle` (123/193) | #ece7db / #161c2b | border/60 (`border-border/60`) | Derive with color-mix 60% |
| `--border-strong` (124/194) | #d0c8b4 / #2c3850 | input zinc-300 / white 8% | Swap |
| `--fg-strong` (128/196) | #1c1916 / #f1f4fa | accent-foreground zinc-900 / neutral-100 | Swap |
| `--fg` (129/197) | #2e2a24 / #d7dde8 | foreground zinc-800 / neutral-100 | Swap; dark fg becomes brighter and neutral |
| `--fg-muted` (130/198) | #665f52 / #9aa5ba | muted-fg zinc-500 / #818181 | Swap |
| `--fg-faint` (131/199) | #857c6c / #7d899f | muted-fg/70 | Express as an opacity |
| `--fg-disabled` (132/200) | #9d9484 / #5d6981 | muted-fg/40–50 | Express as an opacity |
| `--primary` (135/202) | indigo #4f46e5 / #818cf8 | blue oklch(.488 .217 264) / (.571 .21 264) | **Brand decision** (§4). Recommendation: keep an indigo hue but adopt T3's *usage rule* |
| `--primary-fg` (138/205) | #fff / **#14122e** (dark text on light indigo) | white in both | Change dark to white on a mid-tone primary |
| `--primary-hover/active` | 700/800 · 300/500 | primary/90 · pressed inset | Replace with opacity + inset highlight |
| `--gradient-signature` (143) | indigo→cyan | none (T3 has no gradient in chrome) | Retire, or keep for the active-project 2px bar only |
| `--success/warning/danger` (147-151) | green-700 / amber-700 / red-600 | emerald / amber / red at 500, fg at 700 (light) or 400 (dark) | Split each into a `-fg` text colour and a `-surface` at 8% / 16% |
| `--git-*` (156-159) | custom | `--diff-addition/deletion` = success/destructive (css:2069) | Alias to success/danger |
| `--well-*` (162-166) | dark well in both themes | T3 code surfaces follow the theme: `--code-background` = card 90% + bg | **Decision**: keep dark wells (Yantra identity, terminal-first) or follow T3. Recommendation: keep wells in light, but in dark set well-bg = #0a0a0a so it is seamless |
| `--scrollbar(-hover)` (169) | #cfc7b6 / #2c3850 | rgb(217) / white 8%, hover rgb(191) / white 12% | Swap |
| `--shadow-1/2/3` (175-177) | warm rgba(46,42,36) | composer / menu / dialog negative-spread shadows | Replace with the 3 named shadows plus the control inset highlight |
| `--radius-sm/md/lg/xl` (44-47) | 4/6/10/14 | 6/8/10/14 (+2xl 18, 3xl 22); `--control-radius` 8 | sm→6, md→8; add 2xl/3xl |
| `--text-sm` 13px, `--text-base` 14px (31-34) | rebased scale, 11px floor | Tailwind default xs 12 / sm 14 (+2xs 11, 3xs 10) | **Biggest density change.** Un-rebase: chrome text 13→14, primary text 14 |
| `--font-sans` "Inter" (20) | Inter, **not bundled** (no @font-face in renderer) | system stack: -apple-system | Switch to the system stack: Mac-only, native SF Pro, zero cost |
| `--font-mono` "JetBrains Mono" (21) | not bundled | ui-monospace, SF Mono | Use SF Mono. Keep JetBrains Mono as a terminal preference only |
| `--ease-out` / `--dur-*` (269-276) | expo-out, 80/150/220/360 | 150 ease-out, 200 ease-in-out, drawer (.32,.72,0,1) | Keep fast/base; set base to 200 and add `--ease-drawer`; drop slow 360 |
| `--row-h` 28 / `--tab-h` 30 / `--input-h` 28 (281-283) | | menu item 28, control 32, input 30, slim row 36, thread card 78 | Raise to `--control-h` 32 and `--input-h` 30 |
| (missing) | — | `--message-surface`, `--ring`, `--glass-*`, `--surface-grain`, `--sidebar-row-*`, `--contrast-*` | Add these |
| `tok` palettes / motion / radius | mirror of css | — | Regenerate from the new values; `DEFAULT_THEME` should stay light, but the dark (Midnight) palette is the primary design target per the user's dark preference |

## 2. Primitives: restyle vs replace

| Yantra primitive | T3 counterpart | Verdict | Notes |
|---|---|---|---|
| `ui/Button.tsx` (h-6/7/8, 4 variants) | `ui/button.tsx` (cva, 10 variants) | **Restyle** | Default to h-8 / 32, radius 8, text-sm 500. Add `outline`, `ghost-muted`, and an inset highlight + `active:scale-[.97]`. Disabled opacity .64 |
| `ui/IconButton.tsx` (rounded-sm 4px) | button `icon-*` sizes | Restyle | 32 / 28 / 24 sizes, radius 8, icon colour = muted-fg |
| `ui/Icon.tsx` (stroke 1.5, xs12…xl24) | lucide default stroke **2**, 16/14/12 | Restyle | Change strokeWidth default to 2 (or 1.75 as a compromise); default size 16 |
| `ui/Input.tsx` | `ui/input.tsx` | Restyle | rounded-lg 10, border-input, shadow-xs/5, focus ring at ring/24 (no outline) |
| `ui/Menu.tsx` (surface-3, shadow-2) | `ui/menu.tsx` | Restyle | dropdown-glass, p-1, item min-h-28 text-sm rounded-sm 6, highlight = accent |
| `ui/Tooltip.tsx` | `ui/tooltip.tsx` | Restyle | rounded-md 8, text-xs, scale-98 enter |
| `ui/Dialog.tsx` (radius-xl, shadow-3) | `dialog-glass` 2xl | Restyle | 18px radius, glass, backdrop bg 60% + blur 4 |
| `ui/Badge.tsx` | `ui/badge.tsx` | Restyle | 18px, rounded-sm, tint 8% / 16% |
| `ui/Kbd.tsx` | `ui/kbd.tsx` | Restyle | h-5, bg-muted, sans (not mono) |
| `ui/Skeleton.tsx` (1.2s shimmer gradient) | stepped opacity pulse 2.4s | **Replace** | A stepped opacity breath is calmer and cheaper |
| `ui/EmptyState.tsx` | `ui/empty.tsx` | Restyle | Fanned icon tiles, text-xl 600 title, muted description |
| `ui/Section.tsx` | `collapsible-section-header.tsx` | Restyle | text-xs 500 muted/60 + trailing hairline + 12px chevron |
| (none) | Toast (`ui/toast.tsx`) | Add | Yantra `layout/UpdateToast.tsx` should adopt alert-glass |
| (none) | Switch / ToggleGroup / ScrollArea | Add | Segmented `bg-input/40 p-0.5`; hover-only scrollbars |
| `layout/CommandPalette.tsx` + `command-palette.css` | `ui/command.tsx` | Restyle | Glass 2xl shell, borderless search input with inset icon, 28px items, group labels text-xs muted |
| `layout/Sidebar.tsx` (width 260, header h-9) | sidebar 256 / min 208, grain, 78px cards | Restyle | 3-line session cards, opacity-only hover actions, status glyph palette |
| `agents/AgentMessageStream.tsx`, `chat/ChatPanel.tsx`, `.yn-markdown` (css) | MessagesTimeline + `.chat-markdown` (css:1762-2067) | **Restyle heavily** | User bubble only, flush assistant prose 14/1.625, "Worked for…" fold, tool rows text-sm/80, changed-files card, code block 12px radius |
| Composer (inside agent/chat panels) | ComposerSurface | Restyle | rounded-3xl glass slab, 1px outline at 8% / 5%, shadow-composer, round primary send |
| `agents/ApprovalBanner.tsx` | composer attached banner + `warning-outline` | Restyle | Attach to the composer top; amber tint 8% |
| Dockview overrides (css ~389) | — | Re-point | They read semantic tokens, so they inherit the swap automatically |
| `main/index.ts:166` trafficLightPosition {12,12} | {16,19} with a 52px topbar | **Change** | Also update `window-session/restore.ts:168`, `ipc/panels.ts:51`, `ipc/misc.ts:146` |

## 3. New utilities to port (code is MIT)
`surface-glass`, `dropdown-glass`, `dialog-glass`, `dialog-backdrop`, `alert-glass` (css:334-437), `surface-grain` + `--surface-grain` (css:1066, 1677), `topbar-scroll-fade` (css:439), the stepped `status-pulse` / `skeleton` keyframes (css:283-331), `live-tool-shine` (css:521-548), the streaming fade (css:2012), and the `--contrast-*` color-mix engine (css:1521-1633), which is optional.

## 4. Risk list: do NOT copy
1. **Name and wordmark.** `T3Wordmark.tsx`, "T3 Code", and the T3 favicon or monogram badge (visible in the sidebar rows of the screenshot). Yantra keeps its own name, logo and app icon.
2. **The sidebar stage artwork.** `SidebarStageBackdrop.tsx` and the `--stage-art-*` / `--stage-night-*` palettes (css:649-885) form T3's signature blue line-art header (screenshot, top-left). It is distinctive brand illustration, so do not replicate it. Build a Yantra-specific header treatment or none.
3. **Named maintainer themes.** `t3-chat` (pink branded divider, css:1512-1518; grain tile 128px, css:1685), `grove`, `ocean`, `ember`, `iris`. These are T3's theme identities, so don't ship them under those names.
4. **The exact primary blue `oklch(.488 .217 264)`.** It is effectively T3's brand blue. Yantra should keep its own hue (indigo, around 277) at matched lightness and chroma, so the *system* feels the same without the *brand* colour being cloned.
5. **Copy and microcopy.** Strings such as "Worked for…", "Settled (N)", the composer placeholder "Ask for changes, send follow-ups…", and the `ultrathink` rainbow frame (css:2128). Reuse the pattern, write Yantra's own words, and skip the rainbow.
6. **Third-party marks** in screenshots (OpenAI, GitHub, model names) are not part of the language.
7. **Licence hygiene.** If code is ported verbatim (utilities, cva strings), keep the MIT notice in a `THIRD_PARTY_NOTICES` entry. Tokens and values themselves are not copyrightable, but attribute anyway.
8. **Prior art to reconcile.** The IDX Figma system (warm near-black + gold, Geist / JetBrains Mono) conflicts with T3's achromatic neutral + blue. Treat T3 as the direction and IDX as superseded, unless the user wants gold kept as Yantra's accent. That choice belongs to the user.
9. **Overreach.** Body grain, glass and 0ms panel animation are the parts that make it *feel* like T3, and all of them are fine to use. Copying T3's information architecture wholesale (thread-centric sidebar) would fight Yantra's "per-project cockpit" positioning. Adopt the visual layer and keep Yantra's structure.
