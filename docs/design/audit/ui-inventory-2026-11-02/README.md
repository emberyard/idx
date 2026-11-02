# UI screenshot inventory (2 Nov 2026)

Evidence only for the refinement pass. Hidden IDX Dev, fake driver, scratch home, CDP `Page.captureScreenshot`. No macOS `screencapture`. `IDX_LIVE_SLOTS=1`. Load was checked before each launch (one launch started while load was above 9 because the slot wait outlasted the check).

140 PNGs, about 48 MB, in this folder. 3840×2160 was taken for the home empty state, the three-project list, the project sidebar, chat idle / running / approval / limit / failed, Settings General, Usage, Labs, the command palette, and three-project Glance. Everything else is 1440×900, or 390×844 for the phone web app. `pngquant` is not installed, so files were not recompressed.

## Captured

| File | Area | State | What it shows |
| --- | --- | --- | --- |
| `01-home-empty-light-1440x900.png` | home | empty | Home before any project exists |
| `02-home-empty-dark-1440x900.png` | home | empty | Home before any project exists |
| `03-home-empty-light-3840x2160.png` | home | empty | Home before any project exists |
| `04-home-empty-dark-3840x2160.png` | home | empty | Home before any project exists |
| `05-home-tiles-2-light-1440x900.png` | home | tiles-2 | Home or project list with two projects |
| `06-home-tiles-2-dark-1440x900.png` | home | tiles-2 | Home or project list with two projects |
| `07-home-tiles-3-light-1440x900.png` | home | tiles-3 | Home or project list with three projects |
| `08-home-tiles-3-dark-1440x900.png` | home | tiles-3 | Home or project list with three projects |
| `09-home-tiles-3-light-3840x2160.png` | home | tiles-3 | Home or project list with three projects |
| `10-home-tiles-3-dark-3840x2160.png` | home | tiles-3 | Home or project list with three projects |
| `11-project-sidebar-light-1440x900.png` | project | sidebar | One project open, sidebar listing its chats |
| `12-project-sidebar-dark-1440x900.png` | project | sidebar | One project open, sidebar listing its chats |
| `13-project-sidebar-light-3840x2160.png` | project | sidebar | One project open, sidebar listing its chats |
| `14-project-sidebar-dark-3840x2160.png` | project | sidebar | One project open, sidebar listing its chats |
| `15-chat-idle-light-1440x900.png` | chat | idle | Chat open with no turn running and the composer idle |
| `16-chat-idle-dark-1440x900.png` | chat | idle | Chat open with no turn running and the composer idle |
| `17-chat-idle-light-3840x2160.png` | chat | idle | Chat open with no turn running and the composer idle |
| `18-chat-idle-dark-3840x2160.png` | chat | idle | Chat open with no turn running and the composer idle |
| `19-chat-running-light-1440x900.png` | chat | running | Chat while a turn is working (!hold on the fake driver) |
| `20-chat-running-dark-1440x900.png` | chat | running | Chat while a turn is working (!hold on the fake driver) |
| `21-chat-running-light-3840x2160.png` | chat | running | Chat while a turn is working (!hold on the fake driver) |
| `22-chat-running-dark-3840x2160.png` | chat | running | Chat while a turn is working (!hold on the fake driver) |
| `23-background-panel-light-1440x900.png` | background | panel | Background work list at the foot of a working chat |
| `24-background-panel-dark-1440x900.png` | background | panel | Background work list at the foot of a working chat |
| `25-chat-approval-light-1440x900.png` | chat | approval | Chat waiting on a tool approval |
| `26-chat-approval-dark-1440x900.png` | chat | approval | Chat waiting on a tool approval |
| `27-chat-approval-light-3840x2160.png` | chat | approval | Chat waiting on a tool approval |
| `28-chat-approval-dark-3840x2160.png` | chat | approval | Chat waiting on a tool approval |
| `29-attention-approval-light-1440x900.png` | attention | approval | Needs-you attention while an approval is waiting (sidebar and chat) |
| `30-attention-approval-dark-1440x900.png` | attention | approval | Needs-you attention while an approval is waiting (sidebar and chat) |
| `31-chat-limit-light-1440x900.png` | chat | limit | Chat stopped on a usage-limit notice |
| `32-chat-limit-dark-1440x900.png` | chat | limit | Chat stopped on a usage-limit notice |
| `33-chat-limit-light-3840x2160.png` | chat | limit | Chat stopped on a usage-limit notice |
| `34-chat-limit-dark-3840x2160.png` | chat | limit | Chat stopped on a usage-limit notice |
| `35-chat-failed-retry-light-1440x900.png` | chat | failed-retry | A message that was not sent, with Retry |
| `36-chat-failed-retry-dark-1440x900.png` | chat | failed-retry | A message that was not sent, with Retry |
| `37-chat-failed-retry-light-3840x2160.png` | chat | failed-retry | A message that was not sent, with Retry |
| `38-chat-failed-retry-dark-3840x2160.png` | chat | failed-retry | A message that was not sent, with Retry |
| `39-composer-model-menu-light-1440x900.png` | composer | model-menu | Composer model menu open |
| `40-composer-model-menu-dark-1440x900.png` | composer | model-menu | Composer model menu open |
| `41-composer-mode-menu-light-1440x900.png` | composer | mode-menu | Composer mode menu open |
| `42-composer-mode-menu-dark-1440x900.png` | composer | mode-menu | Composer mode menu open |
| `43-panel-files-light-1440x900.png` | panel | files | Right panel on the files tab |
| `44-panel-files-dark-1440x900.png` | panel | files | Right panel on the files tab |
| `45-panel-details-light-1440x900.png` | panel | details | Right panel on the details tab |
| `46-panel-details-dark-1440x900.png` | panel | details | Right panel on the details tab |
| `47-panel-browser-light-1440x900.png` | panel | browser | Right panel on the browser tab |
| `48-panel-browser-dark-1440x900.png` | panel | browser | Right panel on the browser tab |
| `49-panel-terminal-light-1440x900.png` | panel | terminal | Right panel on the terminal tab |
| `50-panel-terminal-dark-1440x900.png` | panel | terminal | Right panel on the terminal tab |
| `51-usage-bar-light-1440x900.png` | usage | bar | Usage bar along the bottom (Labs usage.bar) |
| `52-usage-bar-dark-1440x900.png` | usage | bar | Usage bar along the bottom (Labs usage.bar) |
| `53-usage-panel-light-1440x900.png` | usage | panel | Usage panel opened from the bar |
| `54-usage-panel-dark-1440x900.png` | usage | panel | Usage panel opened from the bar |
| `55-settings-general-light-1440x900.png` | settings | general | Settings page general |
| `56-settings-general-dark-1440x900.png` | settings | general | Settings page general |
| `57-settings-general-light-3840x2160.png` | settings | general | Settings page general |
| `58-settings-general-dark-3840x2160.png` | settings | general | Settings page general |
| `59-settings-chats-light-1440x900.png` | settings | chats | Settings page chats |
| `60-settings-chats-dark-1440x900.png` | settings | chats | Settings page chats |
| `61-settings-appearance-light-1440x900.png` | settings | appearance | Settings page appearance |
| `62-settings-appearance-dark-1440x900.png` | settings | appearance | Settings page appearance |
| `63-settings-shortcuts-light-1440x900.png` | settings | shortcuts | Settings page shortcuts |
| `64-settings-shortcuts-dark-1440x900.png` | settings | shortcuts | Settings page shortcuts |
| `65-settings-profiles-light-1440x900.png` | settings | profiles | Settings page profiles |
| `66-settings-profiles-dark-1440x900.png` | settings | profiles | Settings page profiles |
| `67-settings-connections-light-1440x900.png` | settings | connections | Settings page connections |
| `68-settings-connections-dark-1440x900.png` | settings | connections | Settings page connections |
| `69-settings-usage-light-1440x900.png` | settings | usage | Settings page usage |
| `70-settings-usage-dark-1440x900.png` | settings | usage | Settings page usage |
| `71-settings-usage-light-3840x2160.png` | settings | usage | Settings page usage |
| `72-settings-usage-dark-3840x2160.png` | settings | usage | Settings page usage |
| `73-settings-phone-light-1440x900.png` | settings | phone | Settings page phone |
| `74-settings-phone-dark-1440x900.png` | settings | phone | Settings page phone |
| `75-settings-rules-light-1440x900.png` | settings | rules | Settings page rules |
| `76-settings-rules-dark-1440x900.png` | settings | rules | Settings page rules |
| `77-settings-instructions-light-1440x900.png` | settings | instructions | Settings page instructions |
| `78-settings-instructions-dark-1440x900.png` | settings | instructions | Settings page instructions |
| `79-settings-context-light-1440x900.png` | settings | context | Settings page context |
| `80-settings-context-dark-1440x900.png` | settings | context | Settings page context |
| `81-settings-permissions-light-1440x900.png` | settings | permissions | Settings page permissions |
| `82-settings-permissions-dark-1440x900.png` | settings | permissions | Settings page permissions |
| `83-settings-data-light-1440x900.png` | settings | data | Settings page data |
| `84-settings-data-dark-1440x900.png` | settings | data | Settings page data |
| `85-settings-archive-light-1440x900.png` | settings | archive | Settings page archive |
| `86-settings-archive-dark-1440x900.png` | settings | archive | Settings page archive |
| `87-settings-labs-light-1440x900.png` | settings | labs | Settings page labs |
| `88-settings-labs-dark-1440x900.png` | settings | labs | Settings page labs |
| `89-settings-labs-light-3840x2160.png` | settings | labs | Settings page labs |
| `90-settings-labs-dark-3840x2160.png` | settings | labs | Settings page labs |
| `91-settings-about-light-1440x900.png` | settings | about | Settings page about |
| `92-settings-about-dark-1440x900.png` | settings | about | Settings page about |
| `93-settings-diagnostics-light-1440x900.png` | settings | diagnostics | Settings page diagnostics |
| `94-settings-diagnostics-dark-1440x900.png` | settings | diagnostics | Settings page diagnostics |
| `95-settings-time-light-1440x900.png` | settings | time | Settings page time |
| `96-settings-time-dark-1440x900.png` | settings | time | Settings page time |
| `97-settings-notices-light-1440x900.png` | settings | notices | Settings page notices |
| `98-settings-notices-dark-1440x900.png` | settings | notices | Settings page notices |
| `99-accounts-diagnose-light-1440x900.png` | accounts | diagnose | Accounts Diagnose dialog |
| `100-accounts-diagnose-dark-1440x900.png` | accounts | diagnose | Accounts Diagnose dialog |
| `101-palette-open-light-1440x900.png` | palette | open | Command palette (same surface as Cmd K) |
| `102-palette-open-dark-1440x900.png` | palette | open | Command palette (same surface as Cmd K) |
| `103-palette-open-light-3840x2160.png` | palette | open | Command palette (same surface as Cmd K) |
| `104-palette-open-dark-3840x2160.png` | palette | open | Command palette (same surface as Cmd K) |
| `105-guide-open-light-1440x900.png` | guide | open | In-app guide or what's-new opened from About (Guide) |
| `106-guide-open-dark-1440x900.png` | guide | open | In-app guide or what's-new opened from About (Guide) |
| `107-tiles-2-glance-light-1440x900.png` | tiles | 2-glance | 2 project tiles at glance density |
| `108-tiles-2-glance-dark-1440x900.png` | tiles | 2-glance | 2 project tiles at glance density |
| `109-tiles-2-compact-light-1440x900.png` | tiles | 2-compact | 2 project tiles at compact density |
| `110-tiles-2-compact-dark-1440x900.png` | tiles | 2-compact | 2 project tiles at compact density |
| `111-tiles-2-full-light-1440x900.png` | tiles | 2-full | 2 project tiles at full density |
| `112-tiles-2-full-dark-1440x900.png` | tiles | 2-full | 2 project tiles at full density |
| `113-tiles-3-glance-light-1440x900.png` | tiles | 3-glance | 3 project tiles at glance density |
| `114-tiles-3-glance-dark-1440x900.png` | tiles | 3-glance | 3 project tiles at glance density |
| `115-tiles-3-glance-light-3840x2160.png` | tiles | 3-glance | 3 project tiles at glance density |
| `116-tiles-3-glance-dark-3840x2160.png` | tiles | 3-glance | 3 project tiles at glance density |
| `117-tiles-3-compact-light-1440x900.png` | tiles | 3-compact | 3 project tiles at compact density |
| `118-tiles-3-compact-dark-1440x900.png` | tiles | 3-compact | 3 project tiles at compact density |
| `119-tiles-3-full-light-1440x900.png` | tiles | 3-full | 3 project tiles at full density |
| `120-tiles-3-full-dark-1440x900.png` | tiles | 3-full | 3 project tiles at full density |
| `121-empty-project-light-1440x900.png` | empty | project | A project with no chats |
| `122-empty-project-dark-1440x900.png` | empty | project | A project with no chats |
| `123-error-toast-light-1440x900.png` | error | toast | An error or status toast on screen |
| `124-error-toast-dark-1440x900.png` | error | toast | An error or status toast on screen |
| `125-phone-inbox-light-390x844.png` | phone | inbox | Phone home, which is the inbox |
| `126-phone-inbox-dark-390x844.png` | phone | inbox | Phone home, which is the inbox |
| `127-phone-projects-light-390x844.png` | phone | projects | Phone has no separate Projects route; the home list is the project list |
| `128-phone-projects-dark-390x844.png` | phone | projects | Phone has no separate Projects route; the home list is the project list |
| `129-phone-chat-light-390x844.png` | phone | chat | Phone chat |
| `130-phone-chat-dark-390x844.png` | phone | chat | Phone chat |
| `131-phone-approval-light-390x844.png` | phone | approval | Phone chat for the approval session. The fake driver had already answered the permission, so the screen shows the result "permission allow", not a waiting Allow/Deny card. |
| `132-phone-approval-dark-390x844.png` | phone | approval | Phone chat for the approval session. The fake driver had already answered the permission, so the screen shows the result "permission allow", not a waiting Allow/Deny card. |
| `133-phone-new-chat-light-390x844.png` | phone | new-chat | Phone new chat |
| `134-phone-new-chat-dark-390x844.png` | phone | new-chat | Phone new chat |
| `135-phone-usage-light-390x844.png` | phone | usage | Phone usage |
| `136-phone-usage-dark-390x844.png` | phone | usage | Phone usage |
| `137-phone-settings-light-390x844.png` | phone | settings | Phone settings |
| `138-phone-settings-dark-390x844.png` | phone | settings | Phone settings |
| `139-phone-alerts-light-390x844.png` | phone | alerts | Phone alerts (the attention list) |
| `140-phone-alerts-dark-390x844.png` | phone | alerts | Phone alerts (the attention list) |

## Not captured

| Area | State | Why |
| --- | --- | --- |
| composer | bypass-menu | Bypass is the last row of the mode menu (composer-mode-menu). A separate confirm dialog did not open: the row click missed the menu item. |
| notifications | os | macOS notification banners are outside the hidden window. The in-app Needs-you row is in the approval captures. |
| mobile | native | Native screens with no phone-web route, so they were not captured: Pair, ComingSoon, UpdateNeeded, Search, Activity, Results, ResultDetail, InboxV2, ChatV2, ChatParts. Inbox/Projects/Chat/New chat/Usage exist on the web app and were captured there when pairing worked. |
| phone | search | No Search screen in apps/phone. Search is only apps/mobile/src/screens/Search.tsx. |
| phone | result | No Results list or Result detail route in apps/phone. Closest web screen is Changes (#/c/:id/changes/:summaryId), which needs a change summary this fake chat did not produce. Native: Results.tsx and ResultDetail.tsx. |

Also not captured:

- Right panel **Diff** tab (`PanelTab` includes `diff`). Files, Details, Browser and Terminal were captured.
- A standalone Bypass **confirm** dialog. Bypass is visible as the last row of `composer-mode-menu`.
- A phone **waiting** approval card. The fake driver finished the permission before the phone screenshot.
- Phone **Search** and **Results / Result detail**. Those screens exist only in `apps/mobile/src/screens` (`Search.tsx`, `Results.tsx`, `ResultDetail.tsx`). The phone web app has no search route. Its change view (`#/c/:id/changes/:summaryId`) needs a change summary this fake chat did not produce.
- Native-only screens, no phone-web route, so a browser capture cannot show them: `Pair.tsx`, `ComingSoon.tsx`, `UpdateNeeded.tsx`, `Activity.tsx`, `InboxV2.tsx`, `ChatV2.tsx`, `ChatParts.tsx`. The simulator was not booted.
- A first-launch **What's new** card driven by a version change. About's guide button was opened (`guide-open`).
- OS notification banners. They draw outside the hidden window. In-app Needs you is in the approval shots. Phone alerts are `phone-alerts`.

Home "tiles-2" and "tiles-3" are the project list with two and three projects. The Glance / Compact / Full shots are the project-tiles view.
