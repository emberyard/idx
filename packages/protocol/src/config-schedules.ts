/**
 * Scheduled work: the host starts a chat on a cadence while it is open, and can catch up one missed run.
 * One new file so parallel work does not collide. Browser-safe: no node built-ins.
 */
import { TRY_N_WAYS } from './config-try-n-ways.js';
import { nextCronFire } from './scheduled.js';

const MIN = 60_000;
const HOUR = 60 * MIN;

export const SCHEDULES = {
  tickMs: 15_000,
  /** A fire this close to its time still counts as on time. */
  graceMs: 2 * MIN,
  /** A chat is still idle for a moment after the first message. Do not call the run finished before this. */
  settleMs: 8_000,
  /** A run cut off by a restart is given this long to be carried on before it is recorded as cut off. */
  cutOffWaitMs: 2 * MIN,
  /** Notices raised at launch wait this long, so a window is connected to show them. */
  noticeHoldMs: 20_000,
  /** The Mac is kept awake (as Keep awake allows) when a run is due within this long. */
  awakeAheadMs: 10 * MIN,
  /** How often the page asks again while it is open. */
  pollMs: 4_000,
  promptMax: 8_000,
  titleChars: 60,
  runsKept: 200,
  /** Runs listed above a schedule's settings. */
  runsShown: 5,
  stopAfter: { min: 1, max: 240 },
  everyHours: { min: 1, max: 168 },
  tryCount: { min: TRY_N_WAYS.runs.min, max: TRY_N_WAYS.runs.max },
  workerCount: { min: 1, max: 4 },
  /** The one-click times for a one-time run (local hour). */
  tonightHour: 21,
  morningHour: 9,
  minuteSteps: [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55] as const,
  /** Same windows the quota gate already uses. A window with no figure never pauses a schedule. */
  windows: { fiveHour: 'five_hour', sevenDay: 'seven_day' },
  copy: {
    title: 'Scheduled',
    subtitle: 'Runs while this app is open and the Mac is awake',
    palette: 'Scheduled',
    new: 'New schedule',
    empty: 'No schedules yet',
    loadFailed: "Schedules didn't load",
    tryAgain: 'Try again',
    emptyHint: 'A schedule runs while this app is open and the Mac is awake. A missed one is caught up once, if you leave that on.',
    pick: 'Pick a schedule, or make a new one.',
    loading: 'Loading schedules…',
    unavailable: 'Scheduled work is not available.',
    save: 'Save',
    runNow: 'Run now',
    pause: 'Pause',
    resume: 'Resume',
    delete: 'Delete',
    cancel: 'Cancel',
    deleteTitle: 'Delete this schedule?',
    deleteBody: 'Past runs stay in their chats. This schedule will not run again.',
    prompt: 'Prompt',
    promptPlaceholder: 'What should run?',
    project: 'Project',
    agent: 'Agent',
    account: 'Account',
    mode: 'Mode',
    when: 'When',
    where: 'Where results go',
    newChat: 'New chat each run',
    sameChat: 'Same chat',
    limits: 'Limits',
    skip: 'Skip if the previous run is still running',
    stopAfter: 'Stop after',
    minutes: 'minutes',
    stopHelp: 'Leave empty to let a run finish.',
    pauseNear: 'Pause when the account is near its limit',
    catchUp: 'Catch up one missed run',
    shape: 'How to run',
    one: 'One chat',
    try: 'Try several ways',
    lead: 'Use helpers',
    tryCount: 'Ways',
    workers: 'Helpers',
    runs: 'Runs',
    noRuns: 'No runs yet.',
    hour: 'Hour',
    minute: 'Minute',
    every: 'Hours',
    cadenceDaily: 'Every day at',
    cadenceWeekdays: 'Weekdays at',
    cadenceHours: 'Every N hours',
    cadenceOnce: 'Once at',
    cadenceCron: 'Cron',
    oncePlaceholder: 'YYYY-MM-DD HH:MM',
    cronHelp: 'Five fields, for example 0 9 * * 1-5.',
    noProjects: 'Add a project first.',
    noAccount: 'This agent has no account.',
    warningTitle: 'Run without asking',
    warningBody: 'This schedule will run without asking. It can edit files and run commands, and so can any helpers it starts. Turn this on only if you mean that.',
    warningCheck: 'Run this schedule without asking',
    tryPlans: 'Try several ways compares answers. Each run plans only and does not change the project.',
    whereForced: 'This starts a new chat each run.',
    notScheduled: 'Not scheduled',
    next: (at: string) => `Next ${at}`,
    last: (state: string) => `Last: ${state}`,
    tonight: 'Tonight',
    tomorrow: 'Tomorrow morning',
    paused: 'Paused',
    needsYou: 'Needs you',
    openChat: 'Open chat',
    openChatN: (n: number) => `Open chat ${n}`,
    untitled: 'Scheduled run',
    passed: 'That time has already passed.',
    badCron: 'That cron line is not one this app can run. Use five fields, for example 0 9 * * 1-5.',
    badClock: 'Pick an hour and a minute.',
    badEvery: 'Pick how many hours, from 1 to 168.',
    badOnce: 'Use a time like 2026-11-21 09:00.',
    missed: 'Missed its time. Catch-up is off, so this one was skipped.',
    waitingChat: 'Waiting for its chat',
    skippedRunning: 'The previous run is still going, so this one was skipped.',
    stillRunning: 'The previous run is still going.',
    stopped: (n: number) => `Stopped after ${n} minutes.`,
    youStopped: 'You stopped it.',
    cutOff: 'Cut off by a restart before it finished.',
    skippedWaiting: 'The previous run is still waiting for you, so this one was skipped.',
    didNotRun: (why: string) => `Did not run. ${why}`,
    /** A phone alert carries the run's name and one of these, never an error's own text. */
    alerts: { failed: 'Did not run', skipped: 'Skipped', stopped: 'Stopped before it finished', paused: 'Paused near a usage limit' },
    chatFailed: 'The chat failed.',
    chatGone: 'The chat is gone.',
    sameReplaced: 'The earlier chat was gone, so this run started a new one.',
    tryOff: 'This is not available.',
    leadOff: 'Helpers are not available.',
    tryKind: (name: string) => `${name} cannot be one of several answers. Pick another agent, or run one chat.`,
    tryCountRequired: `Pick ${TRY_N_WAYS.runs.min} to ${TRY_N_WAYS.runs.max} ways.`,
    workerCountRequired: 'Pick 1 to 4 helpers.',
    notHere: 'That schedule is not here any more.',
    noProject: 'That project is not here any more.',
    accountMismatch: 'That account is not for this agent.',
    shellRefused: 'A schedule starts an agent chat.',
    withoutAskingRequired: 'Confirm Run this schedule without asking, or pick another mode.',
    runFailed: 'The run did not start.',
    promptRequired: 'Write what should run.',
    limit: (label: string, percent: number, window: string) => `${label} has ${Math.max(0, 100 - percent)}% of its ${window} limit left, so this schedule is paused. It starts again when there is room.`,
    leadNote: (n: number) => `${n} helpers are doing this task. Their results come back as cards. Do not redo their work.`,
    states: {
      running: 'Running',
      done: 'Done',
      failed: 'Failed',
      skipped: 'Skipped',
      stopped: 'Stopped',
      needs_you: 'Needs you',
    },
  },
} as const;

export type ScheduleCadence =
  | { kind: 'daily'; hour: number; minute: number }
  | { kind: 'weekdays'; hour: number; minute: number }
  | { kind: 'hours'; every: number; anchor?: number | undefined }
  | { kind: 'once'; at: number }
  | { kind: 'cron'; expr: string };

export type FireDecision =
  | { action: 'wait' }
  | { action: 'run'; nextAt: number | null }
  | { action: 'skip'; nextAt: number | null; reason: string };

const pad = (n: number): string => String(n).padStart(2, '0');

export function clock(hour: number, minute: number): string {
  return `${pad(hour)}:${pad(minute)}`;
}

function clockOk(hour: number, minute: number): boolean {
  return Number.isInteger(hour) && Number.isInteger(minute) && hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59;
}

/** The next local time at this hour and minute, strictly after `after`. Weekdays skip Saturday and Sunday. */
function nextClock(hour: number, minute: number, after: number, weekdays: boolean): number | null {
  if (!clockOk(hour, minute)) return null;
  const candidate = new Date(after);
  candidate.setSeconds(0, 0);
  candidate.setMilliseconds(0);
  candidate.setHours(hour, minute, 0, 0);
  if (candidate.getTime() <= after) {
    candidate.setDate(candidate.getDate() + 1);
    candidate.setHours(hour, minute, 0, 0);
  }
  for (let i = 0; i < 14; i++) {
    const day = candidate.getDay();
    if ((!weekdays || (day >= 1 && day <= 5)) && candidate.getTime() > after) return candidate.getTime();
    candidate.setDate(candidate.getDate() + 1);
    candidate.setHours(hour, minute, 0, 0);
  }
  return null;
}

/** Next fire strictly after `after`. Null when a one-time run is already due or the line cannot fire. */
export function nextFire(cadence: ScheduleCadence, after: number): number | null {
  if (cadence.kind === 'daily') return nextClock(cadence.hour, cadence.minute, after, false);
  if (cadence.kind === 'weekdays') return nextClock(cadence.hour, cadence.minute, after, true);
  if (cadence.kind === 'hours') {
    const every = cadence.every * HOUR;
    if (!Number.isInteger(cadence.every) || cadence.every < SCHEDULES.everyHours.min || cadence.every > SCHEDULES.everyHours.max) return null;
    const anchor = cadence.anchor ?? after;
    if (anchor > after) return anchor;
    const steps = Math.floor((after - anchor) / every) + 1;
    return anchor + steps * every;
  }
  if (cadence.kind === 'once') return cadence.at > after ? cadence.at : null;
  if (cadence.kind === 'cron') return nextCronFire(cadence.expr, after);
  return null;
}

/** Why a cadence cannot be saved, or null when it can. `now` rejects a one-time run that is already past. */
export function cadenceError(cadence: ScheduleCadence, now: number): string | null {
  if (cadence.kind === 'daily' || cadence.kind === 'weekdays') return clockOk(cadence.hour, cadence.minute) ? null : SCHEDULES.copy.badClock;
  if (cadence.kind === 'hours') {
    return Number.isInteger(cadence.every) && cadence.every >= SCHEDULES.everyHours.min && cadence.every <= SCHEDULES.everyHours.max ? null : SCHEDULES.copy.badEvery;
  }
  if (cadence.kind === 'once') {
    if (!Number.isFinite(cadence.at)) return SCHEDULES.copy.badOnce;
    return cadence.at > now ? null : SCHEDULES.copy.passed;
  }
  if (cadence.kind === 'cron') return nextCronFire(cadence.expr, now) ? null : SCHEDULES.copy.badCron;
  return SCHEDULES.copy.badClock;
}

export function describeCadence(cadence: ScheduleCadence): string {
  if (cadence.kind === 'daily') return `${SCHEDULES.copy.cadenceDaily} ${clock(cadence.hour, cadence.minute)}`;
  if (cadence.kind === 'weekdays') return `${SCHEDULES.copy.cadenceWeekdays} ${clock(cadence.hour, cadence.minute)}`;
  if (cadence.kind === 'hours') return cadence.every === 1 ? 'Every hour' : `Every ${cadence.every} hours`;
  if (cadence.kind === 'once') return `${SCHEDULES.copy.cadenceOnce} ${formatOnce(cadence.at)}`;
  return cadence.expr;
}

/**
 * On time (including the grace) runs and aims at the next slot.
 * Late with catch-up runs once, then jumps to the next future slot (not every missed one).
 * Late without catch-up records one skip and jumps the same way.
 */
export function fireDecision(input: { nextAt: number | null; now: number; catchUp: boolean; cadence: ScheduleCadence }): FireDecision {
  const { nextAt, now, catchUp, cadence } = input;
  if (nextAt === null || now < nextAt) return { action: 'wait' };
  const next = nextFire(cadence, now);
  if (now - nextAt <= SCHEDULES.graceMs) return { action: 'run', nextAt: next };
  if (catchUp) return { action: 'run', nextAt: next };
  return { action: 'skip', nextAt: next, reason: SCHEDULES.copy.missed };
}

export function windowWord(id: string): string {
  if (id === SCHEDULES.windows.fiveHour) return '5-hour';
  if (id === SCHEDULES.windows.sevenDay) return '7-day';
  return 'usage';
}

/** IDX-1958: the unpaused schedules due soon (the same window the Mac is kept awake for), or waiting for room. */
export function dueSchedules<T extends { paused: boolean; nextAt: number | null; waitingRoom?: boolean | undefined }>(items: readonly T[], now: number): T[] {
  return items.filter((i) => !i.paused && (i.waitingRoom === true || (i.nextAt !== null && i.nextAt >= now - SCHEDULES.graceMs && i.nextAt <= now + SCHEDULES.awakeAheadMs)));
}

export function scheduleTitle(prompt: string): string {
  const line = (prompt.trim().split('\n')[0] ?? '').trim();
  if (line.length === 0) return SCHEDULES.copy.untitled;
  if (line.length <= SCHEDULES.titleChars) return line;
  return `${line.slice(0, SCHEDULES.titleChars - 1)}…`;
}

/** The one-time presets: tonight (only while it is still ahead) and tomorrow morning. */
export function oncePresets(now: number): { label: string; at: number }[] {
  const at = (days: number, hour: number): number => {
    const d = new Date(now);
    d.setDate(d.getDate() + days);
    d.setHours(hour, 0, 0, 0);
    return d.getTime();
  };
  const tonight = at(0, SCHEDULES.tonightHour);
  return [
    ...(tonight > now ? [{ label: SCHEDULES.copy.tonight, at: tonight }] : []),
    { label: SCHEDULES.copy.tomorrow, at: at(1, SCHEDULES.morningHour) },
  ];
}

/** Local `YYYY-MM-DD HH:MM`, or null when the text is not that. */
export function parseOnce(text: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const d = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d.getTime();
}

export function formatOnce(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
