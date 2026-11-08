import { appIdentity, devBadgeLabel, devMarkedTitle, nightlyMarkedTitle } from '#config';
import { preload } from '../host/preload';
import { productName } from './productName';

/** Ticket 773: true only when main reported the dev-flavor product name. */
export function devFlavor(): boolean {
  return productName() === appIdentity('dev').productName;
}

/** ticket 1113: true only when main reported the nightly product name. */
export function nightlyFlavor(): boolean {
  return productName() === appIdentity('nightly').productName;
}

/** Window title with the DEV prefix on a dev-flavor build, unless the live harness turned it off. */
export function markedWindowTitle(title: string): string {
  if (nightlyFlavor()) return nightlyMarkedTitle(title, true);
  let on = devFlavor();
  try { if (preload().devMarker === false) on = false; } catch { /* tests with no bridge keep the flavor */ }
  return devMarkedTitle(title, on);
}

/** Sidebar footer badge, or null in prod and when the commit is unknown. */
export function devFooterBadge(now = Date.now()): string | null {
  if (!devFlavor()) return null;
  try {
    const c = preload().devCommit;
    if (!c?.short) return null;
    return devBadgeLabel(c.short, now - c.at);
  } catch {
    return null;
  }
}
