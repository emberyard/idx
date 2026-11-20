import { LAYOUT } from '#config';

/**
 * One width for Inbox, Activity and Projects. The reading column at a normal window,
 * and a wider column on a large window, still centred in the main area.
 */
export function pageColumnMax(windowWidth: number): number {
  if (windowWidth >= LAYOUT.pageColumnUltraAt) return LAYOUT.pageColumnUltra;
  if (windowWidth >= LAYOUT.pageColumnFourKAt) return LAYOUT.projectsColumnWidth;
  if (windowWidth >= LAYOUT.pageColumnWideAt) return LAYOUT.pageColumnWide;
  return LAYOUT.activityColumnWidth;
}
