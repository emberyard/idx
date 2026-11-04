import { PHONE_WEB } from '@idx/protocol/config-phone-web';

/**
 * IDX-922: the phone's own text size. Safari exposes iOS Text Size through the `-apple-system-body` font; the app's sizes are fixed
 * steps (the iPhone app's), so the whole page is scaled by the ratio instead, never below 1 and never above the iPhone app's limit.
 * Elsewhere (Android, a desktop browser) the font is unknown and the scale stays 1; the browser's own zoom still works.
 */
export function textScale(bodyPx: number): number {
  if (!Number.isFinite(bodyPx) || bodyPx <= 0) return 1;
  return Math.round(Math.min(PHONE_WEB.textScaleMax, Math.max(1, bodyPx / PHONE_WEB.textScaleBase)) * 100) / 100;
}

/** Measures `-apple-system-body` once and applies the scale to the page (CSS zoom keeps every step in proportion). */
export function applyTextScale(doc: Document = document): number {
  const probe = doc.createElement('span');
  probe.style.font = '-apple-system-body';
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  doc.body.append(probe);
  // An unknown system font leaves the probe at the inherited size (the app's own 17 px): scale 1.
  const known = probe.style.font !== '';
  const size = known ? parseFloat(getComputedStyle(probe).fontSize) : PHONE_WEB.textScaleBase;
  probe.remove();
  const scale = textScale(size);
  setZoom(doc, scale);
  return scale;
}

/** Zooms the page and tells the stylesheet (`--text-zoom`), so heights made from the screen (100dvh) are divided back to fit. */
export function setZoom(doc: Document, scale: number): void {
  const st = doc.documentElement.style as CSSStyleDeclaration & { zoom: string };
  st.zoom = scale === 1 ? '' : String(scale);
  if (scale === 1) st.removeProperty('--text-zoom'); else st.setProperty('--text-zoom', String(scale));
}
