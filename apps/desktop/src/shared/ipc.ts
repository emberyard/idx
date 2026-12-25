export const IPC = {
  // renderer → main (sendSync, preload bootstrap only)
  bootstrap: 'idx:bootstrap',
  // renderer → main (invoke)
  windowGetState: 'idx:window:get-state',
  windowUpdate: 'idx:window:update',
  windowMoveProject: 'idx:window:move-project',
  /** Ticket 519: open or focus this project's window on the other screen. */
  windowMoveToDisplay: 'idx:window:move-to-display',
  /** Ticket 719: move a detached window's project back into the main window. */
  windowReattach: 'idx:window:reattach',
  windowOpenNew: 'idx:window:open-new',
  windowFocusProject: 'idx:window:focus-project',
  windowOpenPlace: 'idx:window:open-place',
  windowReopenClosed: 'idx:window:reopen-closed',
  /** IDX-165: lock a window to its one project (opt-in) or unlock it. */
  windowSetLocked: 'idx:window:set-locked',
  /** IDX-165: project windows with their lock, for the "Move to Window" lists. */
  windowList: 'idx:window:list',
  /** IDX-53: the asking window closes as if the user clicked its close button (main's close path: dock back, ⌘⇧T record). */
  windowCloseSelf: 'idx:window:close-self',
  windowProjectMenu: 'idx:window:project-menu',
  /** IDX-211: the asking window's page zoom (Display size). Main clamps it and answers with the factor it applied. */
  displaySetZoom: 'idx:display:set-zoom',
  /** IDX-1181: the IDX theme choice (System, Light, Dark), so main paints the window in that colour before the page loads. */
  displaySetTheme: 'idx:display:set-theme',
  /** Ticket 519: the display this window sits on (id and size), so each screen keeps its tile arrangement. */
  displayCurrent: 'idx:display:current',
  displayChanged: 'idx:display:changed',
  /** IDX-1259: whether the native window buttons (traffic lights) are on screen: a Mac window that is not in native full screen. Asked once, then pushed on every change. */
  windowButtons: 'idx:window:buttons',
  windowButtonsChanged: 'idx:window:buttons-changed',
  browserOpen: 'idx:browser:open',
  browserOpenViewer: 'idx:browser:open-viewer',
  browserClose: 'idx:browser:close',
  browserActivate: 'idx:browser:activate',
  browserMove: 'idx:browser:move',
  browserList: 'idx:browser:list',
  browserNavigate: 'idx:browser:navigate',
  browserBack: 'idx:browser:back',
  browserForward: 'idx:browser:forward',
  browserReload: 'idx:browser:reload',
  browserSetPanel: 'idx:browser:set-panel',
  browserCapture: 'idx:browser:capture',
  browserSetTabPanel: 'idx:browser:set-tab-panel',
  browserCommand: 'idx:browser:command',
  browserConsole: 'idx:browser:console',
  browserSelection: 'idx:browser:selection',
  /** IDX-516: Annotate (start / take / resume / stop) and the cropped screenshot of a pick. */
  browserAnnotate: 'idx:browser:annotate',
  browserAnnotateShot: 'idx:browser:annotate-shot',
  browserCaptureFull: 'idx:browser:capture-full',
  browserSnapshot: 'idx:browser:snapshot',
  browserDevServers: 'idx:browser:dev-servers',
  browserStopDevServer: 'idx:browser:stop-dev-server',
  browserSetPrefs: 'idx:browser:set-prefs',
  /** IDX-638: the start page's "Clear recent" (one project's Recent list). */
  browserClearRecent: 'idx:browser:clear-recent',
  browserReports: 'idx:browser:reports',
  browserRemoveReport: 'idx:browser:remove-report',
  /** IDX-314: a local notification at a given time (a usage limit's reset), off unless the user asks; cancelled by key. */
  reminderSet: 'idx:reminder:set',
  /** IDX-636: a window's Needs you list (chat ids, from the renderer's `needsYouList`) for the Dock badge. */
  attentionReport: 'idx:attention:report',
  reminderCancel: 'idx:reminder:cancel',
  openExternal: 'idx:shell:open-external',
  pickFolder: 'idx:shell:pick-folder',
  /** ticket 304: "Save as file…" of a terminal's text: a native save dialog (Desktop first), then the file. */
  saveTextFile: 'idx:shell:save-text-file',
  pasteLastScreenshot: 'idx:shell:paste-last-screenshot',
  saveClipboardImage: 'idx:shell:save-clipboard-image',
  prepareAttachments: 'idx:shell:prepare-attachments',
  revealInFinder: 'idx:shell:reveal-in-finder',
  /** IDX-1764: put one stored attachment on the system clipboard (a picture as an image, a file as a file reference). */
  copyFileToClipboard: 'idx:shell:copy-file-to-clipboard',
  openInEditor: 'idx:shell:open-in-editor',
  /** IDX-634: is each path a readable file or folder (a chat path becomes a link only then)? Stat only, never reads or runs. */
  pathInfo: 'idx:shell:path-info',
  /** IDX-917: the text of a markdown note outside every project, so it opens as a page (read only, markdown files only). */
  readMarkdown: 'idx:shell:read-markdown',
  viewFile: 'idx:shell:view-file',
  fileThumbnail: 'idx:shell:file-thumbnail',
  listEditors: 'idx:shell:list-editors',
  openRuntimeLicences: 'idx:shell:open-runtime-licences',
  secretsReset: 'idx:secrets:reset',
  permList: 'idx:permissions:list',
  permGrant: 'idx:permissions:grant',
  permOpenPane: 'idx:permissions:open-pane',
  dataPlan: 'idx:data:plan',
  dataRemoveAll: 'idx:data:remove-all',
  /** IDX-549: a Recovery screen exit (restore, start fresh, open anyway, retry, open folder, quit). */
  recoveryRun: 'idx:recovery:run',
  /** ticket 2023: restart a background service that does not answer (never one that does). */
  hostRestartSilent: 'idx:host:restart-silent',
  /** IDX-549: Settings > Data > Restore…: the backup is applied by the next start, which main triggers by restarting the app. */
  dbRestore: 'idx:db:restore',
  updateCheck: 'idx:update:check',
  updateInstall: 'idx:update:install',
  updateArm: 'idx:update:arm',
  updateSkip: 'idx:update:skip',
  updateGetStatus: 'idx:update:get-status',
  /** IDX-708: Install previous version. */
  /** IDX-1113: the Nightly channel (build, previous, staged update, last copy from the stable app) and its actions. */
  nightlyInfo: 'idx:nightly:info',
  nightlyRun: 'idx:nightly:run',
  rollbackInfo: 'idx:rollback:info',
  rollbackInstall: 'idx:rollback:install',
  rollbackOpenDmg: 'idx:rollback:open-dmg',
  rollbackRestoreAndQuit: 'idx:rollback:restore-and-quit',
  viewPopOut: 'idx:view:pop-out',
  viewDock: 'idx:view:dock',
  viewDockWindow: 'idx:view:dock-window',
  viewFocus: 'idx:view:focus',
  // IDX-67 observability (renderer → main, invoke)
  obsDiagnostics: 'idx:obs:diagnostics',
  obsClearErrors: 'idx:obs:clear-errors',
  obsStartup: 'idx:obs:startup',
  obsBundlePreview: 'idx:obs:bundle-preview',
  obsBundleSave: 'idx:obs:bundle-save',
  obsRevealLogs: 'idx:obs:reveal-logs',
  obsReadLog: 'idx:obs:read-log',
  // renderer → main (send)
  obsReport: 'idx:obs:report',
  dragStart: 'idx:drag:start',
  dragDrop: 'idx:drag:drop',
  dragEnd: 'idx:drag:end',
  // main → renderer
  windowState: 'idx:window:state',
  dragActive: 'idx:drag:active',
  hostChanged: 'idx:host:changed',
  menuCommand: 'idx:menu:command',
  focusSession: 'idx:focus-session',
  /** IDX-699: main tells the windows whether it is keeping the Mac awake, and why (a quiet note in the top bar). */
  keepAwake: 'idx:keep-awake',
  /** IDX-165: this window is locked; ask its user "Unlock this window to add it?" (a move or Bring Here targeted it). */
  unlockPrompt: 'idx:window:unlock-prompt',
  /** IDX-104: start a new chat in this window's project (asked for from another window). */
  newChatIn: 'idx:new-chat-in',
  browserTabs: 'idx:browser:tabs',
  /** The agent opened or drove a page: show this project's browser. */
  browserShow: 'idx:browser:show',
  browserDevServersChanged: 'idx:browser:dev-servers-changed',
  browserReportsChanged: 'idx:browser:reports-changed',
  browserUi: 'idx:browser:ui',
  updateStatus: 'idx:update:status',
  rollbackProgress: 'idx:rollback:progress',
  viewDocked: 'idx:view:docked',
  obsNotice: 'idx:obs:notice',
  /** IDX-549: the Recovery screen's report (or null: it is over). */
  recoveryChanged: 'idx:recovery:changed',
  /** ticket 1908 Quick entry: main -> its page (shown, put away) and its page -> main. */
  quickShow: 'idx:quick:show',
  quickHidden: 'idx:quick:hidden',
  quickHide: 'idx:quick:hide',
  quickOpen: 'idx:quick:open',
  quickPassClicks: 'idx:quick:pass-clicks',
  quickNotStarted: 'idx:quick:not-started',
  /** Any window: open it, and how its key stands. */
  quickSummon: 'idx:quick:summon',
  quickKeyState: 'idx:quick:key-state',
  quickKeyChanged: 'idx:quick:key-changed',
  hostsList: 'idx:hosts:list',
  hostsCurrent: 'idx:hosts:current',
  hostsAddAddress: 'idx:hosts:add-address',
  hostsAddSsh: 'idx:hosts:add-ssh',
  hostsRemove: 'idx:hosts:remove',
  hostsUse: 'idx:hosts:use',
  hostsPreview: 'idx:hosts:preview',
} as const;
