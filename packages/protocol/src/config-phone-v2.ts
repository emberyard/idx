/**
 * IDX-746 P4/P5: the words and numbers of the phone app's v2 shell (tab bar, Inbox with Running and Done, swipe actions, Activity,
 * Projects, Search). Behind Settings ▸ Labs ▸ `phone.v2` (the Mac's switch, read by the phone through `labs.get`); Off or an older Mac
 * keeps the single-screen Inbox exactly as it was. One file (not config.ts) so parallel work does not collide. Browser-safe.
 */
import type { PermissionRisk } from './schemas/entities.js';

export const PHONE_V2 = {
  /** The Labs row that turns the new shell on (registered in `LABS.features`). */
  labId: 'phone.v2',
  /** Bottom tabs, in order. `testID` is `tab-<id>` (Maestro flows rely on it). */
  tabs: [
    { id: 'inbox', label: 'Inbox' },
    { id: 'projects', label: 'Projects' },
    { id: 'search', label: 'Search' },
    { id: 'activity', label: 'Activity' },
  ] as const,
  /**
   * How the Mac's risk judge (`Permission.risk.level`) maps to the phone's chip. Low and medium approve with one swipe; high always
   * opens the chat (the lab's "press and hold" is a later step: the card in the chat is the only place that approves a high one).
   * A request with no verdict, a question, a plan, a form or a Bypass-held request is never swipe-approved.
   */
  risk: {
    safe: 'low',
    caution: 'medium',
    serious: 'high',
  } as const satisfies Record<PermissionRisk['level'], 'low' | 'medium' | 'high'>,
  /** Rows listed per Inbox section before "See all". */
  doneMax: 8,
  /** The Done section covers this long (the Mac's own "today" is a calendar day; a phone shows the last 24 hours). */
  doneWindowMs: 24 * 60 * 60_000,
  /** Activity: events listed, newest first. */
  activityMax: 60,
  copy: {
    running: 'Running',
    done: 'Done',
    doneEmpty: 'Nothing finished in the last day.',
    seeAll: 'See all',
    risk: { low: 'Low risk', medium: 'Medium risk', high: 'High risk', question: 'Question', plan: 'Plan', unknown: 'Checking…' },
    approve: 'Allow',
    later: 'Later',
    openChat: 'Open chat',
    approveFailed: 'Could not allow that. Open the chat to look at it.',
    highOpens: 'High risk: open the chat to decide.',
    activityTitle: 'Activity',
    activityEmpty: 'Nothing has happened yet.',
    activityToday: 'Today',
    activityEarlier: 'Earlier',
    event: { needs: 'Asked for you', done: 'Finished', failed: 'Stopped with an error', working: 'Working' },
    results: 'Results',
    soon: 'This tab is coming in the next update.',
  },
} as const;

export type PhoneRiskWord = 'low' | 'medium' | 'high';
