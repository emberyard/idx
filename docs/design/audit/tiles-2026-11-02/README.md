# Tiles in real use (IDX-781) — 2 Nov 2026

Rahul, app v0.1.65/66, two projects side by side ("Universal tool" and "llm-rating-on-videos"): sidebar dead, projects missing, Glance and Compact dead, Full only for one chat, focus dead. The left tile said "This tile's live chat is paused until you focus it." The tab strip showed different controls per tab and the focused Full tile showed a second row (`< >` chat title).

Driven hidden (`IDX_LIVE_SLOTS=1`, CDP only) with two projects, then a third open failed in that run because the scratch window was reused. Three-up is what `scripts/live/tiles-check.mjs` already lays out at 1440 and 3840. Shots below are from the build before these fixes.

IDX-519 says tiles are always on, Glance is a name plus a status dot and one line, Compact is the last few lines read only, and Full paints the live chat only while that tile is focused. The suite passes because it injects a `preview` string, never opens the sidebar, and never asks Full to show a second project's real transcript.

| Symptom | Reproduced | Steps | Shot | Code path | Cause | Fix size |
|---|---|---|---|---|---|---|
| Sidebar not working | Yes | Open two projects, click Show projects as tiles | `02-two-tiles-default.png` | `AppShell` `sidebarDocked` excluded `view === 'tiles'` | The sidebar was not mounted. The top-bar button flipped `sidebarOpen` and nothing appeared | Small: draw it over the board so three 420 px columns still fit |
| Projects not showing | Yes | Same. The Projects nav returns only after leaving tiles (`08-projects-nav.png`) | `02-two-tiles-default.png` | Same unmount. `nav[aria-label=Sidebar]` was absent; project rows were 0 | Same cause as the sidebar | Same fix |
| Glance not working | Yes | Empty preview, messages only on the left tile, click Glance | `03-glance-both.png` | `GlanceBody` used `preview` or the title, never the loaded chat | A chat with no preview showed the title ("Universal notes"), not the last line | Small |
| Compact not working | Yes | Same chats, click Compact | `04-compact-both.png` | `CompactBody` uses messages or preview. The right chat had neither | "No chats yet" while a chat exists. Messages were not loaded for that tile | Small: load the front chat once; show its title until the lines arrive |
| Full only one chat | Yes for the pause wall. The focused tile does mount the composer | Both tiles Full. The unfocused one is only the pause sentence | `05-full-both.png` | `TilesView` renders `ChatView` only when focused and Full | By design the stream pauses (`TILES.copy.fullNotFocused`). The body was empty, so the other project looked broken. The second row (`< >` title, provider) is the normal chat header and only exists on the live tile | Small: keep the pause, show the same read-only tail, and mount `ChatColumns` so that project's chats match the single-project window |
| Focus not working | The click does focus | Pointer down on the left header moved `data-focused` and the live composer | `06-focus-left.png` | `take()` → `tileActions.focus` + `openProject` | Focus works. The pause sentence reads as "focus did nothing" until the click, and the other tile stays a blank wall | Covered by the Full tail |

## Other inconsistencies

- Project tabs differ on purpose: the tab in front has the menu chevron; another tab shows a count only when chats need you (ticket 636). Not a tile bug.
- The second header row is the chat header inside the focused Full tile, not a second project-tab row.
- Default density is Compact, so both tiles say "No chats yet" until a chat has a preview or loaded lines.
- Choosing Full on a tile focuses it (so the pause moves to the other tile). That is IDX-519.
- `tiles-check.mjs` does not open the sidebar, does not use an empty preview, and does not require the unfocused Full tile to show any of the chat.

## Fixes in this branch

Sidebar overlays the board while tiles are on. Glance and Compact read the loaded chat and load it once. An unfocused Full tile stays paused and shows that read-only tail.
