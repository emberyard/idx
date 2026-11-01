import { appIdentity, devBadgeLabel, devMarkedTitle } from '#config';
import { preload } from '../host/preload';
import { productName } from './productName';

/** Ticket 773: true only when main reported the dev-flavor product name. */
export function devFlavor(): boolean {
  return productName() === appIdentity('dev').productName;
}

/** Window title with the DEV prefix on a dev-flavor build. */
export function markedWindowTitle(title: string): string {
  return devMarkedTitle(title, devFlavor());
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
