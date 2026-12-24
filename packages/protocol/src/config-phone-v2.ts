/**
 * IDX-746 P4/P5: the words and numbers of the phone app's v2 shell (tab bar, Inbox with Running and Done, swipe actions, Activity,
 * Projects, Search). The four phone Labs are finished (`FINISHED_LABS`): a current Mac omits them from `labs.get`, and that omission
 * means On. An older Mac that still lists a row uses that row. A Mac that cannot answer `labs.get` is Off, so the older screens stay
 * and nothing throws. One file (not config.ts) so parallel work does not collide. Browser-safe.
 */
import type { PermissionRisk } from './schemas/entities.js';

/** Phone Labs that ship On. A current Mac does not list them. An older Mac may still send `off` or `limited`. */
export const PHONE_LABS_SHIPPED = ['phone.v2', 'phone.chat-v2', 'phone.new-screens', 'phone.usage'] as const;
export type PhoneLabShipped = (typeof PHONE_LABS_SHIPPED)[number];

/**
 * What the phone should do with one of the four shipped Labs.
 * `null` features = the read failed (older Mac): Off.
 * A snapshot that omits the id = this Mac finished the switch: On.
 * A listed row uses its state. `limited` is On for a whole-phone screen, Off when the caller says so, or only the named project.
 */
export function phoneLabFromSnapshot(
  features: ReadonlyArray<{ id: string; state: string; projects?: readonly string[] }> | null | undefined,
  id: PhoneLabShipped,
  opts?: { limited?: 'on' | 'off' | 'projects'; projectId?: string | null },
): boolean {
  if (features == null) return false;
  const row = features.find((f) => f.id === id);
  if (!row) return true;
  if (row.state === 'on') return true;
  if (row.state === 'off') return false;
  const limited = opts?.limited ?? 'on';
  if (limited === 'off') return false;
  if (limited === 'projects') return !!opts?.projectId && (row.projects ?? []).includes(opts.projectId);
  return true;
}

export const PHONE_V2 = {
  /** The Labs id of the v2 shell. Finished: omitted from `labs.get` means On (`phoneLabFromSnapshot`). */
  labId: 'phone.v2' as const satisfies PhoneLabShipped,
  /** Bottom tabs, in order. `testID` is `tab-<id>` (Maestro flows rely on it). */
  tabs: [
    { id: 'chats', label: 'Chats' },
    { id: 'inbox', label: 'Inbox' },
    { id: 'settings', label: 'Settings' },
  ] as const,
  /** iOS tab bar content height, before the home-indicator inset. The icon sits above the label. */
  tabBarPt: 49,
  /** How long a `route -n get default` answer is reused, and how long the command may run. */
  routeCacheMs: 30_000,
  routeTimeoutMs: 500,
  tabIconPt: 25,
  /** A large title collapses to the inline bar once the list has moved this far. */
  titleCollapsePt: 36,
  /** Bottom sheet: a short detent, a tall detent (share of the screen), and how far a drag down must go to close. */
  sheet: { mid: 0.55, tall: 0.9, dismissDy: 72 },
  /**
   * How the Mac's risk judge (`Permission.risk.level`) maps to the phone's chip. A swipe never approves: right snoozes (Later)
   * and can be undone. Low risk Allow waits on an Undo toast. Medium opens a confirm sheet. High opens the chat.
   * A request with no verdict, a question, a plan, a form or a Bypass-held request is never answered from the row.
   */
  risk: {
    safe: 'low',
    caution: 'medium',
    serious: 'high',
  } as const satisfies Record<PermissionRisk['level'], 'low' | 'medium' | 'high'>,
  /** Allow (low risk) and a Later swipe wait this long, then send. Undo in that window sends nothing. */
  undoMs: 5_000,
  /** A short vibration when Allow is armed or a confirm is accepted. */
  hapticMs: 15,
  /** Rows listed per Inbox section before "See all". */
  doneMax: 8,
  /** The Done section covers this long (the Mac's own "today" is a calendar day; a phone shows the last 24 hours). */
  doneWindowMs: 24 * 60 * 60_000,
  /** Ticket 1942: chats under Recent on the Chats tab. */
  recentMax: 8,
  /** Activity: events listed, newest first. */
  activityMax: 60,
  /** Search: the host searches message TEXT (an FTS index of user and assistant messages; never tool output). Chat titles and project names are matched on the phone from the lists it already holds. */
  search: {
    hitLimit: 40,
    debounceMs: 250,
    /** Date filter presets, in days (null = any time). */
    dates: [{ id: 'today', days: 1 }, { id: 'week', days: 7 }, { id: 'month', days: 30 }] as const,
    states: ['needs', 'running', 'done', 'stopped'] as const,
    clis: ['claude', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh'] as const,
  },
  /** Project detail: results listed. */
  projectResultsMax: 5,
  copy: {
    running: 'Running',
    done: 'Done',
    doneEmpty: 'Nothing finished in the last day.',
    seeAll: 'See all',
    risk: { low: 'Low risk', medium: 'Medium risk', high: 'High risk', question: 'Question', plan: 'Plan', unknown: 'Checking…' },
    approve: 'Allow',
    deny: 'Deny',
    later: 'Later',
    undo: 'Undo',
    rule: 'Nothing is approved by accident.',
    /** IDX-1185 PH-21: same words as APPROVAL_FLOW.copy.allowing(5). The live count comes from phone-core `allowingRow`. */
    undoAllow: 'Allowing in 5 s',
    runNow: 'Run now',
    undoLater: 'Moved to Later. Undo to put it back.',
    /** After a swipe left on a request: nothing is sent until the time is up. */
    undoDeny: 'Denying. Undo to keep it waiting.',
    confirmTitle: 'Allow this?',
    confirmAllow: 'Allow',
    confirmCancel: 'Not now',
    openChat: 'Open chat',
    approveFailed: 'Could not allow that. Open the chat to look at it.',
    /** IDX-1529: Later and Archive failed (they used to say "Could not allow that"). */
    laterFailed: 'Could not move that chat to Later. Try again.',
    /** IDX-1828 N10: the native app's put-away sentences, in the desktop's PUT_AWAY words (Archive / Bring back). The web phone keeps Later until its own ticket. */
    undoPutAway: 'Archived. Undo to bring it back.',
    putAwayFailed: 'Could not archive that chat. Try again.',
    archiveFailed: 'Could not archive that chat. Try again.',
    /** IDX-1529: the Working row's long-press menu (was a literal "Open"). */
    open: 'Open',
    highOpens: 'High risk: open the chat to decide.',
    activityTitle: 'Activity',
    activityEmpty: 'Nothing has happened yet.',
    activityToday: 'Today',
    activityEarlier: 'Earlier',
    event: { needs: 'Asked for you', done: 'Finished', failed: 'Failed', working: 'Working' },
    /** IDX-1247: the Inbox's two header menus. Project, Agent, Projects, Usage, Settings and Recent reuse the words other screens already have. */
    inbox: { filter: 'Filter', more: 'More', all: 'All' },
    results: 'Results',
    /** Phone v2 Settings section names (the rest of its words are in PHONE_REMOTE.v2.settings and PHONE_NATIVE.settings). */
    settingsSections: { mac: 'Mac', notifications: 'Notifications' },
    soon: 'This tab is coming in the next update.',
    /** The Chats tab's two groups. */
    chats: { recent: 'Recent', projects: 'Projects' },
    projects: {
      filterPlaceholder: 'Filter projects', empty: 'No projects yet.', noMatch: 'No project matches.',
      needs: (n: number) => (n === 1 ? '1 needs you' : `${n} need you`), newChat: 'New chat', chats: 'Chats', noChats: 'No chats in this project yet.',
      branch: 'Branch', branchNone: 'Not a git folder, or the Mac has not read it yet.', unsaved: (dirty: number | null, unpushed: number | null) => [
        dirty ? `${dirty} changed file${dirty === 1 ? '' : 's'}` : null, unpushed ? `${unpushed} commit${unpushed === 1 ? '' : 's'} not pushed` : null].filter(Boolean).join(' · ') || 'Nothing unsaved',
      worktrees: 'The Mac does not report worktrees to the phone yet.', results: 'Recent results', noResults: 'Nothing finished here lately.', resultsEmpty: 'Finished chats appear here.', back: 'Projects',
    },
    search: {
      title: 'Search', placeholder: 'Search chats, projects, messages', hint: 'Type at least 2 letters.', searching: 'Searching messages.', chats: 'Chats', messages: 'Messages', projects: 'Projects', none: 'Nothing found.',
      cli: 'Agent', state: 'State', date: 'Date', project: 'Project', clear: 'Clear filters', filters: 'Filters', cancel: 'Cancel',
      stateLabel: { needs: 'Needs you', running: 'Running', done: 'Done', stopped: 'Stopped' } as Readonly<Record<'needs' | 'running' | 'done' | 'stopped', string>>,
      dateLabel: { today: 'Today', week: '7 days', month: '30 days' } as Readonly<Record<'today' | 'week' | 'month', string>>,
      /** A day count that is not one of the chips above. */
      days: (n: number) => `${n} days`,
      scope: 'Chats and projects match by name. Messages match by their text.',
      /** Ticket 1920: what a hit is, when it is not a line of a chat on the list. */
      hitKind: { memory: 'Memory note', output: 'File', archived: 'Archived chat', past: 'Older chat · open on the Mac' },
      indexOff: 'Message search is off on the Mac (Settings ▸ Data and about). Chats and projects still work.',
      indexBuilding: 'The Mac is still building its message index. Message results may be incomplete.',
      failed: 'Message search did not answer. Chats and projects still work.',
      chatsCount: (n: number) => `Chats · ${n}`, messagesCount: (n: number) => `Messages · ${n}`, projectsCount: (n: number) => `Projects · ${n}`,
      projectChats: (n: number) => `${n} chat${n === 1 ? '' : 's'}`,
    },
  },
} as const;

export type PhoneRiskWord = 'low' | 'medium' | 'high';
