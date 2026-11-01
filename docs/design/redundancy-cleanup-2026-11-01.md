# Redundancy cleanup — 1 Nov 2026 (IDX-764 step A)

Audit only. No product code in this PR. IDX-763 turns finished Labs features On. These batches run after that merge. The owner is the only user: one way to do each thing. An old control stays only when it guards money, acts on its own, or protects data.

Read from `origin/main` at the v0.1.60 tip: `packages/protocol/src/config.ts` (`LABS`, `SIMPLER`, `USAGE_STRIP`, `USAGE_BAR`, `USAGE_PAGE`, `COST_BAR`, `SPEND_ALERTS`), `apps/renderer/src/settings/*`, `apps/renderer/src/usage/{UsageStrip,UsageBar}.tsx`, `apps/renderer/src/accounts/{PlanUsageChip,UsageWarning}.tsx`, `apps/renderer/src/composer/Composer.tsx`, `apps/renderer/src/store/simpler.ts`.

## Keep (do not remove the switch or the behaviour)

| Thing | Why it stays | Files |
|---|---|---|
| Spend alerts (`usage.spend-alerts`, ships On) | Guards money. Can refuse a new API-key chat at the month line. | `config.ts` `SPEND_ALERTS`; `apps/renderer/src/accounts/SpendBanner.tsx`, `UsageWarning.tsx` |
| Keep usage up to date (`usage.readings`, ships Off) | Acts on its own: starts Claude every few minutes. Hand Re-check stays with no switch. | `config.ts` ~10870; `UsageBar.tsx` poll gate |
| Answer for me when away (`approvals.away-answer`) | Acts on its own after the Trust wait. | `config.ts` ~10959 |
| Auto-park (`chats.auto-park`) | Acts on its own after idle days. Batch 1 removes the *manual* park verb; this timer is the one automatic fold, retargeted at Put away. | `apps/renderer/src/sidebar/autoPark.ts` |
| Turn snapshots (`files.turn-snapshots`) | Protects the project folder (private git store, restore and undo). | `apps/renderer/src/rewind/SnapshotRestore.tsx` |
| Background work survives restart (`jobs.survive-restart`) | Protects the job list across quit. | host job watch |
| Gemini runs commands through IDX (`chats.gemini-terminal`) | Starts processes. | adapter-gemini terminal bridge |
| Try it N ways (`chats.try-n-ways`) | Writes git worktrees and branches outside the database. | orchestration compare |
| Next-step chips (`chats.next-steps`) | Extra model call (money), even when cached. | `Composer.tsx` |
| Chat memory record, Chats started elsewhere, Found folders | Each reads or writes on its own (after a turn, or in the background). | `DetailsView.tsx`; found-folders; started-elsewhere |
| Install previous version | Protects data (backup restore). Not a second way to edit settings. | `ROLLBACK` in `config.ts`; `PreviousVersion.tsx` |

## Already one way (no batch)

| Old | New | Note |
|---|---|---|
| Bypass shield on the project tab | Composer mode chip only | Ticket 755. `apps/renderer/src/shell/TabModeMark.tsx` |
| Reopen cost hint as its own Labs row | Line inside the recap while Simpler is On | `chats.reopen-cost` is `retired: true` (`config.ts` ~10889). Batch 1 deletes the retired row and the Off branch. |

## Batch 1 — Simpler layout is the only layout

Drop "Use the old layout", the 16-section Settings nav, and the second chat lifecycle. Simpler ships On (`ui.simpler`). Off exists only as the way back (`SIMPLER.wayBack`, 7 days, `store/simpler.ts`).

| Old thing | New thing that replaces it | Files | Remove or keep | Risk | Test that covers it |
|---|---|---|---|---|---|
| "Use the old layout" (Settings ▸ General and ⌘K) | Settings ▸ Labs row goes away with the switch; there is no second layout | `store/simpler.ts`, `SettingsView.tsx` `WayBack`, `CommandPalette.tsx` | Remove | A Mac that flipped Off loses that choice; values stay in prefs and are unread | `sidebar/simpler.test.tsx` (`wayBackOpen`); `scripts/live/simpler-check.mjs` (`pnpm live:simpler`) |
| Labs switch `ui.simpler` | Always the Simpler rules | `config.ts` `SIMPLER`, `store/labs.ts` `useSimpler` | Remove switch | `isSimpler()` is hard-coded true; call sites that branch on false become dead | `apps/host/test/labs-service.test.ts` (ships On exception) |
| 16 Settings sections (`SECTIONS`) | Nine sections (`SIMPLER.sections`) | `SettingsNav.tsx`, `SettingsView.tsx` | Remove the long list | Deep links to `connections`, `shortcuts`, `labs`, `diagnostics` must land on the group tab | `settings/Settings.test.tsx`; `pnpm live:simpler` |
| Done with this, Snooze, Come back, Mark as handled, Watch list, Your turn filter and sort | Put away / Bring back, one "N put away" fold, Needs you / Working | `chat/chatActions.ts`, `SnoozePicker.tsx`, `sidebar/ChatListTail.tsx`, `store/nav.ts` `unturn`, `store/putAway.ts` | Remove verbs. Keep stored flags until one migration copies them (already `prefs.putAwayMigrated`) | A parked chat that never migrated disappears from the list if the copy is skipped | `sidebar/park.test.tsx`, `sidebar/snooze.test.tsx`, `sidebar/simpler.test.tsx` |
| Chat menu longer than 15 rows; about-line and model on the row | Shorter menu; one `rowLine` | `ChatListSettings.tsx`, `SIMPLER.maxMenuRows` | Remove the Off menu and the about-line rows | Hover still has model and last words | `chat/chatMenusParity.test.tsx`, `sidebar/chatIdentity.test.tsx` |
| Recap, end-of-turn card, and reopen-cost as three blocks | One recap | `chat/RecapCard.tsx`, `TurnSummaryCard.tsx`, `TurnFooter.tsx` | Remove the split | A CLI that reports no size must still say so | `chat/recap.test.tsx`, `chat/turnFooter.test.tsx` |
| Dual unit tests that force Simpler Off | One suite on the only layout | files headed "these tests cover the old layout" under `apps/renderer/src` | Remove the Off fixtures after the branch is gone | Coverage holes if a test only asserted the Off tree | those `*.test.tsx` files; `pnpm live:simpler` |

## Batch 2 — One usage readout

`usage.bar` says it replaces the strip while On. The page (ships On) is the full account view. The composer chip and the warning sentence repeat the same percent.

| Old thing | New thing that replaces it | Files | Remove or keep | Risk | Test that covers it |
|---|---|---|---|---|---|
| Usage strip (sidebar and top bar) and its Settings row | Usage bar (`usage.bar`) along the bottom | `usage/UsageStrip.tsx`, `shell/TopBar.tsx`, `settings/UsageStripSetting.tsx`, `USAGE_STRIP` | Remove strip and the setting. Keep `Bar` if `UsagePage.tsx` still imports it | Top bar height changes; place="sidebar" and place="topbar" both go | `usage/usageStrip.test.tsx`, `usage/usageBar.test.tsx` |
| Composer `PlanUsageChip` | Usage bar (glance) and Usage page (detail). Chip may remain as a link only if the bar is hidden on the composer row | `accounts/PlanUsageChip.tsx`, `Composer.tsx` ~856 | Remove the percent chip | Home has no bar in a window with no accounts: empty state must stay quiet | `accounts/planUsageChip.test.tsx`, `accounts/limitStrict.test.tsx` |
| `UsageWarning` sentence under the composer | Spend-alert banner when a line is crossed; otherwise the bar | `accounts/UsageWarning.tsx` | Remove the always-on sentence. Keep the spend path (money) | A plan at 96% with no dollar line shows only on the bar | `accounts/accounts-polish.test.tsx` |
| Cost bar (`usage.cost-bar`) in the chat header | Usage page money cards for key-billed accounts | `COST_BAR`, header cost line | Remove the header bar | A chat with no ledger dollars must not invent a figure (page already labels API-equivalent) | usage page tests; `pnpm live:usagepage` |
| Labs row `usage.page` | Page is the only Settings usage surface; switch only hides it | `LABS` `usage.page`, `SettingsNav.tsx` `usageOn` | Remove the switch (page stays) | ⌘K "Usage" must not check the lab | `settings/UsagePage.test.tsx`; `pnpm live:usagepage` |
| Labs row `usage.timeline` ("How I use") | Keep the page; the switch only stops counting | `usage/featureEvents.ts`, `HowIUse.tsx` | Remove the switch after IDX-763 (counting is a count of names, not a second UI). It does not guard money | A person who wanted counting Off loses that. Accept: one user, feature finished | `HowIUse.test.tsx` |
| Diagnostics "Where did my time go" card | Time page; Diagnostics keeps one link (already the Simpler card) | `Diagnostics.tsx` `TimeCard` | Keep the single link. Remove any second time summary | None if the card stays a link | `settings/TimeView.test.tsx`; `pnpm live:simpler` |

Spend alerts and Keep usage up to date stay (see Keep).

## Batch 3 — Composer chips that repeat the header

Simpler forces the chat header on (`Composer.tsx` `headerShown`). The composer still mounts a second status cluster when the header is hidden, and always mounts the plan chip (batch 2).

| Old thing | New thing that replaces it | Files | Remove or keep | Risk | Test that covers it |
|---|---|---|---|---|---|
| Composer status cluster: width, checklist, running tray, context meter, cache-warm chip (`statusHere`) | The same controls in the chat header | `Composer.tsx` ~852–855, `composer/ChatSettings.tsx` | Remove the composer copies once the header cannot be turned off (batch 1) | A chat with no header (Antigravity note in `ChatSettings.tsx`) still needs one cluster. Keep that one path | `composer/Composer.test.tsx` |
| Header chat-settings and the composer `ChatSettingsChip` both editing CLI, model, effort | Composer chips are the editors (order in `Composer.tsx` ~845). Header shows the current values, not a second editor | `ChatSettings.tsx` `toolbar` vs header chip | Remove the header editor if it still changes the same fields | Keyboard path Shift+Tab stays on the mode chip | `composer/alwaysBypass.test.tsx` |
| Next-step chips | Not a duplicate of the mode chips. Keep the Labs switch (extra model call) | `Composer.tsx` ~173 | Keep | — | composer next-step tests |

## Batch 4 — Labs rows that only hide a finished feature

After IDX-763 these are On for every project. The Off branch and the Settings ▸ Labs row go. The feature stays. None of these guard money, act on their own, or protect data (those are in Keep).

| Old thing | New thing that replaces it | Files | Remove or keep | Risk | Test that covers it |
|---|---|---|---|---|---|
| Switch `defaults.layered` | Working rules always show layered defaults | `settings/LayeredDefaults.tsx`, host `layered-defaults-service.ts` | Remove switch | Built-in text is still the default until edited | `LayeredDefaults.test.tsx` |
| Switch `chats.close-helpers` | Putting a chat away always closes tabs the app opened | close-helpers call sites | Remove switch | A tab the person opened must still stay | close-helpers unit test |
| Switch `chats.scheduled-work` (ships On) | The jobs list is always there | scheduled-work UI | Remove switch | Cancel still sends only on click | scheduled-work tests |
| Switch `chats.limit-card` (ships On) | The limit card is always the limit UI | `accounts/LimitReached.tsx` | Remove switch | Must not switch account by itself | `limitCard.test.tsx` |
| Switch `chats.workflow-rows` | Workflow row always shown from stored task rows | workflow row component | Remove switch | "Not reported" stays when the CLI omits a field | workflow tests |
| Switch `chats.correct-course` | Button always available; Limited cap goes away | `Composer.tsx` correct course | Remove switch | Still never stops a running tool | correct-course tests |
| Switch `lessons.ledger` | Lessons search always available | `lessons/Lessons.tsx` | Remove switch | Nothing is added to a chat by itself | `Lessons.test.tsx` |
| Switch `nav.frecency` | ⌘K and project order always use frecency; Forget stays | `store/frecency.ts` | Remove switch | Typed matches must still win | frecency tests |
| Switch `chats.context-intel` | Details ▸ Layers always listed | `DetailsView.tsx` | Remove switch | No Confluence call | intel tests |
| Switch `integrations.jira-pr` | Ticket chip and PR line always available when a token is saved | `newchat/TicketStart.tsx` | Remove switch | No write to Jira or GitHub | `JiraCard.test.tsx` |
| Switch `orchestration` | Board always available; the cap (children at once) moves to a normal setting with Reset | `orchestration/useBoard.ts` | Remove Labs row; keep the numeric cap in config | A child still starts only on Start child | `orchestration.test.tsx` |
| Switch `browser.annotate` (ships On) | Annotate always in the Browser panel | `panel/BrowserView.tsx` | Remove switch | Page is still not saved or edited | annotate tests |
| Switch `diagnostics.sync-check` | Diagnostics list always runs when opened | `sync-check-service.ts` | Remove switch | Still read-only; still only when the list is opened | `SyncCheckCard.test.tsx` |
| Switch `diagnostics.health` | Log health and the chat timeline always shown | `LogHealth.tsx`, `DetailsView.tsx` | Remove switch | Log files stay put | `LogHealth.test.tsx` |
| Switch `windows.project-tiles` | Tile layout always offered | project tiles UI | Remove switch | Must not open or close a project by itself | tiles tests |
| Switch `setup.first-run` | The card always runs on a new data folder | first-run card | Remove switch | Still skippable; still no sign-in | first-run tests |
| Switch `chats.follow-mode` | Follow mode always on while a turn runs | follow-mode store | Remove switch | Scroll and click still pause it | follow-mode tests |
| Switch `look.new` | The new look is the only look (batch 5) | `look/look.tsx`, `NEW_LOOK` | Remove switch and the old token path | Balanced theme must not fall back to Dark | `look/look.test.tsx` |

## Batch 5 — New look is the only look

Do this with the `look.new` row in batch 4, or as its own PR if the token delete is large.

| Old thing | New thing that replaces it | Files | Remove or keep | Risk | Test that covers it |
|---|---|---|---|---|---|
| Old colours, system fonts, no Balanced | `data-look="v2"`, Inter and JetBrains Mono, Balanced | `packages/tokens` `look.ts`, `NEW_LOOK.phases` | Remove the Off branch and `ByLook` old arms | A window that stored "Dark" under the old look must still open | `look/look.test.tsx` |

## Batch 6 — One phone UI

Three switches describe the same replacement of the v1 phone screens: `phone.v2`, `phone.chat` (Phone chat v2), `phone.new-screens`. `phone.usage` is a fourth door onto plan windows the Mac already shows.

| Old thing | New thing that replaces it | Files | Remove or keep | Risk | Test that covers it |
|---|---|---|---|---|---|
| Single Inbox phone screen | Four tabs (Inbox, Projects, Search, Activity) | `phone.v2` | Remove v1 and the switch | A paired phone on an old build needs the Mac to keep serving the old payload until that build is gone. Ship the delete only when the phone build in the same release speaks v2 | `pnpm live:phone` |
| Current phone Chat screen | Phone chat v2 (cards, risk, press-and-hold for high) | `PHONE_CHAT_LAB_ID` | Remove v1 and the switch | "Always allow" must stay absent on the phone | phone chat tests |
| v1 New chat, Result, Usage, Settings | `phone.new-screens` | phone app screens | Remove v1 and the switch | Usage glance stays read-only | phone screen tests |
| Separate `phone.usage` switch | The Usage screen inside the new phone screens | `phone.usage` vs `phone.new-screens` | Remove `phone.usage` as its own switch; one Usage screen | Limit alert copy stays "Hit a usage limit" only | phone usage tests |

## Batch order

1. Batch 1 (layout and lifecycle). Largest dead-branch delete. Unblocks batch 3.
2. Batch 2 (usage readouts).
3. Batch 3 (composer copies).
4. Batch 4 (Labs rows), split only if one PR cannot carry the test updates. `look.new` may move to batch 5.
5. Batch 5 (tokens) if not folded into 4.
6. Batch 6 (phone) last, because an old phone build still needs the v1 payload.

Each removal PR: one Labs default change is already done by IDX-763; the PR deletes the Off path, the duplicate control, and the tests that only exist for the Off path. Wording stays in `packages/protocol/src/config.ts`. No migration unless batch 1 finds a Mac whose put-away copy never ran (`putAwayMigrated`).
