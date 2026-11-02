# Native phone screenshot inventory (IDX-797)

Evidence only. No UI fixes. 60 PNGs, 8.1 MB: 15 screens × light and dark × two simulators.

| Device | UDID | Size |
| --- | --- | --- |
| iPhone SE (3rd generation), iOS 18.2 | `BB143793-4910-4ACF-827D-22864355A62C` | small |
| iPhone 17 Pro Max, iOS 26.5 | `72130383-8DCD-4C89-8070-EC7631F4BE48` | large |

`index.json` lists file, screen, state, theme, device, and what the frame shows.

## What was captured

| File prefix | Screen | What you see |
| --- | --- | --- |
| 01-pair | Pair | Unpaired. Scan or type a code. |
| 02-search | Search | Filters and the “type at least 2 letters” hint. No query. |
| 03-results | Results | Finished chats. The summary line includes the raw markdown table. |
| 04-result | ResultDetail | Happened, why, not done, checks, files. |
| 05-activity | Activity | Today and earlier, usage glance, tab bar. |
| 06-inbox | InboxV2 | Needs you, Running, Done, tab bar. |
| 07-chat | ChatV2 | Long reply: lists, a fenced diff, a fenced code block, an approval card, model chip. The thread is scrolled to the end, so the table sits above the fold. |
| 08-parts | ChatParts | Table, lists, fenced diff, code well, and a collapsed edit card (`+1 −1`). |
| 09-update | UpdateNeeded | App older than the Mac. |
| 10-soon | ComingSoon | Search tab placeholder. |
| 11-new | NewChat | Project and model. |
| 12-projects | Projects | Pinned idx and marketing-site. |
| 13-project | ProjectDetail | Branch, chats, recent result, tab bar. |
| 14-usage | Usage | Claude and Codex windows. |
| 15-tabs | tabs | Same four-tab bar as Inbox, at the end of the walk. |

Fixture data only (`apps/mobile/src/shots.tsx`, compiled when `EXPO_PUBLIC_PHONE_SHOTS=1`). No real host, no sign-in, no personal data.

## What was not captured

- A Search query with hits. `xcrun simctl openurl` raises an “Open in IDX?” alert on every link, and Maestro’s tap on that system Open button did not dismiss it. The walk uses a 4.5s clock inside the shot app instead of deep links.
- The tool-card diff expanded. The card stays collapsed. The fenced diff in the reply is on screen.
- Chat v1 (Labs off). The walk forces the v2 shell and Chat v2.
- RN-web. Not used.

## How it was built

Pods came from `/Users/rahulsoni/idx-wt/W9-release/apps/mobile/ios` (copied into this worktree; `apps/mobile/.gitignore` ignores `ios/`). `pod install` was not run. One Debug simulator build, `-jobs 2`, after `uptime` showed load1 under 6. A later incremental rebuild only refreshed the JS bundle after the shot walk was added. `FORCE_BUNDLING=1` embeds `main.jsbundle`, and the local `AppDelegate` (not committed; it lives under ignored `ios/`) prefers that bundle so Metro is not required.

```
EXPO_PUBLIC_PHONE_SHOTS=1 FORCE_BUNDLING=1 xcodebuild \
  -workspace apps/mobile/ios/IDX.xcworkspace -scheme IDX \
  -configuration Debug -sdk iphonesimulator \
  -destination 'platform=iOS Simulator,id=BB143793-4910-4ACF-827D-22864355A62C' \
  -jobs 2 -derivedDataPath /tmp/idx797-dd build
```

## How the frames were taken

Headless. Simulator.app was not used to drive pixels.

```
xcrun simctl boot <udid>
xcrun simctl bootstatus <udid> -b
xcrun simctl install <udid> /tmp/idx797-dd/Build/Products/Debug-iphonesimulator/IDX.app
xcrun simctl ui <udid> appearance light|dark
xcrun simctl launch <udid> dev.emberyard.idx.phone
xcrun simctl io <udid> screenshot <file>.png
sips -Z 1100 <file>.png
```

The shot app starts on Pair and advances every 4500 ms through the 15 screens. The capture script waits 1.0 s, then screenshots and sleeps 4.5 s. Appearance is set before each launch.
