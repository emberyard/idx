# Motion and loading language (IDX-942)

One page, plain rules. Tokens: `motion` and `ease` in `packages/tokens/src/tokens.ts` (desktop and phone web), `ios.motion` (iPhone app). Words and timings: `MOTION_RULES` and `LIVE_STATUS` in `packages/protocol/src/config.ts`. Measured by `pnpm live:motion` and `pnpm live:loaders`.

## The marks

| Mark | Means | Where | Motion |
|---|---|---|---|
| Loader, turning (`ui/Loader.tsx`) | Work is happening now | Chat header, the live line at the bottom of the thread, a running step, a busy button | One linear turn per `loader-period` (1100 ms), transform only |
| Loader, breathing (`still`) | Working, seen from a list | Sidebar rows, Home, Projects, any list | Opacity breath per `loader-breathe` (1800 ms) |
| Loader, quiet | Says working, but nothing is visibly going on (CLI not running, or no output for `LIVE_STATUS.quietHintMs`) | Everywhere a loader can be | None. Faint. Hover says why |
| Skeleton (`ui/Skeleton.tsx`) | Content is loading for the first time | Lists and panels before their first answer | Opacity per `skeleton-period` (2400 ms) |
| Thin pulsing line | A page is loading | Browser panel toolbar | `pulse-period` (2000 ms) |
| Static glyphs | Settled states (idle, done, unread, needs you, error) | Everywhere | Never |

There is no other spinner. Never `animate-spin` on an icon (a test fails on it): swap the icon for `<Loader />` while busy.

## Rules

1. **Motion means "happening now".** A mark moves only while the thing it stands for visibly goes on. When the turn ends, the CLI exits, a request fails or the app goes offline, the mark goes in the same render. A quiet mark never moves, also under reduced motion.
2. **One moving thing per area.** Header, thread, sidebar and composer each have at most one infinite animation per chat. Labels and text never pulse.
3. **Same for the same.** One loader, one skeleton, one set of durations (`fast` 120, `base` 180, `slow`/`panel` 240, `exit` 120 ms) and curves (`out` arriving, `in` leaving, `standard` in place, `drawer` from an edge). No literal ms or easing in components.
4. **Cheap.** Animate only `transform` and `opacity`. Nothing animates width, height, top or margin. A clock re-renders at most once a second, and only while its chat works.
5. **No jumps.** A status line has a fixed row height (`min-h-control-sm`), so its words can change without moving the thread. Content that replaces a loader takes its place without moving what is above it.
6. **Reduced motion.** Desktop: `prefers-reduced-motion` cuts every enter and exit to a fade or a cut; a turning loader breathes instead. iPhone: Reduce Motion makes slides cross-fades of `fast` length. Phone web: the same as the desktop.
7. **Honest progress only.** A bar shows a real fraction (context, usage, hold-to-allow) or it is not a bar. Never a fake percentage or a timed fill pretending to be work.
