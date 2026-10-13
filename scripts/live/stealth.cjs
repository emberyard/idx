// Preloaded into a scratch IDX Dev's main process (NODE_OPTIONS=--require) by scripts/live/lib.mjs.
// Belt and braces on top of IDX_HIDE_WINDOWS: no Dock icon, no notification and no visible pixel ever reaches the
// user's displays while a live check runs. Never used by the real app.
if (process.type === 'browser') setImmediate(() => {
  const { app, Notification } = require('electron');
  Notification.prototype.show = function show() {};
  app.on('browser-window-created', (_e, win) => {
    try { win.setOpacity(0); win.setIgnoreMouseEvents(true); } catch { /* window already gone */ }
  });
  app.whenReady().then(() => { try { app.dock?.hide(); } catch { /* not macOS */ } });
});
