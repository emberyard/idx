// Preloaded into a scratch IDX Dev's main process (NODE_OPTIONS=--require) by scripts/live/lib.mjs.
// Belt and braces on top of IDX_HIDE_WINDOWS: no Dock icon, no notification and no visible pixel ever reaches the
// user's displays while a live check runs. Never used by the real app.
if (process.type === 'browser') setImmediate(() => {
  const { app, Notification, dialog, BrowserWindow, shell } = require('electron');
  // IDX-416: a scratch run shows no notification; each one is recorded (globalThis.__idxNotifications) so a check can assert what was sent.
  const notes = (globalThis.__idxNotifications = []);
  Notification.prototype.show = function show() { notes.push({ title: this.title, body: this.body, silent: this.silent === true, at: Date.now() }); };
  const dockCalls = (globalThis.__idxDock = { badge: [], bounce: [] });
  app.whenReady().then(() => {
    if (!app.dock) return;
    const sb = app.dock.setBadge.bind(app.dock);
    app.dock.setBadge = (t) => { dockCalls.badge.push(t); try { sb(t); } catch { /* hidden */ } };
    app.dock.bounce = (type) => { dockCalls.bounce.push(type ?? 'informational'); return 0; };
  });
  // ticket 222: a hidden window does not hide a NATIVE dialog (the quit-while-working confirm once appeared on the user's
  // screen). In a scratch run no dialog is ever shown: each call is recorded (globalThis.__idxNativeDialogs, read and
  // asserted by lib.mjs) and answered with the safe choice (the cancel button, else the default, else nothing picked).
  const seen = (globalThis.__idxNativeDialogs = []);
  const note = (kind, args) => {
    const o = args.find((a) => a && typeof a === 'object' && !(a instanceof BrowserWindow)) ?? {};
    seen.push({ kind, type: o.type ?? null, message: o.message ?? o.title ?? null, detail: o.detail ?? null, buttons: o.buttons ?? null });
    return o;
  };
  const answer = (o) => ({ response: Number.isInteger(o.cancelId) ? o.cancelId : Number.isInteger(o.defaultId) ? o.defaultId : 0, checkboxChecked: false });
  dialog.showMessageBox = async (...a) => answer(note('showMessageBox', a));
  dialog.showMessageBoxSync = (...a) => answer(note('showMessageBoxSync', a)).response;
  dialog.showOpenDialog = async (...a) => { note('showOpenDialog', a); return { canceled: true, filePaths: [] }; };
  dialog.showOpenDialogSync = (...a) => { note('showOpenDialogSync', a); return undefined; };
  dialog.showSaveDialog = async (...a) => { note('showSaveDialog', a); return { canceled: true, filePath: '' }; };
  dialog.showSaveDialogSync = (...a) => { note('showSaveDialogSync', a); return undefined; };
  dialog.showErrorBox = (title, content) => { seen.push({ kind: 'showErrorBox', type: 'error', message: title, detail: content, buttons: null }); };
  // IDX-234: no link ever opens the user's real browser from a scratch run; each is recorded (globalThis.__idxOpenedExternal).
  const opened = (globalThis.__idxOpenedExternal = []);
  shell.openExternal = async (url) => { opened.push(String(url)); };
  // IDX-358: no file opens in a real app from a scratch run (Ctrl+G opens the draft file in the default app); each path is recorded (globalThis.__idxOpenedPaths).
  const openedPaths = (globalThis.__idxOpenedPaths = []);
  shell.openPath = async (p) => { openedPaths.push(String(p)); return ''; };
  app.on('browser-window-created', (_e, win) => {
    try {
      if (process.platform === 'darwin') {
        win.setOpacity(0);
        win.setIgnoreMouseEvents(true);
      } else {
        // show:false leaves a 0×0 window with no X11 surface: the sidebar never lays out, and
        // Page.captureScreenshot waits out its timeout. Xvfb is not the user's display. Opacity
        // stays 1 so Chromium will paint; lib.mjs does not treat that as a screen leak on Linux.
        win.setBounds({ x: 0, y: 0, width: 1440, height: 900 });
        win.showInactive();
      }
    } catch { /* window already gone */ }
  });
  if (process.platform !== 'darwin') {
    app.whenReady().then(() => {
      const { systemPreferences } = require('electron');
      if (typeof systemPreferences.getMediaAccessStatus !== 'function') {
        systemPreferences.getMediaAccessStatus = () => 'not-determined';
      }
    });
  }
  app.whenReady().then(() => { try { app.dock?.hide(); } catch { /* not macOS */ } });
});
