# IDX-1207 PR overlap map (60 open PRs of emberyard/idx vs desktop D01-D56 and phone P1-P44)

Pulled live 2026-11-20 with `gh pr list/diff` (file lists + full diffs of all 60 PRs). Source baseline: origin/dev worktree `idx-wt/elite-m0`. Evidence = diff lines read. Test files and snapshots ignored for "touch". Confidence: fixed/partial = D (derived from diff, not run); collision = M (file overlap measured).

## 0. Counts

| set | issues | fixed by a PR | partly fixed | collision risk (no fix) | clean (no open PR touches its files) |
|---|---|---|---|---|---|
| Desktop all | 56 | 5 | 7 | 44 | 0 |
| Phone all | 44 | 2 | 0 | 22 | 20 |
| Both all | 100 | 7 | 7 | 66 | 20 |
| Desktop Critical | 7 | 1 | 0 | 6 | 0 |
| Phone Critical | 6 | 2 | 0 | 2 | 2 |
| Desktop High | 18 | 0 | 3 | 15 | 0 |
| Phone High | 15 | 0 | 0 | 10 | 5 |
| Desktop Medium | 23 | 2 | 3 | 18 | 0 |
| Phone Medium | 17 | 0 | 0 | 7 | 10 |
| Critical+High both | 46 | 3 | 3 | 33 | 7 |

Note: Low rows are included in "all" and in section 1; Critical, High and Medium are the requested scope.

## 1. Issue to PR map

Status: FIXED = a PR removes the defect; PART = a PR removes part of it; COLLIDE = no PR fixes it but open PRs edit the same files; CLEAN = no open PR touches its files. "Same-file PRs" lists PR (file names).

### 1a Desktop

| id | sev | issue | status | PR(s) that fix it (evidence) | PR(s) that touch same files without fixing it | none |
|---|---|---|---|---|---|---|
| D01 | Crit | Queued scene · `RA/after-queued-dark-1440.png`, `-light-1440`, `-dark-2560` | COLLIDE | - | 1066 (screen.tsx); 1064 (Composer.tsx); 1063 (screen.tsx); 1060 (screen.tsx); 1059 (screen.tsx); 1058 (screen.tsx); 1057 (screen.tsx, TranscriptRow.tsx); 1056 (ChatStatus.tsx, LiveStatusLine.tsx, TranscriptRow.tsx); 1055 (LiveStatusLine.tsx, TranscriptRow.tsx) +9 more | - |
| D02 | Crit | Turn running · `LAB/screens--turn-empty--dark.png`, `--light` | COLLIDE | - | 1064 (Composer.tsx); 1046 (Composer.tsx); 1043 (Composer.tsx); 1038 (Composer.tsx); 1037 (Composer.tsx); 1023 (Composer.tsx) | - |
| D03 | Crit | Bypass · `LAB/screens--bypass-notice--dark.png`, `--light` | COLLIDE | - | 1066 (SessionRow.tsx); 1062 (marks.tsx); 1050 (SessionRow.tsx, marks.tsx); 1046 (ChatSettings.tsx, Pickers.tsx); 1042 (ChatSettings.tsx, Pickers.tsx); 1037 (Pickers.tsx); 1026 (ChatSettings.tsx); 1019 (Pickers.tsx); 1008 (marks.tsx) +1 more | - |
| D04 | Crit | Bypass · `LAB/screens--bypass-notice--dark.png` vs `--light.png` | COLLIDE | - | 1066 (screen.tsx); 1063 (screen.tsx); 1060 (screen.tsx, screens.stories.tsx); 1059 (screen.tsx, screens.stories.tsx); 1058 (screen.tsx, screens.stories.tsx); 1057 (screen.tsx, screens.stories.tsx); 1045 (BypassOfferRow.tsx) | - |
| D05 | Crit | Question + MCP + snooze · `LAB/screens--question-choices--*.png`, `LAB/screens--mcp-fields--*.png`, `LAB/sc... | FIXED | #1062: chat/ElicitationCard.tsx, PermissionCard.tsx, SnoozePicker.tsx: raw radio/checkbox/date/datetime-local replaced by kit Radio, Check, DateTime (calendar + time list + snooze presets). CI red (renderer-test 3, appearance, gate).; #1008: same files: kit Radio/Check, but date left as typed text field (subset of 1062) | 1066 (Check.tsx); 1056 (ElicitationCard.tsx); 1029 (Check.tsx) | - |
| D06 | Crit | Approval (low/medium) · `LAB/screens--approval-safe--*.png`, `LAB/screens--approval-caution--*.png` | COLLIDE | - | 1066 (screen.tsx); 1063 (screen.tsx); 1060 (screen.tsx); 1059 (screen.tsx, seed.ts); 1058 (screen.tsx, seed.ts); 1057 (screen.tsx); 1046 (ApprovalCard.tsx, parts.tsx); 1043 (ApprovalCard.tsx); 1042 (ApprovalCard.tsx) +4 more | - |
| D07 | Crit | Approval (hold) · `LAB/screens--hold-long--*.png` | COLLIDE | - | 1066 (screen.tsx); 1063 (screen.tsx); 1060 (screen.tsx); 1059 (screen.tsx, seed.ts); 1058 (screen.tsx, seed.ts); 1057 (screen.tsx); 1046 (ApprovalCard.tsx, parts.tsx); 1043 (ApprovalCard.tsx); 1042 (ApprovalCard.tsx) +4 more | - |
| D08 | High | Header title · `RA/after-tools-dark-2560.png`, `RA/after-approval-dark-2560.png`, `RA/after-one-chat-dark-2... | COLLIDE | - | 1063 (SessionHeader.tsx, TopBar.tsx); 1055 (SessionHeader.tsx); 1045 (SessionHeader.tsx); 1042 (SessionHeader.tsx, TopBar.tsx); 1026 (SessionHeader.tsx); 866 (SessionHeader.tsx) | - |
| D09 | High | Layout width · `RA/after-*-dark-2560.png`, `RA/after-*-dark-3840.png` | COLLIDE | - | 1066 (styles.css); 1065 (styles.css); 1064 (styles.css); 1062 (config.ts, styles.css); 1044 (config.ts); 1043 (ChatView.tsx, styles.css); 1042 (styles.css); 1015 (styles.css); 1008 (styles.css) | - |
| D10 | High | Approval · `RA/after-approval-dark-1440.png`, `-light-1440`, `-dark-2560` | COLLIDE | - | 1062 (PermissionCard.tsx); 1046 (ApprovalCard.tsx, parts.tsx); 1045 (StopErrorCard.tsx); 1043 (ApprovalCard.tsx); 1042 (ApprovalCard.tsx); 1038 (parts.tsx); 1037 (ApprovalCard.tsx, parts.tsx); 1015 (ApprovalCard.tsx); 1008 (PermissionCard.tsx) +1 more | - |
| D11 | High | Error · `RA/after-error-dark-1440.png`, `-light-1440`, `-dark-2560` | COLLIDE | - | 1062 (marks.tsx); 1057 (TranscriptRow.tsx, StartFailureView.tsx); 1056 (TranscriptRow.tsx); 1055 (TranscriptRow.tsx); 1050 (marks.tsx); 1045 (StopErrorCard.tsx, TranscriptRow.tsx); 1043 (TranscriptRow.tsx); 1026 (TranscriptRow.tsx); 1008 (marks.tsx) | - |
| D12 | High | Error · `RA/after-error-dark-1440.png` | COLLIDE | - | 1057 (TranscriptRow.tsx); 1056 (TranscriptRow.tsx); 1055 (TranscriptRow.tsx); 1045 (StopErrorCard.tsx, TranscriptRow.tsx); 1043 (TranscriptRow.tsx); 1026 (TranscriptRow.tsx) | - |
| D13 | High | Sidebar selection · `RA/after-approval-dark-1440.png`, `-light-1440`, `-dark-2560`, `-dark-3840` | COLLIDE | - | 1066 (NeedsYouRail.tsx, Sidebar.tsx); 1050 (NeedsYouRail.tsx) | - |
| D14 | High | Header icons · `RA/after-approval-*.png`, `RA/after-error-*.png` vs `RA/after-tools-*.png` | COLLIDE | - | 1063 (SessionHeader.tsx, TopBar.tsx); 1055 (SessionHeader.tsx); 1045 (SessionHeader.tsx); 1042 (SessionHeader.tsx, TopBar.tsx); 1026 (SessionHeader.tsx); 866 (SessionHeader.tsx) | - |
| D15 | High | Tools · `RA/after-tools-dark-1440.png`, `-light-1440` | COLLIDE | - | 1060 (ToolStep.tsx); 1056 (ToolStep.tsx); 1045 (ToolStep.tsx, TurnSummaryCard.tsx) | - |
| D16 | High | Empty chat · `RA/after-empty-dark-1440.png`, `-light-1440`, `-dark-2560`, `-dark-3840`, `LAB/screens--new-c... | PART | #1064: app/NewChatHero.tsx + chat/EmptyThreadTitle.tsx + chat/Transcript.tsx: "Write below. This chat is empty." removed; 28 px hero grouped with the field. No recent-task suggestions added. | 1055 (Transcript.tsx); 1026 (Transcript.tsx) | - |
| D17 | High | Lab · `LAB/kit--field-focus--*.png`, `LAB/kit--field-hover--*.png` vs `kit--field-default` | PART | #1066: lab/kit.stories + lab-shots.mjs: focus stories now force :focus-visible, so the ring shows (story fix; Input.tsx itself unchanged); #1026: kit focus ring on menu search and chat/composer controls (styles/ui) | 1065 (kit.stories.tsx, styles.css); 1064 (styles.css); 1062 (styles.css); 1043 (styles.css); 1042 (styles.css, Button.tsx, Input.tsx); 1029 (Button.tsx); 1015 (styles.css); 1008 (styles.css) | - |
| D18 | High | Lab · `LAB/kit--button-hover--*.png`, `LAB/kit--choice-hover--*.png` | PART | #1066: ui/Check.tsx: checked-choice hover uses primary-hover token; Button hover state not changed | 1065 (kit.stories.tsx, styles.css); 1064 (styles.css); 1062 (styles.css); 1043 (styles.css); 1042 (styles.css, Button.tsx); 1029 (Button.tsx, Check.tsx); 1026 (kit.stories.tsx); 1015 (styles.css); 1008 (styles.css) | - |
| D19 | High | Lab · `LAB/kit--layer-open--dark.png`, `--light.png` | COLLIDE | - | 1058 (overlays.tsx); 1057 (Dialog.tsx); 1042 (Dialog.tsx); 1029 (Popover.tsx); 1026 (Popover.tsx) | - |
| D20 | High | Chat options popover · `LAB/screens--chat-options--*.png` | COLLIDE | - | 1046 (ChatOptionsPickers.tsx, ChatSettings.tsx, Pickers.tsx); 1042 (ChatOptionsPickers.tsx, ChatSettings.tsx, DimmedChip.tsx, Pickers.tsx); 1037 (DimmedChip.tsx, Pickers.tsx); 1026 (ChatSettings.tsx); 1019 (Pickers.tsx); 982 (ChatSettings.tsx) | - |
| D21 | High | Chat options · `LAB/screens--chat-options--*.png` | COLLIDE | - | 1057 (TranscriptRow.tsx); 1056 (TranscriptRow.tsx); 1055 (TranscriptRow.tsx); 1046 (ChatOptionsPickers.tsx, ChatSettings.tsx, Pickers.tsx); 1045 (TranscriptRow.tsx); 1043 (TranscriptRow.tsx); 1042 (ChatOptionsPickers.tsx, ChatSettings.tsx, Pickers.tsx); 1037 (Pickers.tsx); 1026 (TranscriptRow.tsx, ChatSettings.tsx) +2 more | - |
| D22 | High | Running turn · `LAB/screens--turn-empty--*.png` | COLLIDE | - | 1043 (RightPanel.tsx); 982 (ChangesView.tsx) | - |
| D23 | High | Running turn · `LAB/screens--turn-empty--*.png` | COLLIDE | - | 1043 (RightPanel.tsx); 982 (ChangesView.tsx) | - |
| D24 | High | Token jargon · source `chat/liveStatus.ts:56`, `chat/ChatStatus.tsx:280` | COLLIDE | - | 1056 (ChatStatus.tsx, LiveStatusLine.tsx, liveStatus.ts); 1055 (LiveStatusLine.tsx); 1045 (ChatStatus.tsx, LiveStatusLine.tsx); 1043 (ChatStatus.tsx); 1042 (ChatStatus.tsx); 1026 (ChatStatus.tsx, LiveStatusLine.tsx) | - |
| D25 | High | Queued · `RA/after-queued-dark-1440.png`, `-light-1440` | COLLIDE | - | 1057 (TranscriptRow.tsx); 1056 (TranscriptRow.tsx); 1055 (TranscriptRow.tsx); 1045 (CorrectionChip.tsx, TranscriptRow.tsx); 1043 (ChatView.tsx, TranscriptRow.tsx); 1026 (TranscriptRow.tsx) | - |
| D26 | Medi | Queued composer · crop of `RA/after-queued-dark-1440.png` vs `RA/after-one-chat-dark-1440.png` | COLLIDE | - | 1064 (Composer.tsx); 1046 (Composer.tsx); 1043 (ChatView.tsx, Composer.tsx); 1038 (Composer.tsx); 1037 (Composer.tsx); 1023 (Composer.tsx) | - |
| D27 | Medi | Bypass notice (real) · `RA/after-bypass-dark-1440.png`, `-light-1440`, `-dark-2560` | COLLIDE | - | 1060 (screens.stories.tsx); 1059 (screens.stories.tsx); 1058 (screens.stories.tsx); 1057 (screens.stories.tsx); 1045 (BypassOfferRow.tsx) | - |
| D28 | Medi | Approval card styles · `RA/after-approval-light-1440.png`, `RA/after-error-light-1440.png`, `LAB/screens--a... | COLLIDE | - | 1066 (styles.css); 1065 (styles.css); 1064 (styles.css); 1062 (styles.css); 1059 (CardFrame.tsx); 1046 (ApprovalCard.tsx, CardFrame.tsx); 1043 (ApprovalCard.tsx, styles.css); 1042 (ApprovalCard.tsx, CardFrame.tsx, styles.css); 1037 (ApprovalCard.tsx) +3 more | - |
| D29 | Medi | Light theme surfaces · `RA/after-*-light-1440.png` | PART | #1015: packages/tokens/src/look.ts + styles.css: light/balanced sidebar step and opaque hairline, composer ink contrast; #1039: tokens/look.ts + tokens.ts: balanced surface steps, light line contrast (stacked on 1015) | 1066 (styles.css); 1065 (styles.css, tokens.ts); 1064 (styles.css, look.ts, tokens.ts); 1063 (tokens.ts); 1062 (styles.css); 1043 (styles.css, tokens.ts); 1042 (styles.css); 1008 (styles.css) | - |
| D30 | Medi | Composer controls · every `RA/after-*.png` | COLLIDE | - | 1064 (Composer.tsx); 1046 (ChatOptionsPickers.tsx, ChatSettings.tsx, Composer.tsx, Pickers.tsx); 1043 (Composer.tsx); 1042 (ChatOptionsPickers.tsx, ChatSettings.tsx, Pickers.tsx); 1038 (Composer.tsx); 1037 (Composer.tsx, Pickers.tsx); 1026 (ChatSettings.tsx); 1023 (Composer.tsx); 1019 (Pickers.tsx) +1 more | - |
| D31 | Medi | Send button · every `RA/after-*.png` | COLLIDE | - | 1064 (Composer.tsx); 1046 (Composer.tsx); 1043 (Composer.tsx); 1038 (Composer.tsx); 1037 (Composer.tsx); 1023 (Composer.tsx) | - |
| D32 | Medi | Sidebar · every `RA/after-*.png` | COLLIDE | - | 1066 (SessionRow.tsx, Sidebar.tsx); 1062 (marks.tsx); 1050 (SessionRow.tsx, marks.tsx); 1008 (marks.tsx) | - |
| D33 | Medi | Project naming · every `RA/after-*.png` | COLLIDE | - | 1066 (screen.tsx); 1063 (screen.tsx); 1060 (screen.tsx); 1059 (screen.tsx); 1058 (screen.tsx); 1057 (screen.tsx) | - |
| D34 | Medi | Header "Needs you" / "Failed" chips · `RA/after-approval-*`, `RA/after-error-*` | COLLIDE | - | 1063 (SessionHeader.tsx); 1062 (marks.tsx); 1055 (SessionHeader.tsx); 1050 (marks.tsx); 1045 (SessionHeader.tsx, StopErrorCard.tsx); 1042 (SessionHeader.tsx); 1026 (SessionHeader.tsx); 1008 (marks.tsx); 866 (SessionHeader.tsx) | - |
| D35 | Medi | Tools steps · `RA/after-tools-dark-1440.png` vs `LAB/screens--work-steps--*.png` | COLLIDE | - | 1060 (screens.stories.tsx, ToolStep.tsx); 1059 (screens.stories.tsx); 1058 (screens.stories.tsx, WorkRow.tsx); 1057 (screens.stories.tsx); 1056 (CommandSteps.tsx, ToolStep.tsx); 1045 (ToolStep.tsx, WorkRow.tsx) | - |
| D36 | Medi | Step indentation · `LAB/screens--work-steps--*.png`, `LAB/screens--turn-empty--*.png` | COLLIDE | - | 1060 (ToolStep.tsx); 1056 (ToolStep.tsx); 1045 (ToolStep.tsx); 1043 (Disclosure.tsx, Fold.tsx); 1042 (Fold.tsx); 1036 (Fold.tsx) | - |
| D37 | Medi | Tools header row · `RA/after-tools-dark-1440.png` | COLLIDE | - | 1058 (WorkRow.tsx); 1045 (TurnSummaryCard.tsx, WorkRow.tsx) | - |
| D38 | Medi | Changes card · `RA/after-tools-*.png` | COLLIDE | - | 1057 (TranscriptRow.tsx); 1056 (TranscriptRow.tsx); 1055 (TranscriptRow.tsx); 1045 (TranscriptRow.tsx, TurnSummaryCard.tsx); 1043 (TranscriptRow.tsx); 1026 (TranscriptRow.tsx) | - |
| D39 | Medi | Hold to allow · `LAB/screens--hold-short--*.png`, `--hold-long--*.png` | FIXED | #982: chat/HoldAllow.tsx: Button variant danger -> secondary, fill is neutral foreground/15; risk chip carries the red; Run now also normal button | 1046 (ApprovalCard.tsx); 1043 (ApprovalCard.tsx, HoldAllow.tsx); 1042 (ApprovalCard.tsx); 1037 (ApprovalCard.tsx); 1015 (ApprovalCard.tsx) | - |
| D40 | Medi | Shortcut hints · `RA/after-approval-*.png`, `LAB/screens--approval-*` | COLLIDE | - | 1046 (ApprovalCard.tsx, parts.tsx); 1043 (ApprovalCard.tsx); 1042 (ApprovalCard.tsx); 1038 (parts.tsx); 1037 (ApprovalCard.tsx, parts.tsx); 1015 (ApprovalCard.tsx); 982 (ApprovalCard.tsx) | - |
| D41 | Medi | High-risk approval · `LAB/screens--approval-serious--*.png` | COLLIDE | - | 1046 (ApprovalCard.tsx, parts.tsx); 1043 (ApprovalCard.tsx); 1042 (ApprovalCard.tsx); 1038 (parts.tsx); 1037 (ApprovalCard.tsx, parts.tsx); 1015 (ApprovalCard.tsx); 982 (ApprovalCard.tsx) | - |
| D42 | Medi | MCP form · `LAB/screens--mcp-fields--*.png` | COLLIDE | - | 1062 (ElicitationCard.tsx); 1056 (ElicitationCard.tsx); 1008 (ElicitationCard.tsx) | - |
| D43 | Medi | Question card · `LAB/screens--question-choices--*.png` | COLLIDE | - | 1062 (PermissionCard.tsx); 1008 (PermissionCard.tsx) | - |
| D44 | Medi | Settings · `LAB/screens--settings--*.png`, `--appearance--*`, `--labs-limited--*` | COLLIDE | - | 1066 (SettingsView.tsx); 1065 (SettingsNav.tsx, SettingsView.tsx); 1054 (SettingsView.tsx); 1042 (SettingsView.tsx) | - |
| D45 | Medi | Appearance · `LAB/screens--appearance--*.png` | FIXED | #1065: settings/pages/appearance.tsx: ThemePreview swatches + RadioGroup removed; Segmented System/Light/Dark only | - | - |
| D46 | Medi | Settings copy · `LAB/screens--settings--*.png`, `--labs-limited--*.png` | COLLIDE | - | 1066 (SettingsView.tsx); 1065 (SettingsView.tsx); 1061 (settingsLab.tsx); 1054 (SettingsView.tsx); 1042 (SettingsView.tsx); 1036 (LabsSettings.tsx); 982 (LabsSettings.tsx) | - |
| D47 | Medi | Projects + remove dialog · `LAB/screens--remove-dialog--*.png` | PART | #982: remove dialogs show last two folders of a path (raw /private/tmp path fixed); triple "Projects" title and stuck "What it is" not touched | 1050 (FoundFolders.tsx, ProjectsTable.tsx); 1043 (ProjectsPage.tsx); 1042 (ProjectsPage.tsx, ProjectsTable.tsx) | - |
| D48 | Medi | Inbox row · `LAB/screens--quiet-row--*.png` | PART | #982: inbox/WorkingRow.tsx: duration shown once when quiet (row-quiet replaces row-elapsed); stalled agent still listed under Working | 1057 (InboxPage.tsx); 1050 (WorkingRow.tsx); 1042 (InboxPage.tsx) | - |
| D49 | Low | Usage footer · `LAB/screens--usage-popover--*.png` | PART | #1066: lab/screen.tsx: usage story now opens the popover (setUsagePanelOpen); "88% used" wording not changed | 1063 (UsageBar.tsx); 1060 (screens.stories.tsx); 1059 (screens.stories.tsx); 1058 (screens.stories.tsx); 1057 (screens.stories.tsx); 1042 (UsageBar.tsx, UsageStrip.tsx); 1036 (UsageBar.tsx, UsageStrip.tsx); 1026 (UsageBar.tsx, UsageStrip.tsx) | - |
| D50 | Low | Lab kit · `LAB/kit--toast-default--*.png` | FIXED | #1066: lab/kit.stories.tsx: toast story fires toast on mount and shots wait for [data-kit="toast"] | 1065 (kit.stories.tsx, Toast.tsx); 1029 (Toast.tsx); 1026 (kit.stories.tsx, Toast.tsx) | - |
| D51 | Low | Lab kit · `LAB/kit--nav-default--*.png`, `LAB/kit--mark-*--*.png` | COLLIDE | - | 1066 (kit.stories.tsx); 1065 (kit.stories.tsx, KitSheet.tsx); 1064 (KitSheet.tsx); 1062 (KitSheet.tsx); 1044 (KitSheet.tsx); 1026 (kit.stories.tsx, KitSheet.tsx); 1019 (KitSheet.tsx); 983 (KitSheet.tsx) | - |
| D52 | Low | Lab kit · `LAB/kit--surface-*--*.png` | COLLIDE | - | 1065 (Toast.tsx, KitSheet.tsx); 1064 (KitSheet.tsx); 1062 (KitSheet.tsx); 1044 (KitSheet.tsx); 1029 (Toast.tsx); 1026 (Meter.tsx, Toast.tsx, KitSheet.tsx); 1019 (KitSheet.tsx); 983 (KitSheet.tsx) | - |
| D53 | Low | Lab kit · `LAB/kit--choice-*--dark.png` | COLLIDE | - | 1066 (kit.stories.tsx); 1065 (kit.stories.tsx); 1026 (kit.stories.tsx) | - |
| D54 | Low | Lab kit · `LAB/kit--fold-open--*.png` | COLLIDE | - | 1043 (Fold.tsx); 1042 (Fold.tsx); 1036 (Fold.tsx) | - |
| D55 | Low | Lab · `LAB/screens--sidebar--*.png`, `--chat-with-answer--*.png` | FIXED | #1066: lab/screen.tsx: sidebar story is a 2-project list with working/error/done/needs_you/idle rows | 1063 (screen.tsx); 1060 (screen.tsx, screens.stories.tsx); 1059 (screen.tsx, screens.stories.tsx); 1058 (screen.tsx, screens.stories.tsx); 1057 (screen.tsx, screens.stories.tsx) | - |
| D56 | Low | Message actions · every `RA/after-*` with a reply | COLLIDE | - | 1057 (TranscriptRow.tsx); 1056 (TranscriptRow.tsx); 1055 (TranscriptRow.tsx); 1045 (TranscriptRow.tsx); 1043 (TranscriptRow.tsx); 1026 (TranscriptRow.tsx) | - |

### 1b Phone

| id | sev | issue | status | PR(s) that fix it (evidence) | PR(s) that touch same files without fixing it | none |
|---|---|---|---|---|---|---|
| P1 | Crit | approval-dark-320.png, error-dark-320.png, queued-dark-320.png, resultfail-dark-320.png, ship-*-dark-320.pn... | FIXED | #1014: screens/Chat.tsx + styles.css: model/mode chips moved into .composer-tools row under the textarea; .composer-row becomes a column so the field takes full width (not captured at 320/360) | 1030 (Chat.tsx); 1016 (Chat.tsx, styles.css) | - |
| P2 | Crit | approval-dark-360.png, ship-failing-dark-360.png, comments-dark-360.png | FIXED | #1014: same as P1 | 1030 (Chat.tsx); 1016 (Chat.tsx, styles.css) | - |
| P3 | Crit | ship-failing-dark-320.png | COLLIDE | - | 1016 (styles.css); 1014 (styles.css) | - |
| P4 | Crit | resultfail-dark-390.png, resultfail-light-390.png, resultfail-dark-320.png | COLLIDE | - | 1030 (Chat.tsx, store.ts); 1016 (Approve.tsx, Chat.tsx); 1014 (Chat.tsx) | - |
| P5 | Crit | usage-dark-390.png, usage-light-390.png, usage-dark-320.png, usage-dark-768.png | CLEAN | - | - | yes |
| P6 | Crit | done-dark-390.png, done-light-390.png | CLEAN | - | - | yes |
| P7 | High | queued-dark-390.png, queued-light-390.png, queued-dark-414.png | COLLIDE | - | 1030 (Chat.tsx); 1016 (Chat.tsx); 1014 (Chat.tsx) | - |
| P8 | High | queued-dark-390.png | COLLIDE | - | 1030 (Chat.tsx); 1016 (Chat.tsx); 1014 (Chat.tsx) | - |
| P9 | High | queued-dark-390.png | COLLIDE | - | 1030 (Chat.tsx); 1016 (Chat.tsx); 1014 (Chat.tsx) | - |
| P10 | High | error-dark-390.png, error-light-390.png, error-dark-768.png | CLEAN | - | - | yes |
| P11 | High | error-dark-390.png | CLEAN | - | - | yes |
| P12 | High | error-dark-390.png | COLLIDE | - | 1030 (Chat.tsx); 1016 (Chat.tsx); 1014 (Chat.tsx) | - |
| P13 | High | ship-pending-dark-390.png, ship-failing-dark-390.png, comments-dark-390.png | CLEAN | - | - | yes |
| P14 | High | changes-dark-390.png, changes-light-390.png, changes-dark-768.png | CLEAN | - | - | yes |
| P15 | High | changes-dark-390.png, changes-dark-320.png | COLLIDE | - | 1016 (styles.css); 1014 (styles.css) | - |
| P16 | High | approval-dark-390.png, error-dark-390.png, changes-dark-390.png | COLLIDE | - | 1016 (styles.css); 1014 (styles.css) | - |
| P17 | High | approval-dark-390.png, approval-light-390.png | COLLIDE | - | 1059 (NeedsCard.tsx); 1016 (Approve.tsx) | - |
| P18 | High | approval-dark-390.png | COLLIDE | - | 1030 (Chat.tsx); 1016 (Chat.tsx, styles.css); 1014 (Chat.tsx, styles.css) | - |
| P19 | High | empty-dark-768.png, one-dark-768.png, done-dark-768.png, ship-pending-dark-768.png | COLLIDE | - | 1040 (app.tsx); 1030 (app.tsx); 1016 (app.tsx, styles.css); 1014 (styles.css) | - |
| P20 | High | approval-dark-390.png, error-dark-390.png, queued-dark-390.png, ship-pending-dark-390.png | COLLIDE | - | 1030 (Chat.tsx); 1016 (Chat.tsx, styles.css); 1014 (Chat.tsx, styles.css) | - |
| P21 | High | empty-dark-390.png vs one-dark-390.png | CLEAN | - | - | yes |
| P22 | Medi | empty-dark-390.png, offline-dark-390.png | CLEAN | - | - | yes |
| P23 | Medi | offline-dark-390.png, offline-light-390.png | CLEAN | - | - | yes |
| P24 | Medi | offline-dark-390.png, offline-dark-320.png | CLEAN | - | - | yes |
| P25 | Medi | offline-dark-320.png | CLEAN | - | - | yes |
| P26 | Medi | ship-pending-dark-320.png, ship-failing-dark-320.png, ship-merged-dark-320.png | COLLIDE | - | 1014 (ui.tsx) | - |
| P27 | Medi | ship-failing-dark-390.png, ship-failing-light-414.png | CLEAN | - | - | yes |
| P28 | Medi | ship-merged-dark-390.png | CLEAN | - | - | yes |
| P29 | Medi | ship-pending-dark-390.png vs ship-failing / ship-merged | CLEAN | - | - | yes |
| P30 | Medi | comments-dark-390.png, ship-*-dark-390.png | CLEAN | - | - | yes |
| P31 | Medi | comments-dark-390.png, comments-light-390.png | CLEAN | - | - | yes |
| P32 | Medi | comments-dark-768.png | COLLIDE | - | 1030 (Chat.tsx); 1016 (Chat.tsx); 1014 (Chat.tsx) | - |
| P33 | Medi | one-dark-390.png | CLEAN | - | - | yes |
| P34 | Medi | done-dark-390.png, done-dark-320.png | COLLIDE | - | 1059 (NeedsCard.tsx) | - |
| P35 | Medi | one-dark-390.png, done-dark-390.png | COLLIDE | - | 1014 (ui.tsx) | - |
| P36 | Medi | done-dark-390.png | COLLIDE | - | 1059 (NeedsCard.tsx) | - |
| P37 | Medi | approval-dark-390.png, ship-*-dark-390.png | COLLIDE | - | 1030 (Chat.tsx); 1016 (Chat.tsx); 1014 (ui.tsx, Chat.tsx) | - |
| P38 | Medi | bare-dark-390.png | COLLIDE | - | 1030 (Chat.tsx); 1016 (Chat.tsx); 1014 (Chat.tsx, NewChat.tsx) | - |
| P39 | Low | approval-dark-390.png | COLLIDE | - | 1016 (Approve.tsx) | - |
| P40 | Low | changes-dark-390.png | CLEAN | - | - | yes |
| P41 | Low | comments-dark-390.png, ship-pending-dark-390.png | CLEAN | - | - | yes |
| P42 | Low | comments-dark-390.png | COLLIDE | - | 1016 (styles.css); 1014 (styles.css) | - |
| P43 | Low | empty-dark-390.png | CLEAN | - | - | yes |
| P44 | Low | approval-dark-390.png | COLLIDE | - | 1059 (NeedsCard.tsx); 1016 (Approve.tsx) | - |

## 2. PR table

CI = status checks from `gh pr list` (the "appearance" check is red on most PRs: systemic, not per-PR).

| PR | title | mergeable | CI | files area (count) | issues it fixes | issues it collides with (Crit/High first) | recommendation |
|---|---|---|---|---|---|---|---|
| 1066 | IDX-1192 Put desktop rows and lab pictures on the measured scale | MERGEABLE | green | renderer 14, lab 2, renderer-tools 1 | D17 (part); D18 (part); D49 (part); D50; D55 | **D01**, **D03**, **D04**, **D05**, **D06**, **D07**, **D09**, **D13**, D28, D29, D32, D33, D44, D46, D51, D53 | land first (D50, D55, D49, D17/D18 lab, sidebar row geometry; green). Land before 1065 (both edit settings/row/rows.tsx + SettingsView + styles.css) |
| 1065 | IDX-1191 Settings, menus, tooltips and toasts match Claude | MERGEABLE | green | renderer 14, tokens 5, lab 1 | D45 | **D09**, **D17**, **D18**, D28, D29, D44, D46, D50, D51, D52, D53 | land first after 1066 (D45; settings look). Rebase on 1066. |
| 1064 | IDX-1191 Composer slab and empty-thread grouping | MERGEABLE | green | renderer 11, tokens 7 | D16 (part) | **D01**, **D02**, **D09**, **D17**, **D18**, D26, D28, D29, D30, D31, D51, D52 | land first (D16; composer slab; green) |
| 1063 | IDX-1191 Quiet the chat frame toward the measured desktop | MERGEABLE | green | renderer 10, tokens 3, lab 1 | - | **D01**, **D04**, **D06**, **D07**, **D08**, **D14**, D29, D33, D34, D49, D55 | land first (header crumb + icon pitch: clears SessionHeader/TopBar before D08/D14 fixes; green) |
| 1062 | IDX-1194 Wire the date picker into snooze and tool questions | MERGEABLE | red: renderer-test (3), gate | renderer 21, lab 2, tokens 2 | D05 | **D03**, **D09**, **D10**, **D11**, **D17**, **D18**, D28, D29, D32, D34, D42, D43, D51, D52 | land first after CI fix (D05 critical; supersedes 1008 and 1044). 3 checks red. |
| 1061 | IDX-1192 Add lab stories for every Settings page | MERGEABLE | green | renderer 5, lab 2, phone-web 1 | - | D46 | land first (settings lab stories; green; low collision) |
| 1060 | IDX-1192 Lab stories for every chat thread state | MERGEABLE | green | lab 4, renderer 4, renderer-tools 2 | - | **D01**, **D04**, **D06**, **D07**, **D15**, D27, D33, D35, D36, D49, D55 | land first (lab chat stories; fixtures edited by D01/D06/D33/D04 fixes live in lab/screen.tsx). Green. |
| 1059 | IDX-1192 Add lab stories for the main pages | MERGEABLE | green | renderer 7, phone-web 3, renderer-tools 3 | - | **D01**, **D04**, **D06**, **D07**, **P17**, D27, D28, D33, D35, D49, D55, P34, P36, P44 | land first (lab page stories + phone NeedsCard risk reason). Green. |
| 1058 | IDX-1192 Show the right panel and overlays in the screen lab | MERGEABLE | red: renderer-test-light (3), gate | renderer 8, lab 7, renderer-tools 2 | - | **D01**, **D04**, **D06**, **D07**, **D19**, D27, D33, D35, D37, D49, D55 | rebase after fixes (lab overlays stories; CI red renderer-test-light + gate). Fix overlay D19 in same files. |
| 1057 | IDX-1192 Lab stories for the unhappy paths | MERGEABLE | green | renderer 18, renderer-tools 2, lab 2 | - | **D01**, **D04**, **D06**, **D07**, **D11**, **D12**, **D19**, **D21**, **D25**, D27, D33, D35, D38, D48, D49, D55, D56 | land early (lab unhappy-path stories + Dialog footer; green). Collides with D11/D12 (StartFailureView, TranscriptRow). |
| 1056 | IDX-1196 Fix chat races in copy, status, and shell output | UNKNOWN | only "appearance" red | renderer 40 | - | **D01**, **D05**, **D11**, **D12**, **D15**, **D21**, **D24**, **D25**, D35, D36, D38, D42, D56 | rebase after fixes (chat race fixes; ChatStatus, LiveStatusLine, liveStatus.ts, TranscriptRow, ElicitationCard). CI: appearance |
| 1055 | IDX-1196 Keep streamed text and stop the thread redrawing on each token | UNKNOWN | red: check, gate | renderer 27 | - | **D01**, **D08**, **D11**, **D12**, **D14**, **D16**, **D21**, **D24**, **D25**, D34, D38, D56 | rebase after fixes (streaming perf; SessionHeader, Transcript, TranscriptRow, LiveStatusLine) |
| 1054 | IDX-1196 Keep the latest settings write when an older one returns | UNKNOWN | only "appearance" red | renderer 21 | - | D44, D46 | unrelated (settings write races); settings files only |
| 1053 | IDX-1196 Keep a queued iPhone message, a reconnect, and a saved list from stepping on each other. | UNKNOWN | only "appearance" red | iphone 22, other 3 | - | - | unrelated |
| 1052 | IDX-1196 Fix host leaks, lost snapshots, and path escapes | UNKNOWN | only "appearance" red | host 55 | - | - | unrelated |
| 1051 | IDX-1191 Replace browser tooltips on the other main pages | UNKNOWN | only "appearance" red | renderer 37, scripts 1 | - | - | rebase after fixes (tooltips on other pages; low collision) |
| 1050 | IDX-1191 Replace browser tooltips on the sidebar, inbox, projects and activity | UNKNOWN | only "appearance" red | renderer 33, scripts 4 | - | **D03**, **D11**, **D13**, D32, D34, D47, D48 | rebase after fixes (tooltips: sidebar, inbox, projects; SessionRow, marks, NeedsYouRail, WorkingRow) |
| 1049 | IDX-1193 Cover the untested iPhone connection, queue, and approval paths | UNKNOWN | only "appearance" red | iphone 13 | - | - | unrelated |
| 1048 | IDX-1168 Cut the first window's script | MERGEABLE | only "appearance" red | renderer 27, scripts 1 | - | - | unrelated (bundle split); touches many renderer files lightly, low risk |
| 1047 | IDX-1196 Keep adapter sessions inside their folders | UNKNOWN | only "appearance" red | adapters 27, other 8, scripts 1 | - | - | unrelated |
| 1046 | IDX-1191 Message box and approval hover tips use the app tooltip | UNKNOWN | only "appearance" red | renderer 25, scripts 4 | - | **D01**, **D02**, **D03**, **D06**, **D07**, **D10**, **D20**, **D21**, D26, D28, D30, D31, D39, D40, D41 | rebase after fixes (tooltips: ApprovalCard, parts.tsx, ChatOptionsPickers, ChatSettings) |
| 1045 | IDX-1191 Chat hover tips use the app tooltip | UNKNOWN | only "appearance" red | renderer 53, scripts 6 | - | **D01**, **D04**, **D08**, **D10**, **D11**, **D12**, **D14**, **D15**, **D21**, **D24**, **D25**, D27, D34, D35, D36, D37, D38, D56 | rebase after fixes (60-file tooltip pass over chat hot files: TranscriptRow, ChatStatus, LiveStatusLine, SessionHeader, StopErrorCard, BypassOfferRow). Land early or every chat fix rebases. |
| 1044 | IDX-1194 Add a kit date and time picker | UNKNOWN | only "appearance" red | renderer 12, tokens 2, lab 1 | - | **D09**, D51, D52 | close as superseded by 1062 (file set is a subset: DateTime kit is inside 1062) |
| 1043 | IDX-1194 One motion scale for the desktop kit | UNKNOWN | red: check, gate | renderer 19, tokens 3, lab 1 | - | **D01**, **D02**, **D06**, **D07**, **D09**, **D10**, **D11**, **D12**, **D17**, **D18**, **D21**, **D22**, **D23**, **D24**, **D25**, D26, D28, D29, D30, D31, D36, D38, D39, D40, D41, D47, D54, D56 | rebase after fixes (motion scale: Composer, ChatView, TranscriptRow, ApprovalCard, HoldAllow, Fold; body text is a copy of 1044, mismatch). CI red check+gate. |
| 1042 | IDX-1196 Keep layouts inside the window from the minimum size to a wide display | UNKNOWN | only "appearance" red | renderer 58 | - | **D01**, **D03**, **D06**, **D07**, **D08**, **D09**, **D10**, **D14**, **D17**, **D18**, **D19**, **D20**, **D21**, **D24**, D28, D29, D30, D34, D36, D39, D40, D41, D44, D46, D47, D48, D49, D54 | rebase after fixes (59-file responsive pass; ApprovalCard, SessionHeader, TopBar, Dialog, ChatOptions, Settings: highest collision magnet; only "appearance" red). Land early or every fix rebases. |
| 1041 | IDX-1196 Keep desktop quit, updates and notifications from dropping work | UNKNOWN | only "appearance" red | desktop-main 48 | - | - | unrelated |
| 1040 | IDX-1193 Show every phone web screen in the preview | MERGEABLE | only "appearance" red | phone-web 6, host 1 | - | **P19** | rebase after 1014 (stacked on it; phone web preview sweep, app.tsx/preview.ts) |
| 1039 | IDX-1194 Raise balanced surface steps and light line contrast | UNKNOWN | red: check, renderer-test (2), renderer-test (3), gate | tokens 5, iphone 1 | D29 (part) | - | rebase after 1015 (stacked on 1015 branch; 5 checks red) |
| 1038 | IDX-1194 Add chat number keys and previous Needs You | UNKNOWN | red: check, renderer-test (4), gate | renderer 15, desktop-main 3 | - | **D01**, **D02**, **D06**, **D07**, **D10**, D26, D30, D31, D40, D41 | rebase after fixes (shortcuts; Composer.tsx, approval/parts.tsx; 4 checks red) |
| 1037 | IDX-1196 Keep the composer and approval cards on the chat you are looking at | UNKNOWN | only "appearance" red | renderer 26 | - | **D01**, **D02**, **D03**, **D06**, **D07**, **D10**, **D20**, **D21**, D26, D28, D30, D31, D39, D40, D41 | rebase after fixes (composer/approval chat-scoping; Composer.tsx, ApprovalCard, parts.tsx) |
| 1036 | IDX-1191 Replace browser hover text in Settings, usage and the kit | UNKNOWN | red: renderer-test (1), renderer-test (2), gate | renderer 34, scripts 11 | - | D36, D46, D49, D54 | rebase after fixes (tooltips in settings/usage/kit; CI red) |
| 1035 | IDX-1196 Stop live and CI checks from passing when a gate hides the failure | UNKNOWN | only "appearance" red | scripts 16 | - | - | unrelated |
| 1034 | IDX-1196 Fix races that drop watches, marks, and closed pages | UNKNOWN | only "appearance" red | renderer 18 | - | - | unrelated (panel races) |
| 1033 | IDX-1195 Wait for live checks instead of a fixed pause | MERGEABLE | only "appearance" red | scripts 6, desktop-main 5, renderer 1 | - | - | unrelated (live check waits, panel NativeViewHost) |
| 1032 | IDX-1196 Stop a bad version or a truncated suite from passing a release check | UNKNOWN | only "appearance" red | scripts 10 | - | - | unrelated |
| 1031 | IDX-1193 Use shared tokens for iPhone colours, sizes, and type | MERGEABLE | only "appearance" red | iphone 28, renderer 1 | - | - | unrelated to these lists (iPhone native, stacked on 1003) |
| 1030 | IDX-1196 Fix phone races that drop messages and forward revoked calls | UNKNOWN | only "appearance" red | phone-web 8, host 6 | - | **P1**, **P2**, **P4**, **P7**, **P8**, **P9**, **P12**, **P18**, **P19**, **P20**, P32, P37, P38 | rebase after fixes (phone races; Chat.tsx outbox, app.tsx, store.ts; collides P4/P7-P9/P12/P18/P20) |
| 1029 | IDX-1196 Fix kit defects in pickers, notices, and overlays | UNKNOWN | only "appearance" red | renderer 26, tokens 2 | - | **D05**, **D17**, **D18**, **D19**, D50, D52 | rebase after fixes (kit defects: Popover, Button, Check, Toast) |
| 1028 | IDX-1196 Cover host crash, duplicate, and permission edges | MERGEABLE | only "appearance" red | host 18, desktop-main 1, scripts 1 | - | - | unrelated |
| 1027 | IDX-1193 Phone web tests for pairing, reconnect, and blocks | UNKNOWN | green | phone-web 9 | - | - | unrelated (phone web tests + ship.ts/connection.ts logic) |
| 1026 | IDX-1196 Name controls and say risk in words | MERGEABLE | green | renderer 39, lab 1 | D17 (part) | **D01**, **D03**, **D08**, **D11**, **D12**, **D14**, **D16**, **D18**, **D19**, **D20**, **D21**, **D24**, **D25**, D30, D34, D38, D49, D50, D51, D52, D53, D56 | land early (a11y kit pass; green, mergeable, 42 files; touches TranscriptRow/ChatStatus/LiveStatusLine hot files so land before D24/D25/D12 fixes) |
| 1025 | IDX-1196 Keep a later reminder, alert, and park undo | UNKNOWN | green | renderer 11 | - | - | unrelated (sidebar timers/undo); touches sidebar files lightly |
| 1024 | IDX-1196 Keep chats up when a CLI stream errors | UNKNOWN | only "appearance" red | adapters 17, acp 4, scripts 1 | - | - | unrelated |
| 1023 | IDX-1196 Test renderer send, scroll, and approval edges | UNKNOWN | green | renderer 13 | - | **D01**, **D02**, D26, D30, D31 | land first (tests only + Composer.tsx send guard; green, low risk, clears Composer before D02/D26/D30/D31) |
| 1022 | IDX-1191 Replace panel and terminal titles with the kit tooltip | UNKNOWN | only "appearance" red | renderer 15, scripts 4 | - | - | rebase after fixes (panel/terminal tooltips) |
| 1019 | IDX-1194 Say chat where the screen meant a chat | UNKNOWN | only "appearance" red | renderer 7, scripts 4 | - | **D03**, **D20**, **D21**, D30, D51, D52 | rebase after fixes (copy: session -> chat; touches Pickers.tsx, stoppedAsk copy) |
| 1016 | IDX-1185 Let a browser use the Mac through the relay | UNKNOWN | red: check, gate | phone-web 21, link 4, relay 4 | - | **P1**, **P2**, **P3**, **P4**, **P7**, **P8**, **P9**, **P12**, **P15**, **P16**, **P17**, **P18**, **P19**, **P20**, P32, P37, P38, P39, P42, P44 | rebase after fixes (use-anywhere web link; phone Chat.tsx composer form, Approve.tsx, styles.css; collides P4/P17/P18/P44, P7-P9, P19/P20) |
| 1015 | IDX-1191 Separate the sidebar from the window | MERGEABLE | red: renderer-test-light (2), renderer-test-light (3), gate | tokens 8, renderer 4, renderer-tools 1 | D29 (part) | **D01**, **D06**, **D07**, **D09**, **D10**, **D17**, **D18**, D28, D39, D40, D41 | rebase after fixes (D29 partial; CI red renderer-test-light + gate). Fix CI, then land before approval-card fixes (D28/D06/D10). |
| 1014 | IDX-1193 Phone web matches the quiet Bypass chip and desktop chat look | UNKNOWN | green | phone-web 7 | P1; P2 | **P3**, **P4**, **P7**, **P8**, **P9**, **P12**, **P15**, **P16**, **P18**, **P19**, **P20**, P26, P32, P35, P37, P38, P42 | land first (P1+P2 critical; also quiet Bypass chip on phone web). Then 1040 (stacked on it) rebases. 1016 collides in Chat.tsx composer form. |
| 1011 | IDX-1185 iPhone Use anywhere link | UNKNOWN | red: check, gate | iphone 40, other 2, host 1 | - | - | unrelated |
| 1010 | IDX-1185 Lock-screen alerts through APNs | MERGEABLE | red: check, gate | host 15, iphone 15, ci 1 | - | - | unrelated |
| 1008 | IDX-1191 Finish the remaining desktop gap look | UNKNOWN | red: renderer-test (3), gate | renderer 7, scripts 1 | D05 | **D03**, **D09**, **D10**, **D11**, **D17**, **D18**, D28, D29, D32, D34, D42, D43 | close as superseded by 1062 (file set is a subset; date field there is only a text box) |
| 1006 | IDX-1195 Run a manual live-suite trial on Linux | UNKNOWN | red: report | scripts 13, ci 1, desktop-main 1 | - | - | unrelated |
| 1003 | IDX-1193 Quiet Bypass chip on the iPhone app | UNKNOWN | green | iphone 21 | - | - | unrelated to these lists (iPhone native quiet Bypass chip). Note: still a red chip. |
| 986 | IDX-1189 Rerun a failed live suite alone, twice, and record it | MERGEABLE | only "appearance" red | scripts 6, docs 1 | - | - | unrelated (live-suite retry script; base main) |
| 983 | IDX-1185 Use anywhere settings page | UNKNOWN | red: check, renderer-test (3), renderer-test (4), gate | host 25, renderer 8, relay 4 | - | D51, D52 | rebase after fixes |
| 982 | IDX-1178 Desktop polish round 5 | UNKNOWN | green | renderer 16 | D39; D47 (part); D48 (part) | **D03**, **D06**, **D07**, **D10**, **D20**, **D21**, **D22**, **D23**, D28, D30, D40, D41, D46 | land first (D39 + D47/D48 partial; touches ApprovalCard/HoldAllow before D06/D10/D40/D41 fixes). CI cancelled: rerun. |
| 963 | IDX-1185 Host link to a paired phone | UNKNOWN | only "appearance" red | host 23, relay 7, link 2 | - | - | unrelated |
| 962 | IDX-1185 Keep the Mac awake for phone access while charging | UNKNOWN | red: light, gate | desktop-main 6, host 5, renderer 1 | - | - | unrelated |
| 866 | IDX-1152 Fix the CLI mark placement the display checks flag | CONFLICTING | green | renderer 2, scripts 1 | - | **D08**, **D14**, D34 | close as stale or rebase (CONFLICTING, base main, header CLI mark placement) |

Bold = Critical/High issue. CONFLICTING = 866 only; UNKNOWN = GitHub has not recomputed (treat as needs a test merge).

Stacks and supersets: 1040 -> 1014; 1031 -> 1003; 1039 -> 1015; 1010 -> 963; 1044 and 1008 are file-subsets of 1062; 963 shares 38 of its 42 files with 983. Review PRs IDX-1196 (rev*, thost, trend, resp, a11y) are race/test passes and carry no review-list fixes.

## 3. Hot files (source files most Critical/High issues point at)

| file | Crit/High issues pointing at it | open PRs touching it |
|---|---|---|
| P:screens/Chat.tsx | 9: P1, P2, P4, P7, P8, P9, P12, P18, P20 | 3: #1030, #1016, #1014 |
| P:styles.css | 8: P1, P2, P3, P15, P16, P18, P19, P20 | 2: #1016, #1014 |
| R:chat/TranscriptRow.tsx | 5: D01, D11, D12, D21, D25 | 6: #1057, #1056, #1055, #1045, #1043, #1026 |
| apps/renderer/lab/screen.tsx | 4: D01, D04, D06, D07 | 6: #1066, #1063, #1060, #1059, #1058, #1057 |
| R:styles.css | 3: D09, D17, D18 | 8: #1066, #1065, #1064, #1062, #1043, #1042, #1015, #1008 |
| R:approval/ApprovalCard.tsx | 3: D06, D07, D10 | 6: #1046, #1043, #1042, #1037, #1015, #982 |
| R:composer/ChatSettings.tsx | 3: D03, D20, D21 | 4: #1046, #1042, #1026, #982 |
| R:composer/Pickers.tsx | 3: D03, D20, D21 | 4: #1046, #1042, #1037, #1019 |
| R:approval/parts.tsx | 3: D06, D07, D10 | 3: #1046, #1038, #1037 |
| R:app/ChatView.tsx | 3: D01, D09, D25 | 1: #1043 |
| R:chat/StopErrorCard.tsx | 3: D10, D11, D12 | 1: #1045 |
| R:composer/Composer.tsx | 2: D01, D02 | 6: #1064, #1046, #1043, #1038, #1037, #1023 |
| R:chat/SessionHeader.tsx | 2: D08, D14 | 6: #1063, #1055, #1045, #1042, #1026, #866 |
| R:chat/ChatStatus.tsx | 2: D01, D24 | 5: #1056, #1045, #1043, #1042, #1026 |
| R:chat/LiveStatusLine.tsx | 2: D01, D24 | 4: #1056, #1055, #1045, #1026 |
| R:sidebar/marks.tsx | 2: D03, D11 | 3: #1062, #1050, #1008 |
| apps/renderer/lab/kit.stories.tsx | 2: D17, D18 | 3: #1066, #1065, #1026 |
| R:chat/PermissionCard.tsx | 2: D05, D10 | 2: #1062, #1008 |
| R:ui/Check.tsx | 2: D05, D18 | 2: #1066, #1029 |
| apps/renderer/lab/seed.ts | 2: D06, D07 | 2: #1059, #1058 |
| R:shell/TopBar.tsx | 2: D08, D14 | 2: #1063, #1042 |
| R:ui/Button.tsx | 2: D17, D18 | 2: #1042, #1029 |
| R:composer/ChatOptionsPickers.tsx | 2: D20, D21 | 2: #1046, #1042 |
| R:panel/RightPanel.tsx | 2: D22, D23 | 1: #1043 |
| R:review/ChangesView.tsx | 2: D22, D23 | 1: #982 |
| P:parts/Approve.tsx | 2: P4, P17 | 1: #1016 |

R: = apps/renderer/src, P: = apps/phone/src. Critical/High files no open PR touches (safe to fix now): R:ui/ModeGlyph.tsx (D03), R:approval/riskWord.ts and pending.ts (D06), R:composer/stopState.ts and useRequestStop.ts (D02), R:composer/BypassConfirm.tsx (D04), R:lib/readingWidth.ts and chat/ChatWidthMenu.tsx (D09), R:chat/AnswerActions.tsx (D12), P:screens/Usage.tsx (P5), P:screens/Home.tsx (P6), P:parts/TurnEndCard.tsx (P3).

## 4. Unknowns

| unknown | how to find out |
|---|---|
| Whether 1014 really fixes P1/P2 at 320/360 | run `apps/phone` capture-sweep (from 1040) at 320 and 360 |
| Whether 1062 CI failures are the baseline-picture drift or real | open the failing `renderer-test (3)` and `gate` logs |
| "UNKNOWN" mergeable on 38 PRs | test-merge each into dev or wait for GitHub recompute |
| Phone usage blank (P5): code or fixture | Usage.tsx is untouched by every PR; check `preview.ts` scene `usage` (touched by 1040/1016/1014) |
| Fixed/partial verdicts are read from diffs, not run | land in a scratch branch and re-shoot the review pictures |
| Correction to the review: 1003/1014 keep Bypass as a red chip on iPhone/phone web, which conflicts with the owner no-red-Bypass ruling that D03 cites for desktop | owner to confirm whether phone is exempt |

## 5. Land-first order (top 10)

| # | PR | why first | CI | issues cleared |
|---|---|---|---|---|
| 1 | 1014 | 2 phone Critical fixed; 1040 and 1016 build on its Chat.tsx/styles.css | green | P1, P2 |
| 2 | 1066 | lab fixes + sidebar row geometry; edits rows.tsx/SettingsView/styles.css that 1065 also edits | green | D50, D55, D49 (part), D17/D18 (part) |
| 3 | 1064 | composer slab + empty hero; clears Composer.tsx and Transcript.tsx before D02/D26/D30/D31 | green | D16 (part) |
| 4 | 1065 | Settings look; rebase on 1066 | green | D45 |
| 5 | 1063 | clears SessionHeader/TopBar before D08/D14 | green | none (D08/D14 untouched) |
| 6 | 1062 | only PR fixing a desktop Critical (D05); makes 1008 and 1044 redundant | red (renderer-test 3, appearance, gate) | D05 |
| 7 | 982 | removes red Hold to allow; clears ApprovalCard/HoldAllow/WorkingRow before D06/D10/D40/D41 | cancelled, rerun | D39, D47 (part), D48 (part) |
| 8 | 1060 | lab chat stories; fixture edits for D01/D04/D06/D33 land on top | green | none |
| 9 | 1059 | lab page stories (same lab/screen.tsx) | green | none |
| 10 | 1026 | a11y kit pass over TranscriptRow/ChatStatus/LiveStatusLine before D24/D25/D12 | green | D17 (part) |

Close: 1008, 1044 (subsets of 1062). Stale: 866 (CONFLICTING). Big collision magnets to land early or rebase last: 1045 (60 files), 1042 (59 files).
