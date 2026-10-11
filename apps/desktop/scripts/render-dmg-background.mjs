// IDX-50: paints the DMG background pages built by scripts/dmg-background.ts. Run by that script with the Electron binary.
// argv: JSON [{ html, out, width, height }]. Offscreen rendering keeps the device scale at 1, so `width`/`height` are pixels.
import { app, BrowserWindow } from 'electron';
import { writeFileSync } from 'node:fs';

const jobs = JSON.parse(process.argv.at(-1));
app.dock?.hide();
// Destroying the 1x window must not quit the app before the 2x page is painted.
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  try {
    for (const job of jobs) {
      const win = new BrowserWindow({
        show: false, width: job.width, height: job.height, useContentSize: true, frame: false,
        webPreferences: { offscreen: true, javascript: false },
      });
      await win.loadFile(job.html);
      await new Promise((r) => setTimeout(r, 400));
      const image = await win.webContents.capturePage({ x: 0, y: 0, width: job.width, height: job.height });
      const { width, height } = image.getSize();
      if (width !== job.width || height !== job.height) throw new Error(`${job.out}: got ${width}×${height}, want ${job.width}×${job.height}`);
      writeFileSync(job.out, image.toPNG());
      win.destroy();
    }
    app.exit(0);
  } catch (e) {
    console.error(e);
    app.exit(1);
  }
});
