/**
 * IDX-50: renders the DMG window background (build/background.png + build/background@2x.png) from the design tokens.
 *
 *   pnpm --filter @idx/desktop dmg:background
 *
 * The page is built here from `@idx/tokens` (dark theme: warm charcoal, grain, hairlines; ink only, no chromatic accent: IDX-54) and the
 * IDX glyph (build/icon-master.png), then painted by Electron offscreen at 1x and 2x (scripts/render-dmg-background.mjs).
 * dmg-builder merges the pair into one HiDPI tiff and sizes the Finder window from the 1x image. Finder draws the
 * icons and their labels on top, at DMG_LAYOUT's centres; this art only frames them.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { colors, effect, font, radius, shadow, size, text } from '../../../packages/tokens/src/tokens.ts';
import { DMG_LAYOUT, PRODUCT_NAME } from '../../../packages/protocol/src/config.ts';

const t = colors.dark;
/** The product drives several agent CLIs, so the line names none of them. */
export const TAGLINE = 'Chat-first cockpit for your coding agents';
/** One line: the box is centred on the arrow and never wraps. */
export const HINT = 'DRAG TO INSTALL';
/** Icon "slot" around each Finder icon + its label, in window points. */
const SLOT = { width: 156, height: 168, labelRoom: 22 } as const;

/** Self-contained HTML for one scale (1 = window points, 2 = retina). Exported for tests. */
export function backgroundHtml(glyphDataUri: string, scale: 1 | 2): string {
  const { window: win, app, applications, iconSize } = DMG_LAYOUT;
  const slotTop = (y: number) => y - iconSize / 2 - (SLOT.height - iconSize - SLOT.labelRoom) / 2;
  const slot = (x: number, y: number) =>
    `<div class="slot" style="left:${x - SLOT.width / 2}px;top:${slotTop(y)}px"></div>`;
  // Arrow: from just right of the app slot to just left of the Applications slot, at icon-centre height.
  const ax0 = app.x + SLOT.width / 2 + 18;
  const ax1 = applications.x - SLOT.width / 2 - 18;
  const ay = app.y;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  html { zoom: ${scale}; }
  * { box-sizing: border-box; margin: 0; }
  body {
    width: ${win.width}px; height: ${win.height}px; overflow: hidden; position: relative;
    font-family: ${font.sans}; -webkit-font-smoothing: antialiased; color: ${t.foreground};
    background:
      radial-gradient(260px 200px at ${app.x}px ${app.y}px, color-mix(in oklch, ${t.primary} 7%, transparent), transparent 70%),
      radial-gradient(420px 260px at ${win.width / 2}px -40px, ${t.card}, transparent 75%),
      linear-gradient(180deg, ${t.background}, ${t.sidebar} 72%, ${t.well});
  }
  body::after {
    content: ''; position: absolute; inset: 0; pointer-events: none;
    background-image: ${effect.grain}; background-size: ${effect['grain-size']}; opacity: ${effect['grain-opacity']};
  }
  .lockup { position: absolute; left: 28px; top: 24px; display: flex; align-items: center; gap: 10px; }
  .lockup img { width: 26px; height: 26px; }
  .name { font-size: ${text.sm[0]}; line-height: ${text.sm[1]}; font-weight: 600; letter-spacing: 0.02em; color: ${t['foreground-strong']}; }
  .tag { font-size: ${text.xs[0]}; line-height: ${text.xs[1]}; color: ${t['muted-foreground']}; }
  .dot { width: 3px; height: 3px; border-radius: 50%; background: ${t['subtle-foreground']}; }
  .slot {
    position: absolute; width: ${SLOT.width}px; height: ${SLOT.height}px; border-radius: ${radius.xl};
    background: linear-gradient(180deg, color-mix(in oklch, ${t.card} 70%, transparent), color-mix(in oklch, ${t.sidebar} 40%, transparent));
    border: ${size.hairline} solid ${t.border};
    box-shadow: inset 0 1px 0 ${t['well-raised']}, ${shadow.dark.dialog};
  }
  svg.arrow { position: absolute; left: 0; top: 0; overflow: visible; }
  .hint { position: absolute; left: ${(ax0 + ax1) / 2 - 90}px; width: 180px; top: ${ay + 16}px; text-align: center; white-space: nowrap;
    font-size: ${text['2xs'][0]}; line-height: ${text['2xs'][1]}; color: ${t['subtle-foreground']}; letter-spacing: 0.04em; }
  .foot { position: absolute; left: 28px; right: 28px; bottom: 22px; padding-top: 14px; border-top: ${size.hairline} solid ${t.border};
    display: flex; justify-content: space-between; font-size: ${text['2xs'][0]}; line-height: ${text['2xs'][1]}; color: ${t['subtle-foreground']}; }
  .foot b { font-weight: 500; color: ${t['muted-foreground']}; }
</style></head><body>
  <div class="lockup"><img src="${glyphDataUri}" alt=""><span class="name">${PRODUCT_NAME}</span><span class="dot"></span><span class="tag">${TAGLINE}</span></div>
  ${slot(app.x, app.y)}
  ${slot(applications.x, applications.y)}
  <svg class="arrow" width="${win.width}" height="${win.height}" viewBox="0 0 ${win.width} ${win.height}">
    <defs><linearGradient id="a" x1="${ax0}" y1="0" x2="${ax1}" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="${t['muted-foreground']}" stop-opacity="0"/><stop offset="1" stop-color="${t['muted-foreground']}" stop-opacity="0.85"/>
    </linearGradient></defs>
    <path d="M${ax0} ${ay} H${ax1 - 2}" stroke="url(#a)" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="2 5"/>
    <path d="M${ax1 - 7} ${ay - 6} L${ax1} ${ay} L${ax1 - 7} ${ay + 6}" fill="none" stroke="${t['muted-foreground']}" stroke-opacity="0.85" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>
  <div class="hint">${HINT}</div>
  <div class="foot"><span>Drag <b>${PRODUCT_NAME}</b> onto <b>Applications</b>, then open it from Launchpad or Spotlight.</span><span>emberyard</span></div>
</body></html>`;
}

function main(): void {
  const desktop = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const glyph = `data:image/png;base64,${readFileSync(join(desktop, 'build/icon-master.png')).toString('base64')}`;
  const dir = mkdtempSync(join(tmpdir(), 'idx-dmg-bg-'));
  try {
    const jobs = ([1, 2] as const).map((scale) => {
      const html = join(dir, `bg-${scale}x.html`);
      writeFileSync(html, backgroundHtml(glyph, scale));
      const out = join(desktop, scale === 1 ? DMG_LAYOUT.background : DMG_LAYOUT.backgroundRetina);
      return { html, out, width: DMG_LAYOUT.window.width * scale, height: DMG_LAYOUT.window.height * scale };
    });
    const electron = createRequire(import.meta.url)('electron') as unknown as string;
    execFileSync(electron, [join(desktop, 'scripts/render-dmg-background.mjs'), JSON.stringify(jobs)], {
      stdio: 'inherit', timeout: 60_000, env: { ...process.env, ELECTRON_RUN_AS_NODE: '' },
    });
    for (const j of jobs) console.log(`wrote ${j.out} (${j.width}×${j.height})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
