/**
 * The one changelog: what changed in each version, in plain words. THE source of truth for four places:
 *  - the in-app What's new (the card after an update, Help menu, Settings > About),
 *  - the update pill's headlines (they travel inside latest-mac.yml, written at release time),
 *  - the GitHub release notes (the Release workflow publishes `renderReleaseNotes(entry)`),
 *  - the CI check that fails a version bump without an entry (scripts/release-notes.ts --check).
 *
 * Rules for an entry: newest first; short lines a person reads in a second; no ticket numbers, file names or jargon;
 * `headlines` are the 1-2 things worth knowing before updating. The release PR writes that version's entry.
 * Feature PRs add a fragment under `changelog.d/` and never edit this file. `foldChangelog` joins fragments into a
 * NEXT entry when one is there. When it is not, `entryFromFragments` builds the next patch from the fragments alone.
 */

export interface ChangelogEntry {
  /** `major.minor.patch`, no leading v. */
  readonly version: string;
  /** `YYYY-MM-DD`, the day it was released. */
  readonly date: string;
  /** One or two short lines: what is worth knowing before updating (the update pill shows them). */
  readonly headlines: readonly string[];
  readonly new?: readonly string[];
  readonly improved?: readonly string[];
  readonly fixed?: readonly string[];
  /** IDX-737: what this release took away or merged into something else, and where it went (plain words; "nothing removed" needs no line). */
  readonly removed?: readonly string[];
  /**
   * IDX-752: work the person does not see (tests, runners, the release path). What's new lists these under Behind the scenes.
   * A line with no mark stays under You will see this.
   */
  readonly behind?: readonly string[];
  /**
   * IDX-708: the Settings ▸ Labs switches this release adds or moves, by their name (`LABS.features[].name` in config.ts;
   * a protocol test checks each name is registered). The release notes and the update headlines then say where the switch is.
   */
  readonly switches?: readonly string[];
}

/** One PR's lines. `headline` is a single line; the array names match `ChangelogEntry`. */
export interface ChangelogFragment {
  readonly headline?: string;
  readonly new?: readonly string[];
  readonly improved?: readonly string[];
  readonly fixed?: readonly string[];
  readonly removed?: readonly string[];
  /** Lines only for Behind the scenes. A line in another list may instead start with `BEHIND_MARK`. */
  readonly behind?: readonly string[];
  readonly switches?: readonly string[];
}

export interface NamedFragment {
  readonly key: string;
  readonly fragment: ChangelogFragment;
}

/** Fields a fragment file may contain. `headline` is the one line a fragment may add above the fold. */
export const FRAGMENT_FIELDS = ['headline', 'new', 'improved', 'fixed', 'removed', 'behind', 'switches'] as const;

const FRAGMENT_LISTS = ['new', 'improved', 'fixed', 'removed', 'behind', 'switches'] as const;
type FragmentList = (typeof FRAGMENT_LISTS)[number];

/**
 * IDX-752: a bullet in `new`, `improved`, `fixed` or `removed` that starts with this mark is behind the scenes.
 * The mark is stripped when the fragment is folded. Untagged lines stay visible. The `behind` array is the same thing
 * without a mark on each line.
 */
export const BEHIND_MARK = '[behind] ';

/** Split one fragment or entry line. A line that is only the mark has an empty `text` (the checks reject that). */
export function behindSplit(line: string): { behind: boolean; text: string } {
  if (line.startsWith(BEHIND_MARK)) return { behind: true, text: line.slice(BEHIND_MARK.length) };
  return { behind: false, text: line };
}

/** Ticket key, or the same key plus a short suffix when one ticket ships as several PRs (`IDX-755-a`, `IDX-755-b`, `IDX-755-c`, `IDX-755-e`). */
const TICKET_KEY = /^[A-Z][A-Z0-9]+-\d+(?:-[a-z0-9]+)?$/;
const TICKET_IN_PROSE = /\b[A-Z][A-Z0-9]+-\d+\b/;

/**
 * NEXT (the first entry) plus every fragment. Headlines: the entry's own, then fragment headlines in key order, at most
 * `maxHeadlines` (CHANGELOG_LIMITS in config.ts; this file imports nothing so plain node can load it). A headline that does not
 * fit is kept as a New line of that fragment, ahead of its other New lines.
 * Every other list is the entry's lines, then each fragment's lines in key order.
 */
export function foldNextEntry(entry: ChangelogEntry, fragments: readonly NamedFragment[], maxHeadlines = 2): ChangelogEntry {
  const sorted = [...fragments].sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
  const headlines = [...entry.headlines];
  const extra: { [K in FragmentList]?: string[] } = {};
  const push = (key: FragmentList, lines: readonly string[]): void => { (extra[key] ??= []).push(...lines); };
  const pushSplit = (key: FragmentList, lines: readonly string[]): void => {
    for (const line of lines) {
      const split = behindSplit(line);
      push(split.behind ? 'behind' : key, [split.text]);
    }
  };
  for (const { fragment } of sorted) {
    if (typeof fragment.headline === 'string') {
      if (headlines.length < maxHeadlines) headlines.push(fragment.headline);
      else push('new', [fragment.headline]);
    }
    for (const key of FRAGMENT_LISTS) {
      const lines = fragment[key];
      if (!lines || lines.length === 0) continue;
      if (key === 'behind' || key === 'switches') push(key, lines.map((line) => key === 'behind' ? behindSplit(line).text : line));
      else pushSplit(key, lines);
    }
  }
  const out: {
    version: string; date: string; headlines: string[];
    new?: string[]; improved?: string[]; fixed?: string[]; removed?: string[]; behind?: string[]; switches?: string[];
  } = { version: entry.version, date: entry.date, headlines };
  for (const key of FRAGMENT_LISTS) {
    const lines = [...(entry[key] ?? []), ...(extra[key] ?? [])];
    if (lines.length > 0) out[key] = lines;
  }
  return out;
}

/** The list the app and the release notes show. Fragments fold into the first entry only; a release deletes them. */
export function foldChangelog(list: readonly ChangelogEntry[], fragments: readonly NamedFragment[], maxHeadlines = 2): ChangelogEntry[] {
  if (list.length === 0 || fragments.length === 0) return [...list];
  return [foldNextEntry(list[0]!, fragments, maxHeadlines), ...list.slice(1)];
}

/** The next patch after `version` (`0.1.62` -> `0.1.63`). */
export function nextPatchVersion(version: string): string {
  const parts = versionParts(version);
  if (!parts) throw new Error(`not a plain version: ${version}`);
  return `${parts[0]}.${parts[1]}.${parts[2] + 1}`;
}

const PROMOTED_SECTIONS = ['new', 'improved', 'fixed'] as const;

/**
 * A not-yet-released entry built only from fragments: `version` and `date` are supplied (the check uses the next
 * patch and today), headlines are the fragments' headlines in key order up to `maxHeadlines`, and the rest become New.
 * When no fragment has a headline, the first line of `new` (else `improved`, else `fixed`) is moved into the headline
 * slots, one line per fragment in key order, up to `maxHeadlines`. Those lines leave their section.
 */
export function entryFromFragments(fragments: readonly NamedFragment[], version: string, date: string, maxHeadlines = 2): ChangelogEntry {
  const sorted = [...fragments].sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
  const blank = { version, date, headlines: [] as const };
  if (sorted.some((f) => typeof f.fragment.headline === 'string')) return foldNextEntry(blank, fragments, maxHeadlines);
  const section = PROMOTED_SECTIONS.find((key) => sorted.some((f) => (f.fragment[key]?.length ?? 0) > 0));
  if (!section) return foldNextEntry(blank, fragments, maxHeadlines);
  let slots = maxHeadlines;
  const promoted = sorted.map((item) => {
    const lines = item.fragment[section];
    // A behind-the-scenes line is not a headline: the headline is what a person sees before updating.
    const visibleAt = lines?.findIndex((line) => !behindSplit(line).behind) ?? -1;
    if (slots <= 0 || !lines || visibleAt < 0) return item;
    slots -= 1;
    const headline = lines[visibleAt];
    if (typeof headline !== 'string') return item;
    const rest = lines.filter((_, i) => i !== visibleAt);
    const withHeadline: ChangelogFragment = { ...item.fragment, headline };
    if (rest.length > 0) return { key: item.key, fragment: { ...withHeadline, [section]: rest } };
    const { [section]: _dropped, ...kept } = withHeadline;
    return { key: item.key, fragment: kept };
  });
  const entry = foldNextEntry(blank, promoted, maxHeadlines);
  // One fragment with one line: promoting it to the headline leaves the entry with nothing under New, Improved or Fixed, which the check rejects. Keep the line in its section too.
  const lineCount = (entry.new?.length ?? 0) + (entry.improved?.length ?? 0) + (entry.fixed?.length ?? 0);
  if (lineCount === 0 && entry.headlines[0] !== undefined) return { ...entry, [section]: [entry.headlines[0]] };
  return entry;
}

/**
 * What `--check` and the app show. An existing NEXT entry (the first row) still receives the fragments.
 * With fragments and no NEXT row, the next patch is prepended and the released rows stay as they are.
 */
export function presentChangelog(
  list: readonly ChangelogEntry[],
  fragments: readonly NamedFragment[],
  opts: { hasNext: boolean; version: string; date: string; maxHeadlines?: number },
): ChangelogEntry[] {
  const maxHeadlines = opts.maxHeadlines ?? 2;
  if (!opts.hasNext && fragments.length > 0) return [entryFromFragments(fragments, opts.version, opts.date, maxHeadlines), ...list];
  return foldChangelog(list, fragments, maxHeadlines);
}

/** Problems with fragment files (empty = fine): the ticket-key name, known fields, and the same plain-words rules as an entry. */
export function fragmentProblems(items: readonly { key: string; fragment: unknown }[]): string[] {
  const known = new Set<string>(FRAGMENT_FIELDS);
  const bad: string[] = [];
  for (const { key, fragment } of items) {
    const tag = `fragment ${key}`;
    if (!TICKET_KEY.test(key)) bad.push(`${tag}: file name must be a ticket key like IDX-751`);
    if (fragment === null || typeof fragment !== 'object' || Array.isArray(fragment)) {
      bad.push(`${tag}: must be a JSON object`);
      continue;
    }
    const row = fragment as Record<string, unknown>;
    for (const field of Object.keys(row)) if (!known.has(field)) bad.push(`${tag}: unknown field ${field}`);
    if ('headline' in row && typeof row.headline !== 'string') bad.push(`${tag}: headline must be a string`);
    for (const field of FRAGMENT_LISTS) {
      if (!(field in row)) continue;
      const value = row[field];
      if (!Array.isArray(value) || value.some((line) => typeof line !== 'string')) bad.push(`${tag}: ${field} must be a list of strings`);
    }
    const lines: string[] = [];
    if (typeof row.headline === 'string') lines.push(row.headline);
    for (const field of ['new', 'improved', 'fixed', 'removed', 'behind'] as const) {
      const value = row[field];
      if (Array.isArray(value)) for (const line of value) if (typeof line === 'string') lines.push(behindSplit(line).text);
    }
    if (typeof row.headline === 'string' && behindSplit(row.headline).behind) bad.push(`${tag}: a headline is what you will see; put internal work in behind`);
    for (const line of lines) {
      if (line.trim() === '' || line !== line.trim()) bad.push(`${tag}: a line is empty or has stray spaces`);
      if (TICKET_IN_PROSE.test(line)) bad.push(`${tag}: ticket number in "${line.slice(0, 40)}" (plain words only)`);
    }
    const switches = row.switches;
    if (Array.isArray(switches)) for (const name of switches) if (typeof name === 'string' && (name.trim() === '' || name !== name.trim())) bad.push(`${tag}: a switch name is empty or has stray spaces`);
  }
  return bad;
}

export const CHANGELOG: readonly ChangelogEntry[] = [
  {
    version: '0.1.100', date: '2026-12-16',
    headlines: [
      'Claude chats keep up with the newest Claude Code',
      'A calmer sidebar you can answer from, and chats that can organise it for you.',
    ],
    new: [
      'The sidebar is grouped into labelled shelves with project blocks, an indent guide shows what sits under what, and each chat row starts with its agent\'s mark in colour.',
      'A Next up line at the top of the sidebar names the chat that waits on you; a waiting chat is marked in its own row and can be answered there (Allow or Deny, a choice, Retry or Dismiss).',
      'Copy chat reference puts a link to the chat in the clipboard. Pasted into another chat it shows as a chip, and the agent there can read that chat even in another project, because you named it.',
      'A chat can change ordinary settings and organise the sidebar for you: pin, put away, bring back, move a chat, pin, order, rename or colour a project, fold a section. Each change shows a line with Undo; safety settings stay yours.',
      'A failed chat\'s error can be dismissed from its card or the chat menu.',
    ],
    improved: [
      'Status marks sit at the right of each row in two fixed columns; the edge bars and the mode badge on chat rows are gone, and New sandbox moved to the Projects header.',
      'The model picker never cuts a name in the middle and shows each provider once as a heading.',
      'Usage reads the same everywhere: percent left, the window named, the reset as a clock time and day.',
      'A prompt the model refuses says why and offers another model or a new chat; a failed chat can still switch to its terminal.',
      'Chats an agent starts follow the starting chat\'s mode, account, model and effort, within the target project\'s limits.',
      'Hand-offs (Continue in a new chat, forks, workers) carry a link to the chat they came from.',
      'Question and approval cards are one whole box.',
    ],
    fixed: [
      'In Auto mode, an action Claude Code could not safety-check now waits on a card for your answer instead of being refused and ending the reply.',
      'A Claude chat you move to another account continues the same conversation on newer Claude Code versions, which otherwise stop such a resume.',
      'Opening Diagnostics no longer freezes the app on a large data folder; its size is measured in the background.',
      'A chat named when it was made keeps that name instead of the agent\'s own title.',
      'A message the agent did not act on says so with Resend, and no longer reads as typed in the terminal.',
      'A chat that looks signed out checks the account first, so a stale error no longer asks you to sign in again.',
      'A model refused on relaunch shows as an error instead of ready, and a failed OpenCode chat uses the model you picked afterwards.',
    ],
  },
  {
    version: '0.1.99', date: '2026-12-15',
    headlines: [
      'Pinned chats stay in their project, and Details opens on an Overview of the chat.',
    ],
    new: [
      'Details has a first tab, Overview: what the chat made, the chats it started, and its helpers and jobs. Each row opens the item where it already opens.',
      'The phone web app keeps Stop beside Send while a chat works, so you can send a message without stopping the turn.',
    ],
    improved: [
      'New chat at the top starts a chat with no project, each project row has its own New chat, and a New sandbox button sits beside New chat.',
      'A pinned chat stays in its own project, first in that project\'s list. The separate Pinned group in the sidebar is gone; a project that holds a pinned chat stays listed even with its tab closed.',
      'Run without asking never holds a kill. When a kill would hit the app itself it runs with one plain notice and a row in the approvals log; when the app cannot tell, it keeps a quiet log row.',
      'The Update ready card counts every chat the sidebar shows as working, including chats whose programs still run.',
      'Nightly builds read as a version with a date and a build number, for example 0.1.98-nightly.20261215.1. The commit id stays in the details.',
      'The install window of the download says Drag to install on one line and names any coding agent.',
    ],
    fixed: [
      'The strip above the message box (project, branch, context, limits) no longer hides while a message is queued.',
    ],
    behind: [
      'Security pass: two shipped libraries moved to fixed versions (a WebSocket server and an HTML cleaner).',
      'Security pass: a phone can no longer start a chat on a billed or Antigravity default account by leaving the account out.',
      'Security pass: a remote host address can never be read as an ssh option.',
      'Security pass: no private network name in the public source, and a check that keeps it out.',
    ],
  },
  {
    version: '0.1.98', date: '2026-12-14',
    headlines: [
      'A new app icon, and new chats start with the settings you used last.',
      'Find in chat reaches folded and closed text, and a window that crashes comes back with its projects.',
    ],
    new: [
      'A new app icon, the Flock, on the Mac, in the menu bar, on the iPhone and in the phone web app.',
      'New chats start with the account, model, effort, mode and Chat or Terminal you used last on any chat.',
      'A daily event file other apps on this Mac can read: replies, tool calls, tests, builds, commits, approvals, waits on you, agent time, limit hits and errors, one line each. Ids, times, counts and cost only, never message text, prompts or file contents.',
      'Agents can read the same events, and one day in numbers per project and per agent, through the app\'s tool server.',
      'Major agent updates install with one click, keep a backup and can be undone. A network error card offers Update.',
      'Switch a Claude terminal chat to another Claude account.',
      'A chat\'s ID sits under its title, ready to copy.',
      'Venice models show their price, privacy tier and an Uncensored filter in the model picker.',
    ],
    improved: [
      'Recent and All chats name each chat\'s project, closed projects too.',
      'The message box row is the same for every agent: Harness, Account, Model and Effort, each with its own picker. Context used and what is left of the plan sit in the row above the box.',
      'The model picker shows recent models, the agent in use first, and each provider\'s mark.',
      'Settings has 8 sections with at most 7 rows each.',
      'The phone apps reach your Mac over Tailscale from any network, and Settings > Phone walks you through the setup.',
      'After a restart, the agent is asked to resume its task and the chat says it was resumed.',
      'Antigravity opens in the chat view by default.',
      'Small windows: one strip above the message box, one Panels menu and fewer toasts.',
      'Idle chats and quiet projects leave the sidebar even in a window that stays open for days.',
      'Sign-in links always open in your own browser.',
      'Activity loads reliably, All time counts every record, and Whole Mac says what it counts.',
      'Find in chat opens folded steps, closed code blocks and tool output, and scrolls to the match.',
      'A finished sub-agent\'s report shows as one line in the chat; the full report opens in Details.',
    ],
    fixed: [
      'A kill command that would stop the app itself is held for your answer, so an agent can no longer close an IDX window.',
      'Reaching the bottom of a chat while it works no longer flickers and hides the status line.',
      'Scrolling up in a chat is never pulled back to the bottom, on the Mac and on the phone.',
      'Back to chat during a running turn no longer breaks every send after it.',
      '/compact and other slash commands run even when the app adds hidden context.',
      'A reply with no output shows a plain No answer line with Retry.',
      'Restart now always answers.',
      'The app never stops processes that belong to another running copy of it.',
      'A window whose page crashed reloads and keeps its projects.',
    ],
    removed: [
      'The account chip with its usage figure left the message box row: the account is the Account word, and its figures are in the row above the box.',
    ],
    behind: [
      'The Nightly is built soon after each merge.',
      'The sidebar and the usage readers do less work on large histories.',
      'The live window checks are still switched off; type checks, unit tests and the build run before every release.',
    ],
    switches: [
      'Daily event file',
    ],
  },
  {
    version: '0.1.97', date: '2026-12-05',
    headlines: [
      'Plan limits are counted for the right account, and a limit on one model offers to continue on another.',
      'A working chat always says what it is doing, and the sidebar keeps recent chats first.',
    ],
    new: [
      'When one model reaches its limit, the chat offers Continue on another model of the same account. One click sets the model and sends Continue; it never happens by itself.',
      'The phone can send to and read a chat that is open as a Claude terminal.',
      'Any chat can start, message and stop other chats. The CEO and Team Lead rows are off in every build; a choice you made in Settings > Labs is kept.',
      'Old messages that were not sent fold into one line above the last turn, and a not-sent message can be discarded.',
    ],
    improved: [
      'A working chat always shows what it is doing, and names a helper or background job that still runs after the reply ends.',
      'A running command shows its newest output when the agent streams it, else says when the output arrives. Finished commands get useful names.',
      'Chat lists follow latest activity. Pin is the only way to hold a chat in place. Idle chats and quiet projects move out of the sidebar and stay in All chats.',
      'Switching a chat to another Claude account warns that the first reply rereads the whole chat, and can hand off to a fresh chat instead.',
      'An account that cannot use its plan shows as Not usable, with the agent\'s own words.',
      'The update card and the quit guard count helpers and background jobs that still run.',
      'Chats cut off by restarts carry on once the app has stayed up, and the restart note names unfinished helpers and jobs.',
      'Fewer questions from the default working rules, no false warning for read-only commands, and a calm note when your own rule pauses a step.',
      'The model chip names the model that really ran when it differs from the one asked for.',
    ],
    fixed: [
      'A plan limit report was sometimes saved under the wrong account after a switch. Each account is now marked at its limit only by its own reports.',
      'A message sent after a failed turn no longer fails with "the chat is running".',
      'A restored terminal chat resumes on its own account and keeps the model it ran.',
      'Every Claude terminal chat now starts under its own account, and the chat view finds its conversation in whichever account folder holds it.',
      'Links in a terminal open without a warning box and follow your link settings, and the bottom rows of a terminal are never cut off.',
      'Start-up hook output is one quiet row, never raw tags. The "New since you left" line shows once.',
      'A very busy app no longer pauses its background service while it looks for merged work.',
    ],
    behind: [
      'The live window checks are switched off for now; type checks, unit tests and the build still run before every release.',
    ],
    switches: ['CEO and Team Lead'],
  },
  {
    version: '0.1.96', date: '2026-12-03',
    headlines: [
      'A new Home page, Activity in three tabs (Usage, Limits, Time) and one sidebar for chats and projects.',
      'Costs are no longer overstated, and the app stays quick with a very large amount of data.',
    ],
    new: [
      'Home is one list in three groups: what needs you, what is working and what finished today. A near-limit account is one quiet line under the title.',
      'Activity has three tabs: Usage, Limits and Time. Usage counts every reply once from a lasting record the app keeps itself, has a Lifetime range, and says which chats it covers.',
      'The app keeps a private copy of each agent\'s saved chat files while the Mac is quiet, so usage can still be counted after the agent deletes its own files. The originals are never changed. One switch in Settings > Labs turns it off.',
      'Settings > Diagnostics > Running now lists everything the app started that is still running, and flags long runs, silence and leftovers. Nothing is stopped by itself.',
      'An agent\'s questions come one at a time, with a review step at the end.',
      'The app sends one small document of anonymous counts a day, never content. Settings > Data and privacy shows it first, and one switch turns it off.',
      'Claude in Chrome is on by default for Claude chats. It needs the extension and a paid Claude plan; without them nothing changes.',
      'Beta, off by default: a CEO chat above all projects and a Team Lead chat in each project can hand work to Worker chats and keep a list of work and your asks. Turn it on in Settings > Labs, row CEO and Team Lead.',
    ],
    improved: [
      'One sidebar column with a Chats section and a Projects section. Idle chats and projects tuck away, and an All chats page lists the rest.',
      'Settings opens in the content area, and the sidebar stays.',
      'The chat header has a labelled Chat | Terminal switch and named panel buttons.',
      'Details has five flat tabs, and a chat\'s helpers sit in one Work list.',
      'While a reply runs there are two send buttons. Send now and Correct course are in the Send menu.',
      'Steps in a reply have plain names and a true result mark. A chat reads Working only when something is really running.',
      'Background work is one calm line in the chat that never pushes the conversation away.',
      'Plan limits are grouped by agent, show every window, and list which account to use first.',
      'The model picker groups models by agent, with effort beside the list. The account has its own control.',
      'Restart to Update answers at once, can wait until your chats finish, and never updates by itself.',
      'New chat, New chat in a project and Add project each have their own icon.',
      'A chat saved by any agent opens in one click, and Projects counts the chats your agents saved outside the app.',
      'A plain click on a link or folder stays inside the app.',
      'Five helpful settings are on by default: finish notice, sound, agent marks, copy on select and open background replies. A setting you changed yourself stays as you set it.',
    ],
    fixed: [
      'Cost figures were overstated, for example after a resume. They are corrected, stored figures are repaired once in the background, and a cost an agent did not report reads as not reported.',
      'The background service no longer freezes with a very large amount of data.',
      'Messages you send while a reply runs stay separate, each with its own attachments.',
      'Editing a queued message keeps it, and the thread no longer shakes at the bottom.',
      'Answer buttons no longer overlap the next row, and the window buttons can be clicked at every Display size.',
      'OpenCode chats are listed again, and Past chats keeps every chat however many files there are.',
      'Only one compaction runs at a time, and a queued message follows it.',
    ],
    behind: [
      'Big chats open in a window of rows, and Activity totals read a daily total, so they stay fast with thousands of chats.',
      'The database is backed up before the update changes it.',
      'The automatic checks can also run on OVH machines, and checks for the public repository are ready for GitHub-hosted machines with no secrets.',
    ],
    switches: ['Anonymous usage counts', 'Keep a copy of agents\' chat files', 'Watch running work', 'Chats that hand out work', 'Restart long coordinator chats with a brief'],
  },
  {
    version: '0.1.95', date: '2026-11-30',
    headlines: [
      'Open source under the MIT licence, and limit bars that fill with what you have used.',
    ],
    new: [
      'The app is open source under the MIT licence. About shows the licence text.',
      'Smart titles pick any chat model you have installed locally, and Settings > General > Advanced lets you choose the model.',
    ],
    improved: [
      'A plan limit bar fills with what is used and says both figures, for example 20% used, 80% left.',
      'Details shows every limit of the chat\'s own account without a fold.',
      'A missing Claude Code shows the install line to copy, like the other agents.',
      'Esc on a working reply says what stops it: press Command-period or Stop.',
    ],
    fixed: [
      'Activity no longer shows impossible agent hours, and a limit window is listed once.',
    ],
    behind: [
      'The stable release is cut and published from the Mac with the same checks as before.',
      'Personal names and local paths are gone from scripts and test data.',
    ],
  },
  {
    version: '0.1.94', date: '2026-11-30',
    headlines: [
      'A new look: Inbox, Projects and Activity in the sidebar, and your panels side by side.',
      'Every plan limit says how much is left, Settings takes the whole window, and the phone opens on the Inbox.',
    ],
    new: [
      'A usage limit continues the work. The chat offers to carry on now on another account or agent, or waits and continues once at the reset.',
      'Chats that were working carry on by themselves after a restart.',
      'Your iPhone reaches the Mac away from home through an end-to-end encrypted relay. Phone access is on by default, finds the Mac on the same Wi-Fi, and pairs with one tap and one click.',
      'IDX Nightly and IDX Nightly for iPhone sit next to the stable apps with their own icons.',
      'One Update button for IDX and your agents.',
      'Try a task several ways, compare, and keep the best. A lead chat can start workers from the window and bring a worker\'s changes back into its folder.',
      'One Toolbox for every agent (tool servers, skills, commands and plugins) and one memory, with a page to see it.',
      'Add any ACP agent, with accounts, limits and updates. Codex is listed and on by default.',
      'Search every chat, and an outputs library. Past chats are listed by folder with one-click resume, including your other Claude accounts, Kimi and OpenCode.',
      'Scheduled work: a prompt on a cadence while the app is open.',
      'Run the host on another machine.',
      'Fork and Start a new chat from here work for every agent.',
      'Close all, Close others and Close to the right on every tab strip.',
      'A hand-off links the two chats, and a chat link opens that chat.',
      'IDX offers to archive chats with nothing in them. It never acts alone, and Undo is there.',
      'Voice notes from the phone have an engine choice, and the phone can attach pictures.',
    ],
    improved: [
      'The sidebar has New chat, Search and Projects, with Inbox and Activity as icons at the foot, and one calm highlight.',
      'Panels group by kind, tile on their own and have resizable dividers. Browser tabs are always on top.',
      'Settings takes the whole window with a named way back. Trust and permissions is its own page, and Settings > Phone is the one home for devices.',
      'Every plan limit says how much is left. A limit bar fills with what is left, and one source gives every figure.',
      'The model picker is a compact one-column menu with search, lists local Ollama models, and picks an account in one click.',
      'Approval cards name the action, give one plain reason and show the command whole. The permission menu has four plain modes.',
      'Run without asking holds nothing by default.',
      'Background work is one block under a reply, with each running helper listed once and a plain name.',
      'Chat rows show when they were last active.',
      'Hover text across the app uses the app\'s own tooltip.',
      'The phone opens on the Inbox, approves with one tap, and stays connected when you leave home.',
      'Notify when a chat finishes and Auto-archive old chats are off until you turn them on.',
      'A failed chat says Failed and a chat you stopped says Stopped. One word for each idea: Inbox, chat, Archive, and Run without asking.',
      'A new chat starts with exactly the CLI, mode and model shown in the message box.',
    ],
    fixed: [
      'A failed chat no longer spins as if it were still working.',
      'A long first message starts the chat, and a refused send says why in plain words.',
      'A limit refusal ends when the limit is over, and long answers are not read as refusals.',
      'The context figure follows a compaction at once.',
      'A message sent while a question waits is never stuck behind it.',
      'Opening the model picker never starts an agent.',
      'A failed start no longer shows or copies the chat token.',
      'A browser page stays on its pane, and links and paths in a chat open inside IDX.',
      'Pages stay inside the window from the smallest size to a wide display.',
    ],
    behind: [
      'Agents get a scoped chat token, never the full host token, and Accept edits approves only edits inside the chat folder.',
      'Local pages cannot read or drive another folder\'s page, and chat links never run apps or scripts.',
      'A stable build is cut on the Mac without GitHub Actions, and the merge gate runs in tiers with a secret scan.',
      'Backups prune old schema copies, and Settings > Data shows the total.',
    ],
  },
  {
    version: '0.1.88', date: '2026-11-20',
    headlines: [
      'This update brings the 0.1.87 changes, which were not sent out: Failed and Stopped labels, one word for each idea, and a new chat that starts with the CLI and mode you picked.',
    ],
    behind: [
      'The live checks read their wording from the shared word lists, so a rename no longer turns them red.',
    ],
  },
  {
    version: '0.1.87', date: '2026-11-20',
    headlines: [
      'A failed chat says Failed. A chat you stopped says Stopped.',
      'One word for each idea: Inbox, chat, Archive, and Run without asking.',
    ],
    new: [
      'A chat stopped by a busy service says Stopped, and status colours come from one table.',
      'Antigravity can open in the chat view, from a switch in Settings that starts off.',
      'Settings ▸ Accounts has "Use Antigravity in the chat view" for each Antigravity account. Off, Antigravity opens in the terminal as before. On, chats open here like the other CLIs. Google says this is not supported on personal accounts, so turning it on puts your Google account at risk.',
      'New chat follows where you are: inside a project it opens that project\'s chat, with an In chip to switch to No project. From the Inbox it starts with no project.',
      'The phone starts a chat without a project only when your Mac supports it, and otherwise says to update the Mac.',
      'A new chat now starts with exactly the CLI, mode and model shown in the message box.',
    ],
    fixed: [
      'A failed chat no longer spins as if it were still working.',
      'The error card offers one next step. Extra actions sit under Details.',
      'Choosing where a new chat goes (a project or No project) no longer switches the CLI, mode or model you already picked.',
      'Moving a new chat to No project takes what you typed with it, and an older unsent message no longer comes back and gets sent instead.',
      'When the model shows Default model, the chat now starts on the CLI\'s default, not on the model that CLI used last time.',
    ],
    behind: [
      'Bypass is now called Run without asking everywhere you read it. Park and Put away are now Archive, and session, thread, turn and CLI no longer appear in the words you read.',
      'A new word list (docs/UX-WRITING.md) and a test that fails when an old word comes back.',
      'Every control now comes from the shared kit, and a check fails when a new one is drawn by hand.',
      'An overloaded or network stop is no longer painted as a failure. Risk stays on the approval chip, and Hold to allow shows how long to hold.',
    ],
  },
  {
    version: '0.1.86', date: '2026-11-20',
    headlines: [
      'The iPhone app compiles again for TestFlight.',
      'The chat frame keeps the project name, coloured CLI marks, indented chats, and a usage line that says what the percent is.',
    ],
    new: [
      'The Use anywhere relay has one checked deploy command. It runs the relay tests and a dry run first, and it uploads only from a clean tagged commit unless you pass --staging and --yes.',
      'An empty chat groups its line with a taller, 12 px composer.',
      'A screen lab shows every kit part and the main screens in dark and light.',
      'Desktop rows, placeholders, and the screen-lab pictures sit on the measured scale.',
      'The screen lab shows the approval card, Labs, a running turn, remove dialogs, and the chat controls from the desktop polish.',
      'On the phone, Bypass is a quiet red chip with a notice you can close once.',
      'A release reuses live checks that already passed on that exact build.',
      'Several pull requests can share one live check instead of each running its own.',
      'A shared live batch uses the free slots instead of running one suite at a time.',
      'Live checks follow the usage popover after the header meter left.',
      'Stop is a round button with a small square, and the word Stop when you point at it or use the keyboard.',
      'Bypass is shown in the same ink as the other modes, with a mark on chat rows when the mode differs from the project.',
      'On the phone, Edit and Remove on a queued message now work, and never send it twice.',
      'Deleting a folder with rm -rf is never rated Low risk, so the card asks you to review it.',
    ],
    improved: [
      'The phone chat uses a hairline user bubble, one muted Worked line, coloured CLI marks, and ink buttons on approval cards.',
      'The message field is the full width of the box. The model and the mode sit on the row under it.',
      'Edit takes a queued message back from the Mac, keeps what you were typing, and says so if the agent already read it.',
      'A failed send reads Not sent with Try again. Only the message you just sent says Sent.',
      'The page title and the app icon count only the chats that need you.',
    ],
    fixed: [
      'A connection that has not signed in can no longer hold the only relay socket for your Mac.',
      'Showing a new pairing code cancels the previous code, and the old code cannot be used again.',
      'While a turn is running, Send stays quiet so Stop is the only filled button.',
      'A medium-risk request on the phone inbox can be left for later again, and a high-risk request shows why it is serious.',
      'Changed files and permission requests in a chat use the same card shape.',
      'The email address in notifications can be saved with Save.',
      'A recursive or forced delete, such as rm -rf build, is rated at least Medium everywhere, and a Low card shows no danger mark.',
      'The phone Inbox cards keep Later (swipe right) and say why a serious request is serious.',
    ],
    behind: [
      'react-native-screens is 4.30.1, the version Expo SDK 58 ships with React Native 0.88. The previous 4.16.0 still compiled against RCTCxxBridge, which React Native 0.88 removed.',
      'The iPhone app\'s install step rewrites @react-native-menu/menu so it imports <React/RCTBridge.h>. The quoted import does not compile against the React Native 0.88 prebuilt framework.',
      'One open project stays named in the top bar. Project tabs stay when two or more are open.',
      'The header CLI mark follows Company colours, the same as the sidebar.',
      'Header icon buttons sit on a 32 px pitch. The empty tray between them is not a flex item.',
      'Chats stay indented under their project.',
      'The dark selected wash stays 12% warm white.',
      'The sidebar footer names the account and the window, for example Personal · 88% of this week, beside a 16 px ring. The plan word stays in the hover. The product name is used only when the account has no name. The main bar and the popover keep the pace bar.',
      'The chat header always shows the chat\'s name, also in very wide windows. The sidebar row keeps its first-ask line there, so unnamed chats stay apart.',
      'The resting composer slab is 104 px, radius 12, with the attach row on the floor and 8 px to the selectors.',
      'The composer placeholder is its own ink, the faintest step that still clears 4.5:1 on the slab.',
      'An existing empty thread uses the 28 px hero, grouped with the field, including the transcript\'s own empty status.',
      'Settings is one surface: the list is words, hints appear when you point at a row, and sections are hairlines. The theme control is System, Light and Dark. The model menu is 200 px wide. A tooltip uses the caption size and an 8 px corner. A notice is 480 px on the card fill, and only an error notice shows an icon.',
      'The screen lab is a development tool. It is not part of the app you install.',
      'Sidebar chat rows are 28px and share one inset. Settings titles line up with the card text. Placeholders keep their ink. The lab sidebar, usage, toast, focus, and error pictures show the screen they name.',
      'These pictures are a development tool. They are not part of the app you install.',
      'The release script fetches the merge commit before the pre-tag check.',
      'A bump pull request runs the full protocol unit tests.',
      'A failed suite names the branches whose diff selected it, and the result records the commits that were tested.',
      'Failures from the previous result for the same inputs run first, and a failed suite can be checked twice or against dev alone.',
      'The gaps suite reads the limit sentence from the banner, including the screen-reader line, and names the usage popover window by its id.',
      'A static sweep, pnpm live:stale, fails when a live suite names a test id, label or channel the source no longer has. It is not a live suite, and the light CI lane runs it.',
      'The token look check matches the corner radius names in use since the radius aliases were removed.',
      'The developer docs now name the processes, every script, the release path, and how a live suite is chosen.',
      'A full check types and builds the app while the tests run, instead of one after the other.',
      'A Linux or Windows check fails the run when its tests fail.',
      'Editing the design language doc runs the colour test that reads it.',
      'A change that only touches the terminal library runs that library\'s tests.',
      'The Settings switch Mode badge on chat rows shows or hides that mark. A chat that inherits Bypass still names it in the row hover text. The first Bypass notice says what is on.',
      'The product docs record the 20 Nov owner decisions, and the docs check moved to scripts/ci.',
    ],
  },
  {
    version: '0.1.85', date: '2026-11-12',
    headlines: [
      'The display check matches the one-line hint, the reading width, and approval cards.',
      'The sidebar, the chat, the model menu, the approval card and Settings match the reference.',
    ],
    new: [
      'The message box and the new-chat line match the reference.',
    ],
    behind: [
      'The display check follows the one-line shortcut hint, the 760 px chat measure, one-line sidebar rows, and approval cards as they are drawn now.',
      'The sidebar is the lighter slab at 280 px, rows are 32 px at weight 400, section labels are captions, and the thread title is 32 px with no bottom border.',
      'The chat column is 680 px. A user message is a hairline, not a filled pill. Code blocks sit on a lighter well, a closed work row is one muted line, an open step leads with the verb, and a diff keeps its wash plus a one-character gutter.',
      'The model menu is a 280 px panel with radius 16, a session caption and a check instead of a selected bar. Search stays off until there are more than eight models.',
      'The approval card is radius 16 with a 2 px amber rail, a 14/600 title and ink Allow. Deny, holds and the undo window are unchanged.',
      'Settings opens as a centred dialog, 1030 wide with a 213 px nav. Appearance adds a 120 by 72 preview of each theme.',
      'The message box is a taller rounded slab. The model, CLI and permission words sit under it. Send is an arrow. A new chat is one line, then the box.',
    ],
  },
  {
    version: '0.1.84', date: '2026-11-12',
    headlines: [
      'Bypass is a quiet chip, CLI marks are in colour, and shortcut hints are one line.',
      'Activity uses one range calendar, and the usage popover shows one line per account.',
    ],
    new: [
      'CLI marks use each company\'s own colours. Settings, Appearance, CLI marks, Monochrome turns that off.',
      'The first time a chat is in Bypass, a small notice explains it. Close or Don\'t show again hides it.',
    ],
    improved: [
      'A chat in Bypass no longer keeps a red band or a red edge on the message box. The mode chip carries it, and the explanation sits in the mode menu.',
      'A shortcut hint is one line at the bottom, once per shortcut. More holds Turn off all hints.',
    ],
    fixed: [
      'Install previous version skips a build that was tagged but never published, and offers the last version that was.',
      'Rules disclosures are at least a small control, and the Projects Needs you column hides on a narrow pane so the project name stays visible.',
    ],
    behind: [
      'The phone ship check does not treat that build\'s recorded fixture as a released phone.',
      'Custom on Activity opens one two-month range calendar. The chosen days show as a single label.',
      'The usage popover lists each account\'s tightest limit, hides accounts with nothing to show, and says when it was checked in hours.',
      'Antigravity\'s 5-hour windows are named by model group, so two limits are not both called 5-hour window.',
    ],
  },
  {
    version: '0.1.83', date: '2026-11-11',
    headlines: [
      'The release notes match what this build actually includes.',
      'Live checks open a project and a folded chat the way the new sidebar does.',
    ],
    new: [
      'Answer tables stay inside the chat column.',
      'Live checks for drafts, menus and CLI chips follow the new interface.',
      'The chat menu shows how long a chat worked and when this Mac is staying awake, and a file this chat wrote still has Changes.',
      'Live checks for terminals, archive, projects, approvals and the phone follow the new interface.',
      'A stopped question keeps the choice you had not sent, and the live checks follow the new limit, usage and to-do places.',
      'Live checks for labels, Send now, new-by-focus and activity order follow the new sidebar.',
      'Live checks for roll-up, put away, the simpler layout, and loaders follow the new sidebar.',
      'A CLI with no plan limit is named on Activity.',
      'Live checks for the sidebar follow the new rows, the icon rail, and Stop.',
      'A chat you are reading at the bottom stays there when the turn ends.',
    ],
    behind: [
      'The 0.1.82 notes no longer describe the unused remote-link cryptography, which is not in this release.',
      'A phone built for 0.1.81 still reads this host. Codex chats and the Codex account are sent in a shape that phone already understands.',
      'A project opened from a live check is the project in front, so its chats show under This project even when the tab strip is hidden (the strip needs two open projects).',
      'A chat past the list cap is opened with Show all, the row the sidebar draws now.',
      'A wide table in an answer scrolls inside its own box, so it no longer pushes the column wider at a desktop width.',
      'An existing chat keeps the transcript under the header, so sending the first message does not jump the column.',
      'With reduced motion, a working loader keeps breathing instead of freezing after one turn.',
      'The draft, menu, model menu, Grok, Cursor, OpenCode, terminal start, new chat and open mode checks read the header CLI, the one-click Stop and the current menus.',
      'Worked time and the keep-awake reason are rows of the chat\'s More menu. They stay readable while the menu is open.',
      'Opening a file this chat wrote from the Files tab shows Preview, Raw and Changes.',
      'Live checks for sent files, chat history, terminal redraw and plan limits follow the Inbox, the one-line project list and the footer usage bar.',
      'Those checks wait on the controls the app draws now, and the approval check proves a low-risk request waits until someone presses or the If I don\'t answer rule fires.',
      'Live checks for the file viewer, reports list, files tree and turn snapshots follow the panel the app draws now.',
      'An unsent answer is stored by the question as well as the request id, and quit writes local storage before the app goes.',
      'The prompt-cache countdown stays on the message box when the chat header is showing, and the to-do row in the chat menu opens that list.',
      'Activity order still slides rows, and the check reads the translate animation the list uses now.',
      'A project tab closes with Command-W. One project left hides the strip, and the next Command-W closes that project.',
      'Chat labels stay on the row hover and in Command-K. The header stays one row.',
      'Send now opens a waiting chat from Needs you, and Stop is the button named Stop.',
      'A reply in another project still rolls up to the tab, the folded row, and the Other projects header, and clears when that chat is read.',
      'Put away stays under More. A chat that wakes is appended, so rows under the pointer keep their place.',
      'Settings in the simpler check is the ten entries, search, and Back to Inbox. Archive stays on Projects.',
      'A working chat\'s moving mark is the live line. The sidebar row keeps one still leading glyph.',
      'Activity lists a CLI that has been read and has no plan window, with the words "No plan limit from this CLI", and does not call that a failed check.',
      'Stop is the chat menu row under More, and a stopped chat is named by its hover sentence.',
      'CLI marks stay monochrome unless Colour is on, and a started chat with one account names its CLI in the header.',
      'A chat that needs you is listed in Needs you only. Under 1100 px the sidebar check looks at the icon rail.',
      'A short chat title keeps the full first message in the row hover.',
      'The note that a chat was not saved used to appear a moment after the answer, and the view sometimes stopped 40px short of it.',
      'Scrolling up, including a small nudge while the transcript reflows, still leaves the transcript where you put it.',
      'Following the stream no longer resizes a probe on every frame.',
    ],
  },
  {
    version: '0.1.82', date: '2026-11-11',
    headlines: [
      'A calmer app: Inbox, a quieter sidebar and header, settings in ten entries, Activity and Projects pages, review, commit and pull request from the chat.',
      'Low-risk requests are no longer allowed without your press when you are not looking at the chat.',
    ],
    new: [
      'Your own messages now stand out in the chat.',
      'Page titles are now clearly bigger than the text under them.',
      'The message box now names the right CLI, and a fixed CLI shows a lock.',
      'A chat that fails now says why, and shows its state',
      'A failed chat shows what went wrong, the end of the CLI\'s own output, and Retry, Copy output and Open log buttons.',
      'The chat header shows a pill only when a chat needs you, failed, or reached its limit.',
      'The sidebar shows which chats need you, and fits more of them.',
      'One slim header row replaces the top bar and the chat header',
      'The chat title, status pill and cost-and-context meter now sit in the top bar: one row, 44 px high, instead of two (52 + 36).',
      'Settings and Home show their own name in the bar.',
      'Replies read in one even column: text, tables and code line up, and steps are one quiet line each.',
      'Replies use one reading width of about 90 characters per line at every window size, with wide tables and code scrolling inside their own box.',
      'Copy and Retry show when you point at an answer; Save as lesson and Fork moved into a More menu on the answer.',
      'Each step is one line with its +/- counts; a step\'s lines and its own time appear when you open or point at it, and a new file shows a short preview with Open in panel.',
      'While a reply runs, a line under it names the current step, how long it has run and when the agent last wrote.',
      'A long answer uses the reading size, with a heading at 15.',
      'New chats start in the project you are in, and the message box is simpler',
      'A new chat opened with a project in front goes to that project. A chip above the message box says which project.',
      'The message box follows the same reading width as the conversation (720 px at most), and Send is always a solid button.',
      'The model chip shows the model and, when set, its effort.',
      'One approval card: Deny and Allow always sit in the same two places',
      'Low risk: Allow waits 5 seconds with Undo and Send now. Undo really cancels if the command has not been sent.',
      'Medium risk: Allow shows the whole command and asks Allow this? before it goes.',
      'High risk: Review, then hold to allow. A click or a key can never allow it, and there is no Always allow.',
      'After you answer the last request in a chat, one row offers the next chat that needs you.',
      'One Inbox shows what needs you, what is working and what finished today',
      'The Inbox is the page a window opens on. Needs you comes first and you can answer there: each row shows how risky the request is, what it will do and the whole command, with Deny and Allow in the same place every time.',
      'Working shows one live line per chat with how long it has run and how long it has been quiet. Done today says what happened and how many files changed, and Review opens those changes.',
      'On a wide screen the three groups sit side by side; on a narrower one they stack with Needs you on top.',
      'Copy handoff moved into the row menu and the H key.',
      'One number for what needs you: a pinned list in the sidebar, a count in the header and a first section in the search palette, all the same chats.',
      'Chats that need you are pinned at the top of the sidebar, shown as a count in the header (click it to open the Inbox) and listed first in the command palette. They always agree.',
      'The sidebar has one Inbox row with the count, in place of Home and Board; Go > Inbox and Cmd+Shift+I open it, and typing board, home or cockpit in the palette still finds it.',
      'The Dock menu\'s All that need you opens the Inbox.',
      'Allow all safe: one click allows every waiting request rated Low risk, after you see the list.',
      'Allow all safe (N) lists only requests rated Low risk, with a tick for each and the count on the button that confirms; Medium, High, unrated, held, question and plan requests are never included.',
      'After you confirm, a 5 second Undo line holds the answers; Undo sends nothing, and a request that changed in the meantime is left waiting.',
      'Approval buttons sit in the same place on the phone: Deny, then Allow or Review at the right.',
      'On the phone (web and iPhone app) Deny is always left of Allow, and a high-risk request shows Review in that same right-hand place.',
      'The middle risk level reads Medium risk instead of Check this, the same word the phone uses.',
      'Chats that are working now carry the time their current turn began, so other screens can show how long it has run.',
      'One component kit for every screen, starting with the core.',
      'Buttons, menus and cards in the chat and its approval screens now look and behave the same everywhere.',
      'The sidebar, Inbox and side panel use the same buttons, rows and cards as the rest of the app.',
      'Settings, Activity and Projects now use the same buttons, fields, cards and bars as the rest of the app.',
      'The phone web app uses one set of controls on every screen.',
      'The iPhone app\'s buttons, rows, chips, fields, sheets and tab bar now come from one set of parts, so they look and behave the same on every screen.',
      'Details, rewind, sub-agents, try-it-N-ways, delegate, lessons and the report dialog now use the same buttons, fields, pickers and cards as the rest of the app, and the shared parts include a radio button.',
      'Details tabs can be closed from the keyboard, and the checklist bar, rewind choices and picture chips use the same parts as the rest of the app.',
      'A sub-agent\'s token count stays on its hover text.',
      'Hover text on usage, details and project tabs now uses the same tooltip as the rest of the app.',
      'Settings: ten entries in one 760 column, with Activity and Archived out of Settings',
      'Settings: General, Notifications, Keyboard, Data, Labs and About rebuilt, one line of help per row',
      'Settings: Accounts & CLIs, Connections, Phone, Rules & memory, Trust and Diagnostics in the new layout',
      'Activity: your plan limits, what things cost and where the time went, in one place',
      'Activity opens with every plan limit as a meter: how much is used, exactly when it resets in your local time and how long is left. A limit at 80% or more says Near limit; a reached limit says Limit reached and which chats it paused.',
      'Cost shows what today or the last 7 or 30 days cost, which chats cost it, and the same split by CLI, account, project or model. The tables sort, and a figure the CLI did not report says Not reported instead of $0.',
      'Scheduled lists every task waiting in a running chat, soonest first, with Cancel. Time shows your time, the agents\' time and waits for the same range.',
      'The Inbox shows one line, Near limit with the account and its reset time, when a limit is at 80% or more.',
      'Projects is now one place for every project, your old chats and the archive.',
      'Projects has three tabs: Projects, Past chats and Archived. The table shows how many chats need you and how many are working in each project.',
      'Past chats lists every chat your CLIs saved on this Mac, newest first, and can resume most of them. Codex chats can be read, not resumed.',
      'Review and ship from the chat: the shared rules and words (no visible change yet)',
      'The shared definitions for reviewing a turn, commenting lines to the agent, committing, opening a pull request and sending failed checks back to the agent: what each action asks, the closed list of git and GitHub commands IDX may run, the secret check before a commit, and every word, so the desktop and both phone apps show the same text.',
      'Reverting what an agent changed is safer: it never overwrites newer work, every revert can be undone, and the agent is told once',
      'The host can now show what an agent changed in three views (this turn, since the last commit, the whole chat), mark changes as reviewed, keep line comments for the agent, and send them as one message.',
      'Reverting a file or one change puts back exactly what was there before and keeps a copy, so a revert can be undone byte for byte, including a deleted file, a created file and a rename.',
      'A revert refuses, and writes nothing, when the lines were edited since or when the file is outside the chat\'s folder.',
      'After a revert, the agent hears about it once, in front of your next message. Nothing is sent to the agent on its own.',
      'Commit, push and open a pull request from a chat is safer: nothing leaves your Mac without a plan you confirmed, and a failed check never lets the agent push on its own',
      'The host can now commit only the files you ticked, on a new branch if you are on a protected one, after a check for secrets in exactly what would be committed. It never amends, never skips your hooks, and Undo commit works only on this chat\'s last commit while it is not pushed.',
      'Pushing and opening a pull request use your own signed-in gh, behind a plan the host issues and checks again at the moment you press: a plan whose files or branch changed is refused. Force-push, pushing to main, master, dev or the default branch, rewriting history and signing in are impossible.',
      'Checks of the pull request are read from the host about every 30 seconds while they run, and stop when they finish, when the pull request is merged or closed, when the chat is archived, after three failed reads, or six hours after the last push.',
      'Failed checks can be sent to the agent in one press. While that fix is being made, the agent\'s own git push and gh pull request commands wait for you, even in Bypass.',
      'No visible change: review limits moved into the shared config',
      'Review what the agent changed in one place: keep or revert each piece, comment on a line',
      'The Diff tab is now Changes. It shows every changed file with its counts for This turn, Since last commit or Whole chat, as unified or side by side, and stays fast on very long diffs.',
      'Accept or Revert one piece or a whole file with one press; Revert asks nothing and always has an Undo. If the agent changed that spot since, nothing is written and you are shown where to revert it instead.',
      'Click a line to write a comment for the agent. Several comments are sent together as your next message, and show on the diff and in the chat.',
      'A turn ends with a card you can act on: review, undo, commit, open a pull request, and see failed checks come back',
      'The card under a finished turn shows what changed, with Review and Undo, and where the work is now: uncommitted, committed, pushed, or a pull request with its checks running, passed or failing.',
      'Commit… opens a sheet with every changed file. Only the files this chat changed are ticked, a secret check runs first, and on a protected branch it commits to a new branch by default.',
      'Push and open PR… shows the repository, the branch, the commits, the title and the description, then the exact push and gh commands, before anything leaves your Mac. A title without a ticket key asks for one. Force-push and pushing to a protected branch are not offered.',
      'A failing check can be sent to the agent in one press, and the card shows what the agent will be told. From the third send it asks first. While that fix runs the agent\'s own push is held, also in Bypass.',
      'The chat header and the sidebar row show the pull request with its check state. Commit… and Open pull request… are in the chat menu and ⌘K, and a message has Restore to here.',
      'Phone: see what a turn changed and where its pull request stands, and send failing checks to the agent',
      'On the phone, a finished turn ends with a card: how many files changed, the files, and Review to read the changes. Commit and push stay on the Mac and the card says so.',
      'A chat that has a pull request shows its number, a tick, ring or cross, and the words Checks running, passed or failing, in the chat header and in the Inbox Done rows.',
      'When checks fail you can send the failure to the agent from the phone. You see what it gets first, Not now sits left of the send, and from the third time on it asks again. The agent is told not to push.',
      'Line comments sent from the Mac show as a Review comments bubble, and the note the agent gets after a revert shows as a muted Told the agent line.',
      'The pull request sheet now starts from the branch your work was cut from, untracked files lose a noisy tag, and a check that fails after it passed is still seen',
      'Codex can now run as a chat engine in IDX (host side): it can only read until you approve each change',
      'The host can drive your own signed-in Codex (the codex command) as a chat: messages stream in, a message sent while it works is steered into the turn, Stop interrupts it, and a saved Codex chat resumes or forks.',
      'Codex always runs read-only. Every file change and every command that leaves its sandbox comes to IDX as a request you answer; Accept edits answers only edits inside the project, and Bypass still holds publishing, spending and deletes. Auto and Don\'t ask are not offered for Codex.',
      'If Codex ever changes a file without asking, or sends something IDX does not understand, the turn stops and says so. IDX never signs in to Codex for you and never reads its login file; run codex login in a terminal.',
      'Codex plan limits fill the account meter when Codex reports them, and a number Codex does not send is shown as unknown, never as zero. Past Codex chats can be adopted into a project.',
      'Codex is off until you turn it on, and its riskier modes wait for a live check',
      'Settings > Labs > Codex as an agent, Off by default. Off: Codex is not offered anywhere (no CLI choice, no account card, no phone start, no adopting a past Codex chat). Past Codex chats stay readable.',
      'With it on, only Plan only and Ask first run. Accept edits and Bypass are dimmed (Not verified against your Codex version yet) until you record a live check on this Mac.',
      'Small fixes.',
      'Colours start to mean one thing each: surfaces, menu highlights and borders are clearer',
      'Bypass is red everywhere, on the Mac and on both phones, and Auto says what it does',
      'One colour per state: amber only when something waits on you, red only for a stop, no more blue or teal',
      'One type scale: answers read at the size you type, answer headings step down clearly, and nothing is drawn under 12 px at any display size',
      'Small fixes.',
      'Polish foundations: code no longer shows as black slabs, floating layers lift off the page, and buttons and fields behave the same everywhere',
      'Tidier sidebar, header and settings: one label edge, one time edge, and the sidebar controls move to the top of the sidebar',
      'A finished chat: even spacing, calm tables, and a message box that never jumps',
      'Calmer search, a smarter side panel, and a new chat that tells you what to do',
      'The approval card and the Inbox are finished: calmer cards, quieter rows, a real empty Inbox',
      'The phone app\'s Inbox, chat and changes screens are finished.',
      'Nothing jumps: panels and the sidebar slide, and every control shows its state',
      'The first message of a new chat: the message box moves down once',
      'The sidebar and the chat header read cleanly.',
      'A Bypass chat is now unmistakable, and the chat screen, new chat and Inbox are tidier.',
      'The commit and pull request sheets, the turn-end card and the Changes view now look and read the same.',
      'Settings, Activity and Projects are tidier and say what they know.',
      'Escape sends queued messages again, and a few everyday jobs are clearer',
      'A pressed Allow still goes through after you leave the card.',
      'A calmer sidebar and header, and a sidebar you can drive with the keyboard',
      'The sidebar is one Tab stop: Up, Down, Home and End move through it, Enter opens a row, and typing the start of a title jumps to it.',
      'F6 and Shift+F6 move between the sidebar, the chat, the message box and the panel.',
      'Option-Command-P pins or unpins the chat in front, and Control-Command-A opens the Archive.',
      'Activity is a row in the sidebar list.',
      'A narrow window keeps an icon rail, the chat header says less, and each state has one sign.',
      'New chat and the message box are calmer.',
      'Approval cards, the Inbox and the commit and pull request sheets are calmer.',
      'Settings, Activity and Projects are calmer: less text on the page, one column, nothing drawn over a path.',
      'The right panel never covers the chat, Changes opens like any tab, and first launch is one short step.',
      'The sidebar and the chat header carry less: two keyboard stops, titles with room, and short menus.',
      'A chat keeps its own cards, title and message box',
      'Inbox cards are two lines, and a keyboard answer stays put before the next card is selected.',
      'Settings, Projects, Activity and the panel read quieter',
      'Review and ship tell one story: the files on the card, the files you tick, and one place for the actions.',
      'Bypass says what it actually holds, and a pressed Allow can still be denied.',
      'After Edit and resend the header names the open chat, and the terminal has a Back to chat control.',
      'Safe requests no longer run by themselves when you are not looking.',
      'The dark app now reads as sidebar, page and cards instead of one flat slab.',
      'Fewer edges and no decoration: one card, one shadow recipe, still loaders.',
      'Esc only closes things, Stop stops at once, and the chat and message box behave as they say.',
      'You can edit a message and resend it, a failed chat has one card, and New chat starts in the project you were last in.',
      'Answered cards stay put, number keys act on the card you selected, Review opens a diff with content.',
      'One confirm to open a pull request, one send to the agent, and every approval is written into the chat.',
      'The iPhone app keeps an Allow after you leave the chat, and shows the risk word.',
      'The phone\'s Allow now lives in shared rules both apps can call.',
      'A phone can no longer turn on Bypass, and Tailscale\'s public link is refused.',
      'The iPhone chat shows a live line, a desktop-style turn-end card, and a Mac update screen that names the Mac.',
      'The iPhone app opens on the waiting chat and uses the system navigation bar.',
      'The phone web app drops coloured edges, extra weights and looping marks.',
      'On the phone web app, Allow stays armed after you leave the chat, and the Inbox can allow every low-risk request at once.',
      'The phone web chat matches the desktop\'s composer, turn-end card and pages.',
      'Small fixes.',
      'Small fixes.',
      'The phone app tests are fixed and now run when shared wording changes.',
      'Opening a chat in its terminal no longer depends on the terminal view being loaded beside the chat actions.',
    ],
    improved: [
      'Your message in a chat is now a bubble on the right, so you can see where each of your turns starts. The reply stays plain text on the left.',
      'Home, every Settings page and dialogs now have a real title size, so each screen has a clear top and sections are easy to pick out.',
      'When a chat\'s CLI cannot be changed, it shows a small lock instead of faded text.',
      'The model label reads "Default model" so it is clear that it is the model.',
      'Project tabs appear only when two or more projects are open; with one project its name sits before the chat title. Tab close and menu buttons show on hover, and a waiting chat shows a dot instead of a count.',
      'Search, Open a project as a tab, the tiles view, the window menu and the keep-awake note moved into the header\'s more menu. The shortcuts (including ⌘K) are unchanged.',
      'Chat | CLI is now a small icon toggle.',
      'The Bypass question is asked once. Your choice stays in Settings, Trust, New chats start in.',
      'The Not set up line moved to the CLI picker and Settings, Accounts.',
      'A started chat no longer shows a locked CLI chip; the header names the CLI.',
      'The extra New chat label under the message box is gone.',
      'Every approval has a plain risk word (Low risk, Medium risk, High risk) next to what it will do.',
      'Allow is always the right-hand button and Deny sits left of it, for every kind of request. Allow once is now just Allow, and Deny and tell Claude why is now Deny with a note.',
      'The card says when your typed message will be sent after you answer.',
      'The Board page is gone: its name now opens the Inbox. Home\'s Recent chats list is gone too; the sidebar already lists your chats.',
      'Every sidebar row (chats, projects, Needs you, put-away, view all) is the same row, with the same hover, selected and focus look.',
      'Inbox rows and cards line up the same way: one title column, one right edge for times, one place for the Stop and More actions.',
      'In a narrow window the sidebar is a little wider and keeps more of each chat title, and a long branch name ends in an ellipsis instead of being cut.',
      'The update download shows as a meter, and small text buttons across the shell, the key guide and start-failure screens are the standard size.',
      'Settings is now ten entries (General, Notifications, Appearance, Keyboard, Accounts & CLIs, Connections, Phone, Rules & memory, Trust, Data) and one closed Advanced group (Labs, Diagnostics, About). The sub-tabs are gone.',
      'Each setting now sits next to its label in a 760-wide column, with one line of help. A value you changed shows a dot, and a reset icon appears when you point at the row.',
      'Appearance is the first page built this way. Esc, Command-W and Back leave Settings for where you came from.',
      'Usage and Time open Activity (the icon left of the gear, or Command-Shift-Y), and the Archive is now a tab of Projects.',
      'General, Notifications, Keyboard, Data, Labs and About now use the same rows as Appearance: the label on the left, the control on the right, one line of help, and a longer explanation behind More.',
      'Notifications now holds every alert in one place: this Mac, Watch alerts, Spend alerts, Email and each paired phone\'s alerts. Chat titles, recap and the chat-list rows moved to General and Appearance; the Esc and Vim keys moved to Keyboard.',
      'Data gains Archive rules and Recorded activity. Labs is one line per feature. About is split into Version and updates, Install previous version, Links, Licence and Third-party notices.',
      'Accounts & CLIs shows one card per CLI with its accounts inside, a Detect all button, and a menu on each card for Detect, Set path, Forget remembered choices and Read plan usage. Kimi and OpenCode have an on/off switch under More CLIs.',
      'Trust lists the eleven Bypass kinds in three groups (money and secrets, can\'t undo, reaches outside). Nothing about what Trust does has changed, and every default is the same. Reset all to Tell me now asks first and says what changes.',
      'Connections, Phone and Rules & memory use the same rows as the rest of Settings, one line of help each. Rules & memory is one page with one table for shared instructions.',
      'Diagnostics gains Mac permissions, Tools PATH and Rebuild indexes, and its time and usage cards are gone.',
      'Settings > Usage, the Activity panel and the time view are now this one page; the limits popover has an Open Activity row.',
      'Add project opens a window with the folder picker and the folders found on this Mac. The Archive now lives in the Archived tab.',
      'Lock files and build output fold to one row; binary and very large files say so instead of showing a diff.',
      'Keys in the changes: ] and [ for the next and previous piece, A and X to accept or revert it, C to comment, ⌘↵ to send.',
      'Every confirmation here is the approval card: Low is one press, Medium shows the whole command and asks again, High is Review then hold.',
      'If your own Codex has allow rules (~/.codex/rules) or MCP tools set up, IDX refuses every Codex mode that can write and says why, because those could act without asking you.',
      'Codex reports no cost, so IDX shows Not reported instead of $0 and leaves it out of totals.',
      'The dark theme\'s surfaces (sidebar, page, cards, menus, your message) step apart more clearly, and borders are easier to see.',
      'The highlighted row in a menu is now visible in the light theme, and selected rows and tabs use one soft fill everywhere.',
      'Red, amber and green are re-tuned so text in them is easier to read; the idle dot in light is darker; section titles are 17 px.',
      'Bypass, the mode that never asks, is now red with a shield-alert icon and the word "Bypass" in the message box chip, the mode menu, chat options, the chat and project rows in the sidebar, Settings and the phone apps. It was amber (the "Needs you" colour) in some places and grey in others.',
      'Every mode now shows how much it runs on its own as four small bars (Plan only none, Ask first one, Accept edits two, Auto three, Bypass four); Auto has its own half-shield icon and the tag "Approves on its own".',
      'The line above the message box in Bypass is red with its icon. The chat options row for a nearly full context window now says "Near limit" or "Limit reached".',
      'A chat that needs you wears the same amber mark in the sidebar, the pinned Needs you group, the header, the palette and the project row, whether it waits for an approval, a question or a plan.',
      'A failed chat is red with its cross and the word; Working has no colour (a turning loader); Done is green.',
      'Warnings that need nothing from you are plain grey with a triangle and a word, errors are red with an icon, usage and context meters turn amber with "Near limit" and red with "Limit reached".',
      'CLI logos are single-colour by default so they no longer look like a status; Settings > Appearance still offers their company colours.',
      'Answers, your messages and the message box now share one reading size, so you write at the size you read.',
      'Headings inside an answer step down from large to small instead of all looking like body text, and tables in answers use the same face with figures that line up.',
      'Section labels, card titles and code now look the same everywhere instead of being set by hand in a dozen ways.',
      'Compact display size no longer shrinks small text under 12 px.',
      'Phone: one weight for each title, regular row titles with bold only for unread chats, figures that line up, and titles that shrink to fit no longer go below 14.5 pt.',
      'Inline code in a reply is a faint tint instead of a black box, and opened step output is a padded panel instead of a black band edge to edge.',
      'Menus, dialogs, tooltips and the composer pop-ups now sit clearly above the page in dark as well as light, and the dark tooltip is no longer the brightest thing on screen.',
      'Buttons, fields, switches, checkboxes and segmented controls share one set of looks for hover, pressed, keyboard focus, selected and disabled, with one focus ring that shows on every surface.',
      'An empty message box now shows a Send button that looks disabled, and the picked option of a segmented control is a soft fill instead of a bright pill.',
      'One set of corner sizes: danger dialogs have rounded corners like every other dialog, and cards, menus and the message box share one radius.',
      'Sidebar rows line up: icons share one column, labels start at the same place, and every time ends on the same edge. A chat that waits on you shows its status word only in the pinned Needs you group.',
      'The sidebar toggle and Back and Forward now sit at the top of the sidebar beside the window buttons, and the account\'s usage moved to the sidebar footer next to Settings.',
      'A chat in Auto or Bypass shows its mode in the header. The header drops its separate timer while a chat works, shows the CLI as plain text, and draws its line only while the chat is scrolled.',
      'The active project tab is a soft fill without an underline, and a small window gets a narrower sidebar.',
      'Settings: one \'Reset a CLI…\' button replaces the row of seven CLI buttons, and the page reset reads \'Reset this page\'.',
      'Replies now have one gap between turns and a smaller one inside a turn. Empty rows no longer add space, and the live line sits right under the turn.',
      'Tables read lighter (one outline, thin rules, numbers aligned right), steps open smoothly with the output lined up under the label, and long diffs fold.',
      'Send and Stop are one round button in the same place, so the attach button no longer shifts when a turn starts or ends.',
      'The message box slides to the bottom when you send the first message of a new chat, and the transcript fades into it instead of being cut.',
      'The last answer keeps Copy and Retry visible; the live line says "quiet 40s" only after 30 seconds without output.',
      'The search palette (⌘K) no longer dims the window, lines its labels up, drops the repeated CLI marks and the double counts, and fades rows at its edge.',
      'The side panel opens on Changes when the last turn edited files, otherwise on the tab you used last, and floats over the chat with a dimmed backdrop when the window is too narrow to dock it.',
      'Empty panels say what is missing and offer a next step, and the panel leaves with a short fade instead of a cut.',
      'A new chat starts with one line: what should we work on, in the project or today.',
      'The approval card has equal padding all round, a card fill with a rail that follows its corner, and quiet secondary actions. Copy is a small icon at the end of the command, and a high-risk review shows red only on the consequence and the Hold button.',
      'A question no longer offers Deny: you answer it or skip it with a note, and the note box names the chat\'s own CLI.',
      'The Inbox has three columns that start on one line. Working rows show what the chat is doing and a short elapsed time, Done rows are quiet (Review appears on hover or while a result is unread), and a long command is cut in the middle with the whole text on hover.',
      'An empty Inbox says what it means and offers one next step: start a chat, open Projects, or add a project.',
      'An answered row fades and the rows below slide up; a row that just moved shows a thin bar for a moment instead of looking disabled.',
      'The right panel and the sidebar slide in and out, and the chat moves with them instead of jumping, in one set of timings.',
      'Switches, tabs, links, the search box and the panel button now show hover, pressed and selected, and every focus ring is complete.',
      'Changing the theme fades instead of flipping, the window opens in your chosen theme\'s colour, and the first screen has the sidebar\'s real width so nothing shifts when the app appears.',
      'With reduced motion on, nothing travels or scales; only short fades remain.',
      'A chat in Bypass shows a red band with its whole warning (it no longer cuts off) and a red edge on the message box.',
      'In a narrow window the side panel now covers the whole chat column instead of leaving half-hidden text beside it.',
      'In the Inbox, an answered card keeps the project and chat name beside Allowed or Denied, finished chats get a green dot, and a working row no longer repeats its time.',
      'On the new chat screen the heading and project row sit above the message box again, and the one-time Bypass offer is a quiet line under it.',
      'The empty Inbox is larger on a big screen, and the model menu is wider.',
      'Pressing Escape while a chat is working sends every queued message together. An open menu or dialog still closes first. With nothing queued, Escape stops the turn only when Stop with a single Esc is on.',
      'In Changes, files edited outside this chat sit in a collapsed group.',
      'A chat waiting on a plain reply can be answered from its Inbox card.',
      'The Inbox counts failures apart from chats that need an OK or an answer.',
      'A high-risk request that arrives while you type shows a small notice and leaves what you are typing where it is.',
      'A chat that waits on you is listed once, in the Needs you group, and returns to its place when answered.',
      'A new chat appears at the top of its project. A click on a project line shows or hides its chats.',
      'Sidebar rows show only a mark and a title; the age appears on hover. The Failed word and the waiting count on project lines are gone.',
      'The chat header shows only a status pill when the chat needs you, fails or hits a limit. Model, mode, links and branch appear when you point at it. The second spinner is gone.',
      'A long branch name is cut in the middle with the full name on hover.',
      'Under 1100 px wide the sidebar folds away behind its toggle instead of cutting titles to a few letters.',
      'Under 1100 px the sidebar is a narrow icon rail instead of disappearing: the navigation icons, the Needs you count, one mark per project and Settings, each with a tooltip. The top button or the sidebar key opens the full sidebar over the page.',
      'The chat header shows the title (cut with ... and the full title on hover), the CLI and, when the chat needs you, failed or at its limit, one status pill. Everything else is in the one ... menu, which now holds chat actions only. The pull request, ticket, branch name, conflicts, phone link and to-do list are rows in it.',
      'One meaning, one sign: amber triangle for Needs you (every risk, question and plan), gauge for a plan limit, red cross for failed. Project rows and the Needs you group no longer repeat the triangle or the count; the Inbox row carries the one count.',
      'The sidebar footer shows an account only when its limit is known; "Personal unavailable" is gone.',
      'Archive and Stop are the row verbs (Archive chat and Stop chat were longer names for them).',
      'Chat walking (Option-Command-Up and Down) visits every chat in the order shown, Needs you group first.',
      'Resize the sidebar with Control-Command-Left and Right and the right panel with Control-Command-Shift-Left and Right; listed in Settings > Keyboard.',
      'Approval cards are about half the height: no coloured edge, no "Needs you" word and no tinted box. The only red on a High risk card is its risk chip, and Deny with a note and Always allow appear when you point at the card.',
      'The Inbox is one column: waiting requests first, then working chats, then what finished today. Only one card has a filled Allow, and the project name is shown only when requests come from more than one project.',
      'A working chat that has been silent for five minutes says "No output 5m" in plain ink, not amber.',
      'The commit and pull request confirms are the sheet\'s own footer instead of a card inside a card. A file with a possible secret is marked on its row.',
      'The turn-end card hides a zero count (no red "−0"), lines up its counts with its buttons, and calls the first action "Discard changes" so it is not confused with Undo commit.',
      'The mode menu is one line per mode. The longer line shows on hover. Approve for me stays in Trust.',
      'A user message has one … menu for Edit and resend and Rewind.',
      'Open in terminal is a chat action and opens the right-hand panel.',
      'In the dark theme a transcript card is a fill with no border.',
      'An Inbox request is a title and one line of what it asks, with Deny and Allow on that line. The reason and the full command open when you expand the card.',
      'A chat that failed sits in its own Failed list. The failure sentence is plain ink, and the Failed chip carries the red.',
      'A reply waiting in the Inbox no longer repeats Needs you under the title. The field says Reply… and has a Send button.',
      'Settings sits in a 720 px column just to the right of its list, and the search field does not take a focus ring until you press Tab.',
      'Projects is a table on the page, with one mark per row. Activity hides an empty time card and names paused chats as links.',
      'The changes toolbar keeps Wrap and Whitespace in its menu, and a narrow panel\'s Chat tab says when a reply is still running.',
      'Esc never sends a queued message and never cuts a running turn. The Stop button, the palette and the Stop Turn shortcut stop at once, with no question. Settings > Keyboard > "Stop with a single Esc" still lets Esc stop, but only when nothing is open and nothing is queued. Ctrl+Enter on an empty box sends the queue now.',
      'A "!" starts shell mode only when you type it first. Pasted text that starts with "!" stays text. In a chat that has not started, Enter on a command says why under the box and offers "Send as message".',
      'The "Where this chat stands" card belongs to its own chat and cannot show up in another one.',
      'Files you attach show as file chips in the message you sent, not as the full path.',
      'The Rewind panel scrolls inside the window so its buttons stay reachable, and shows only the choices that work, with the reason said once.',
      'CLIs that are not set up are listed in their own group in the CLI menu; picking one opens its setup instead of doing nothing.',
      'Hover a message you sent and choose the pencil to edit it where it is. Enter resends it in a new chat started from that message; Esc cancels. The chat you edited keeps its answer and everything after it.',
      'A chat that stopped with an error shows one card. When the CLI no longer has the conversation, the card offers "Start fresh with notes" instead of a Retry that fails the same way. The title is not repeated in the reason.',
      'A chat that waits on a reply in plain words shows a "Reply to go ahead" card with Go ahead and Not now.',
      'On the New chat page, the project you were last in is preselected under "In:"; No project is used only when there is none or you choose it. A first message goes to that project.',
      'Approval commands no longer carry tag chips; only a step that deletes or can spend money has one red mark.',
      'The model menu shows its sort tabs only when there are enough models to sort, and the image chip keeps its remove button inside its frame.',
      'Opening a pull request in a private repository takes one press: the sheet shows the exact push and gh commands, and its button runs them. A public repository still asks for Review and a hold.',
      'Failing checks and the review comments you have not sent go to the agent in one message, and the button says so. While a fix is still running it says "Fix running…".',
      'Every approval you give or deny, from your Mac or your phone, is a quiet line in the chat with the command, who, where and when, and it stays after a reload.',
      'Deny with a note shows one Deny, the one that sends your note. Revert file appears once per file.',
    ],
    fixed: [
      'A Gemini chat no longer shows Claude in the message box. The box names the CLI the chat really runs on.',
      'The CLI, model and permission labels under the message box are easier to read in light and dark.',
      'The Copy and Diagnostics buttons on a stopped chat were always hidden; they are now visible.',
      'A failed chat with no stored error text still gets the card.',
      'A chat waiting for your go-ahead was drawn as idle in the sidebar and on Home. It now shows Needs you everywhere.',
      'The many small Reset buttons are gone: a row you changed shows a dot, and a reset icon with Undo appears when you point at it.',
      'The pull request sheet no longer defaults to main when your repository merges into another branch such as dev: it picks the remote branch your branch is closest to, and the base stays an editable field.',
      'Untracked files in the Commit sheet no longer carry "Not reviewed (1 change)"; the tag shows only on tracked files this chat changed.',
      'Checks are watched at a slow rate after they all finish while the pull request is open, so one that passes and then fails is shown and the notification still fires once per commit.',
      'Sending the first message of a new chat slid the message box down, pulled it back up and docked it a second time. It now slides to the bottom once, from where it was.',
      'Text typed while the first message was starting the chat disappeared from the box. It now stays in the box and sends.',
      'A chat stopped at its plan limit no longer says Done in the header.',
      'Renaming a chat from the header gives focus back to where it was.',
      'Esc no longer sends a queued message and cuts the running turn. Send now is Control-Enter.',
      'Going to the Inbox, Projects or Activity with their keys moves focus into the page.',
      'The sidebar and panel resize handles no longer take an invisible Tab stop.',
      'The archive message names the real place, and chat titles keep underscores such as is_sorted.',
      'Switching chats no longer leaves another chat\'s recap, go-ahead question or permission on screen.',
      'Edit and resend keeps the open chat\'s title and links the source as From, without renaming the source.',
      'A new chat treats a leading ! as text.',
      'Stop chat stops at once, the same as the message-box Stop.',
      'A retry failure toast stays with the chat it belongs to.',
      'The live line says Writing · 1m 25s, and adds quiet only after 30 seconds without repeating the time.',
      'Answering an Inbox card from the keyboard keeps that card in place for the same settle time as a click, then moves the selection to the next card. The next card is not armed until you move onto it with the arrow keys.',
      'In the Inbox an answered card keeps the height it had and its place while the pointer is in the list, so the next card no longer slides under your click.',
      'In the Inbox the arrow keys select a card and 1, 2 and 3 answer that card, even when focus was on another button of the page; the key hints show on the selected card.',
      'Review opens "Since last commit" with its files, and says why, when the turn has no line-by-line view. A file that is new only offers Delete file, not a per-change Revert that failed.',
      'Accept now stages a change: the turn-end card counts what you accepted and the commit sheet starts from those files. After a partial commit the card marks the committed files and says how many were not committed.',
      'The button that remembers an answer for this chat now says so on the button. The pull request description no longer opens by repeating its title.',
      'The iPhone app\'s "Send again?" test now expects the current wording, so it no longer fails for everyone.',
    ],
    removed: [
      'The Watch list in the sidebar, the approvals column beside chat columns and the Needs you button in a column header: the pinned list, the header count and the Inbox carry their job.',
    ],
    behind: [
      'Checks that only judge how the app looks or is worded now run in their own job and no longer block a merge or a release.',
      'Chat rows are one line with a small status mark and word (Needs you, Working, Failed, Done); idle chats have no mark. The CLI logo shows only when it differs from your default. The windows tip card, the keyboard icon and the empty band above New chat are gone (shortcuts still open with their key and from the palette).',
      'A shared kit contract and eleven new building blocks (card, row, notice, chip, meter, table, field, textarea, select, search field, popover), with three guards that stop hand-built controls from growing.',
      'The chat, message box, approval, review and ship screens use the shared button, select, text box, card, meter and popover instead of hand-made copies. Approval buttons, order, risk levels and timings are unchanged and now have a test that locks them.',
      'Buttons, links, fold toggles, filters, tables, cards and usage bars on these pages come from one set of parts, so they look and behave the same on every screen.',
      'Activity filters are pickers with keyboard type-ahead; the Projects tabs, the usage bars and the plan limit cards are redrawn from the shared parts. Nothing you stored changed.',
      'Every button, field, row, card, chip, notice, sheet and empty state on the phone web app now comes from one kit, so the same control looks and behaves the same everywhere. Two words now match the iPhone app: a stopped chat says Failed and a working group says Working.',
      'Back, Allow, Deny, Undo, Show more and Copy now share one button family and one pressed look; the Stop and Turn on Bypass buttons are now solid red.',
      'Rows share one height, one pressed colour and one chevron; the Appearance choices are drawn rows with a check.',
      'Chips are 32 pt tall with a 44 pt tap area; the pull request chip shows in Done rows.',
      'Three screens nobody could open (Activity, Search and a Coming soon page) are removed; the Inbox and chat still work with the lab switches off.',
      'These screens draw their buttons, text boxes, pickers, cards and rows from one set of parts, so they look and behave the same as everywhere else. The rewind panel now opens as a floating panel that closes when you click outside it. The shared set also gains a radio with a named group (arrow keys move and choose) and every earlier addition is documented. Nothing you stored changed.',
      'A tab can now carry its own close button. Delete, Backspace or the platform close key closes the tab you are on, and focus moves to the next one. The checklist bar stays ink instead of turning amber or red when it fills up. Rewind\'s prompt list and restore choices, and the picture and sub-agent chips in Details, are the shared parts. Nothing you stored changed.',
      'The token count on a running sub-agent is the shared hover text again, and the Open file button keeps its name. Nothing you stored changed.',
      'The usage bar, the usage strip, Open and sub-agent chips, details tabs and project tabs show their extra hover text in the shared tooltip. A details tab you have kept no longer repeats its name on hover. A special file in the file tree still uses the browser tooltip, because that row sits in a long list. Nothing you stored changed.',
      'The approval card\'s frame is its own component now (CardFrame), shared by the approval card and these confirmations. The chat no longer polls GitHub; it reads the host\'s pr event.',
      'Pull requests into dev that change the renderer now run its tests in four parallel parts, so the quick check finishes in minutes instead of a quarter of an hour.',
      'New colour tokens (danger, attn, ok, focus, overlay fills) and a meaning map with tests; the old names stay as aliases until the later colour lanes move the screens over.',
      'One mode scale in the shared config (step per mode, `modeTone`), one set of colour classes (`ui/ModeGlyph`), a header `ModeChip` ready for the header lane to mount, and tests that render every mode in every place.',
      'Removed the blue question square, the teal plan diamond, the info blue and the Working hue (tokens and components); new tests render every state in every place and check the token and the icon.',
      'Type roles are defined once in the tokens and used through utilities (page-title, section-title, card-title, type-read, type-ui, type-meta, type-caption, type-code, type-stat); the phone roles are in the tokens too.',
      'New check (typeGuard.test.ts) fails on a heading with no title utility, a size off the scale, a hand-set line height or hand-spelled code, and on phone or native weights and sizes off the roles. It starts with today\'s exceptions listed and can only shrink.',
      'The quick check for pull requests into dev no longer fails on a desktop notices test: it now tests before it builds, like the full check.',
      'Tokens: radius scale (4, 6, 8, 12, 16, full), 2 px focus offset, 32 px fields, 16 px key hints, pressed primary colour; the stylesheet no longer paints every pre and code black or removes shadows in dark.',
      'New checks: spacing and radius lint, icon and focus-ring lint, hover layout-shift check (warnings until every polish lane has merged).',
      'Hover actions on sidebar rows no longer overlap the row button, long worktree ids are cut in the middle, and the old Weekly and cache chips moved into the header meter\'s hover text.',
      'The release-check scripts find the approval card and Inbox controls by test id instead of their old button text.',
      'Phone Inbox shows every waiting request, most urgent first; a chat docks its request above the message box; a running chat has a live line with its steps; diffs have line numbers and scroll sideways; usage has a Back button; CLI marks are one colour.',
      'A sidebar row no longer lets the pull request and branch chips cover its title: the state word, then the pull request number, step aside first, and the branch is in the header and on hover.',
      'Finished chats show a green check, a chat that needs you shows the amber triangle whatever the risk (red is only for failed), and the header lists each fact once.',
      'The sidebar footer no longer clips the account name, and the project tabs no longer leave a wide empty end or a lone letter when the window is narrow.',
      'The turn-end card keeps its status line whole, shows Undo commit and Re-run failed as buttons beside the main action, and marks Review as the main action.',
      'The commit and pull request sheets use one surface, drawn radio buttons and select, equal field heights, and say a missing ticket key once.',
      'The third Send failure to agent says both the tries so far and the one being asked about; a sent fix shows as one line in the chat.',
      'The Changes view remembers folded files per chat, shows the size of binary and very large files, explains why a change cannot be reverted, and has one undo for a revert.',
      'Settings is a wider column with one field width for figures, a quieter search box, clearer Off, On and Bypass choices, and a mark on every CLI card.',
      'Activity is one centred column of cards; the daily chart shows turns when no cost is reported, and days before recording began are one note instead of stripes.',
      'Chats a limit paused are now labelled "Likely paused", with the reason on hover, because no CLI reports them.',
      'Past chats from Cursor say "Folder not recorded" and "start not recorded" where the CLI saved nothing.',
      'Pull-request checks for the chat you are looking at are read every 10 seconds while they run. Only that chat uses the faster read. Every other open pull request is read every 3 minutes.',
      'Pressing Allow on a low-risk request, or Allow all safe, still waits 5 seconds so you can undo it. Leaving the card, opening another chat, or the window losing focus no longer drops that press.',
      'While those 5 seconds run, a quiet notice stays up wherever you are: Undo, or Run now. It does not take focus.',
      'The press is dropped, and nothing is sent, only when that request is gone or changed, the chat is stopped or archived, the connection drops, or the app is closing. The card says which.',
      'The New chat screen is a centred heading over the box; the one-time Bypass offer is gone from it (the choice stays in Settings, Trust).',
      'Pressing Escape to close a menu no longer opens Rewind, and Rewind opens above the message box instead of over it.',
      'The limit banner, the stopped-agent card and the turn summary say less: one title, one main action, no red bar, no "−0".',
      'Settings keeps its 760 column. Search matches are listed in the main pane. "More" is an info mark that shows on hover, and paths and variable names sit behind Details.',
      'Accounts has one Add account, one Sign in per account and no repeated strip of accounts.',
      'Activity is one 960 column: Limits, Time, Cost, Scheduled. Empty cards are not drawn, and Time shows four numbers with the breakdowns behind Details.',
      'Projects shows the path with its last folder kept, row actions have a place of their own, and empty tabs are one centred message.',
      'From 1200 px wide the panel sits beside the chat and pushes it; narrower, it takes the chat\'s place with a Chat button to go back. It no longer floats over the answer and the message box.',
      'The Changes tab in a chat with no changes shows its empty state instead of folding the whole panel into a thin strip. A file clicked in an answer opens in Files, selected.',
      'First launch lists only the CLIs you have; the rest wait behind Add another CLI with a Copy button that says Copied in place. The Mac permissions offer is a notice after your first chat, not a window over it.',
      'The switcher (Cmd+P) is titled for what it does and lists the project in front first.',
      'The sidebar is two Tab stops. Arrow keys, Home and End move through chat rows. The right arrow and Shift+F10 reach row actions. F6 lands on the selected chat.',
      'Show all expands the list in place. A long list is virtualised.',
      'Bypass is a red shield. A plan limit is said once, in the footer and the header, not as a dot on every row.',
      'Failures are counted apart from chats that need you.',
      'A collapsed header keeps the toggle, the title, the CLI, one status, the more menu and the panel. New chat lives in that menu.',
      'Chat menus keep Rename, Pin, Archive and one window action on top. The rest sit under More.',
      'When a chat is not a git repository and the turn copy is gone, Changes shows that card\'s files with one reason in every scope, and the Read only strip is gone.',
      'A commit message counts the ticked files. A zero diff side is hidden. Files that are not from this chat stay in a collapsed group.',
      'Pull-request checks are read every 5 seconds while they run. Re-run and Send failure live on the turn card, and the ship sheet names the remote as owner/repo with the commands behind Show commands.',
      'With nothing held, Bypass says it runs everything without asking, including publishing, spending, force-pushing main and deleting outside the project. The sentence follows the live held list.',
      'Deny during the five-second Allow window cancels that Allow. Nothing allowed is sent.',
      'One Undo shows at a time. The same action is Run now. A result line leaves after a few seconds.',
      'Edit and resend names the new chat from the resent prompt. The header uses the same title as the selected row. From stays once, on the rewind line in the transcript.',
      'The chat-column terminal keeps a Back to chat button at the top (⌘⇧.). The header drops the search icon and does not show the terminal switch beside a status pill.',
      'A low-risk request in a chat you did not have open (or while you were in the Inbox) was allowed at once, even with "If I don\'t answer" set to Never. Now nothing is answered without your press unless you chose a rule for it.',
      '"If I don\'t answer" now starts at Never. A number you picked before is kept and now waits that long whoever is looking.',
      'The 5-second Undo after Allow stops, sending nothing, when you leave the card, switch chats, the window loses focus or the request changes. The same goes for Allow all safe.',
      'An answer IDX gives by a rule you chose says so in the chat: your "If I don\'t answer" setting, the past chats tool, or another chat acting for you.',
      'Dark surfaces step apart: sidebar, page, cards and menus each sit a clear but calm step from the next, and the grain that muddied the sidebar is gone.',
      'Hover and selected rows are quieter, controls come in two heights (28 and 32), chips are 20, and coloured left rails are a clean 3 px edge.',
      'Menus from the message box open above its edge, toasts float above the message box, the search box shows its focus ring only for keyboard use, and the search palette marks what matched.',
      'Approval and Inbox cards lose their coloured left bar; the risk chip carries the colour. Dark cards are a fill step with no border.',
      'Corners come in four sizes (6, 8, 12, 16), floating layers share one shadow, and a card title is 14.',
      'Running chats in the list no longer pulse; hover and selected states are plain fills.',
      'Allow uses the shared pending-allow store, so leaving the chat no longer cancels it. The risk word is on the card, Deny stays on the left, and a high-risk hold is an ink button that VoiceOver cannot skip.',
      'A low-risk Allow stays armed after you leave the chat, and is not sent if you undo, lose the Mac, or close the app. Button order, undo words, question answers, deny notes, the usage line and the outbox are shared functions.',
      'A request that comes in through Tailscale Funnel is refused. Over Tailscale Serve, the request has to be from this Mac\'s own Tailscale login. A web sign-in that has been idle for 30 days is refused. Switching a chat into Bypass from a phone is refused until that can be confirmed on the phone; switching to a stricter mode still works.',
      'Questions stay on the approval card. A running chat shows the current step and how long it has run. The turn-end card can re-run failed checks and send the failure to the agent. Usage is a Settings row and says how much is used. Messages typed while the Mac is away stay queued after you leave the chat.',
      'A single request opens that chat. idx://chat links do the same. Icons are SF Symbols, sheets hug their content, and an older Mac is named as the side to update without blocking chats you can already read.',
      'Approval cards and sheets no longer paint a coloured border or rail. Hold to allow is an ink button. One animation remains, on the live line. Type is 400 and 600.',
      'The undo countdown stays on screen until it sends or you undo it. Deny can carry a note. An empty Inbox has no second New chat button. Medium risk still asks twice.',
      'The message box shows the model, the mode and Send. A finished turn is one card with the files, one checks line, Review, Re-run failed checks and Send failure to agent. Usage hides accounts that report nothing and says how much is used.',
      'The quick check for pull requests into dev now also runs the tests in other packages that scan the changed package, such as the check that finds hard-coded numbers in host code.',
      'Development and the release packaging scripts can load the shared settings file again. A relative import in that file had stopped plain Node from starting them.',
      'The chat-terminal lookup used by actions now lives apart from the terminal view, so a test setup that reaches the actions does not mount the real terminal before the view is ready.',
    ],
    switches: [
      'Codex as an agent',
    ],
  },
  {
    version: '0.1.81', date: '2026-11-09',
    headlines: [
      'Details no longer breaks into "This panel hit a problem" when the chat in front closes or changes while the panel is open.',
    ],
    fixed: [
      'Details no longer breaks into "This panel hit a problem" when the chat in front closes or changes while the panel is open.',
      'Registering a phone for alerts still matches the token shape the host expects.',
    ],
    behind: [
      'The approval-card check waits until its test CLIs have exited before it looks for leftovers.',
      'The approvals check sets "away" through the app\'s own presence reporter, so the app\'s regular presence update no longer undoes it.',
      'The pre-tag release check starts its suite runner correctly and runs three live suites at a time, like the release regression.',
    ],
  },
  {
    version: '0.1.80', date: '2026-11-08',
    headlines: [
      'A chat you are working in can get a short title, a two or three line description and a few topic tags. Settings, Chats, Smart titles stays off until you pick a local model or Gemini Flash. A name you typed is kept. Search and the command menu find the description and the tags.',
    ],
    fixed: [
      'A deploy you told Bypass to stop asking about still runs with no card, and a folder named in a chat still opens in Finder, even when the Mac is busy.',
      'Open diff on a finished turn, and the search field in the command palette, are full-height targets and stay easy to press.',
    ],
    behind: [
      'The details check waits until the narrow drawer is on screen, and a release check runs three live suites at a time.',
    ],
  },
  {
    version: '0.1.79', date: '2026-11-08',
    headlines: [
      'The page is cooler and reading type is larger',
      'A board shows every chat that is working or waiting',
    ],
    new: [
      'The phone app can be built for Android. Pairing still uses the code on your Mac. Android alerts can be registered and are not delivered yet.',
      'Browser chat can be turned on in Settings, under Labs. It is off until you turn it on. Pair the browser like the phone, then open the desktop page on that address.',
      'On the phone web app, a message typed while the Mac is away waits on the phone and sends when the Mac is back, including after a reload.',
      'Sharing text to the phone opens New chat with that text already filled in.',
      'The message box can take dictation where the browser allows it.',
      'Inbox shows one quiet line for how many chats need you and how many are running.',
      'Usage is in Settings. The phone tabs are Inbox and Projects.',
      'Tool steps in a chat fold into one row. A failed step stays open.',
      'When something needs you, Inbox shows that one request first. The rest stay behind one button. The connected-Mac card steps aside until the queue is clear.',
      'A chat you have scrolled up offers Latest. Dictate stops if you tap the mic again.',
      'A request that needs you leads with what it asks, and the chat name sits under that. The iPhone inbox shows one request at a time, the same way as the phone web app. Section titles are sentence case.',
      'An empty Projects list offers New project. An empty Done list stays hidden while something still needs you, and also when nothing is running. A phone that cannot turn alerts on yet is told in a notice, not an error.',
      'Usage leads with the fullest window. A chat that is offline does not also show a second offline banner.',
      'The command on a needs-you card sits on a raised surface instead of a black slab.',
      'New chat hides the model and the permission mode under How it runs. The message, the project, and the CLI stay in front.',
      'On Inbox or Projects, the N key starts a new chat when you are not typing in a field.',
      'While Inbox loads, the first placeholder is a card and the rest are list rows. Settings shows the Mac as a status line. An answer in chat uses the full width of the column.',
      'Review on a serious request is the forward button. Red stays on the destructive confirm.',
      'A search with no match offers New chat. On the phone web app that chat starts with the words you searched.',
      'A serious request is marked with a left edge. The card is no longer outlined in red.',
      'The current phone tab is heavier than the other one.',
      'A chat that is still running shows its last line under the title, on the phone web app and on iPhone.',
      'While the Mac is connected, Inbox and Projects do not also show a connected-Mac card. The card stays when the phone is offline or unpaired.',
      'When nothing needs you, Inbox says that in one line, in the body colour. It does not also title an empty Needs you section, on the phone web app or on iPhone.',
      'A needs-you card shows the Mac\'s reason for the risk when that reason is not already the headline. The serious warning sits above the buttons.',
      'Alert kinds use a switch. The control is a pill, not a checkbox.',
      'Copy on a code block returns to Copy after a moment.',
      'The small line under a row (project, time, running) is muted. The title stays in the body colour. A status word on that line stays one step larger.',
      'Field labels and result headings are sentence case. They are no longer set in small capitals. iPhone section labels are not tracked out.',
      'The chat name under a needs-you card is a full-height tap target.',
      'One request is the whole inbox: no section title, no search field, and no count line above it. Send appears only when the message box has text.',
      'A short chat sits in the middle of the screen, on the composer. An empty Done list stays hidden. One running chat is the row itself. A quiet inbox offers New chat. A running chat says Working, not active. A serious card shows the Mac\'s reason once, with a left edge and no second High risk pill. The iPhone tab bar matches the phone web app: Inbox and Projects. Share-in and dictation are in the build and have not been captured on a device.',
      'On a wide window the inbox is a list and a letter. The decision sits with the letter. The phone keeps the card.',
      'The sidebar has a Board. It opens on the chats that are waiting. The selected chat shows what it is waiting on. J and K move, Return opens the chat, and H copies a brief for another CLI. Working, settled, and all chats are one key away. All groups chats as Waiting, Working, and Settled. The scopes are the header. The list is a reading column. On a wide window that column sits in the middle of the page. The time sits beside the title.',
      'A chat can search and read its own project\'s past chats and text files through the CLI tools, read-only, on this Mac. Turn it off under Settings, Connections.',
    ],
    improved: [
      'The window uses cool ink instead of warm grey. Answers and the message box are 16 px. A normal approval is a plain card; only a delete or a spend keeps a red edge. Deny-with-a-reason sits under the decision, and the waiting placeholder is one short line. The message box is flat. The composer keeps the account, the model, effort, the mode, and chat options. The chat title names which CLI it runs. The latest answer keeps its actions visible. A new chat says what it is above the field. The open sidebar row is a rail. Code blocks have a raised header strip. Home has one filled action. Phone lists use sentence-case headings and taller rows. Your messages sit on the left as a quote, not a bubble. The usage line stays hidden until a number exists. A short approval command is a line, not a black well. A short thread starts at the top and the lines sit closer. A work line has no rule under it. The model chip stays an icon until a model is chosen. A safe mode stays an icon. Always-allow is not a second filled button. A queued message uses a solid rule. A new chat names the project and says the reply stays there. A routine approval is a sentence, and deny-with-a-reason sits on the same row. The open chat does not repeat Needs you in the title. A short thread does not grow a prompt rail.',
      'Welcome lists Kimi, OpenCode and DeepSeek Harness next to the other tools, with a copy-only install line.',
      'The phone can start those same tools.',
      'A phone alert for a waiting chat says Needs you, the same words as the Mac.',
      'Web links open in your browser. The built-in browser is still one click away.',
      'The appearance setting is named Colour scheme.',
      'New chat and the project menu list Kimi with the other tools.',
      'A chat that needs you says Needs you on the phone, in email status, and on alert choices.',
      'Kimi, OpenCode and DeepSeek Harness are listed like the other tools. The offer switches are gone.',
      'Appearance offers System, Light, and Dark. A saved Balanced choice becomes Dark.',
      'A plan, an open question, a terminal chip, and a status hint say Needs you.',
      'Settings has eight sections. Chats is under General, Shortcuts under Appearance, and Labs and Diagnostics under About.',
      'A long settings explanation folds on a word. The usage footer stays empty until a number exists. Shortcuts in the sidebar is an icon.',
      'A settings row is one line. General keeps new chats, notifications, and links on the first screen. Chats is a link, not a stretched tab. Appearance fits on one screen. A missing CLI says Not installed, once per row.',
      'A settings explanation sits under the control, the full width of the row, up to two lines. A CLI that is simply not installed is quiet text. Colour scheme is one preview plus System, Light, and Dark. The Grok context-window note says the size and the public-API rate, and stops. The Tailscale download control says Get Tailscale. The Grok setup note fits on two lines and keeps the measured token counts. Colour scheme is three choices, each one its own preview, with a sidebar and a composer in that theme. Chat layout rows say why they exist. The project-tabs note names ⌘1 to ⌘9. Kimi, OpenCode and DeepSeek Harness use the same row name as the other tools. Chat width, detail level, background replies and long answers each say the choice in one line. Colour scheme sits in the display-size card as System, Light, or Dark, and this window is the preview. CLI marks are named Company colours, above chat layout. Phone access, pairing and an empty phone list are one card while access is off, without a second introduction. Bypass examples fit on two lines. A settings page with one companion is a full-width row. A tool that is not installed keeps Detect and hides the path field until you set one. Grok\'s model and setup rows appear only once Grok is installed. New chats say which tool and whether they open as chat or terminal.',
      'A missing tool offers Set a path and Detect. Not installed stays available to assistive tech. Bypass kinds at the default hide their examples until you change them. Colour scheme names the appearance System is using. An email address shows Save only after you change it. Pairing a phone, while access is off, is an outline button. An account chip hides billing and headroom until there is something to report. A failed account check says the short label on the status line and only the rest next to Retry.',
      'The message box says Message. A new chat says Write a message.',
      'Chat rows no longer say Ask first. The mode stays on the message box.',
      'Home recap lines are the words you sent, without a You asked label.',
      'The usage line stays hidden until a number exists.',
      'An empty chat hides the extra menu until you point at the title.',
      'A chat that already exists no longer repeats that it has no messages.',
      'Home sections are lists, and a count of zero is not shown.',
      'With no project open, the sidebar says one short line.',
      'Appearance offers System, Light and Dark. A saved Balanced choice becomes Dark.',
      'Chat options on the message box is an icon. The name stays on the button for assistive tech.',
      'Usage explains itself only when you open How these numbers are counted.',
      'An empty terminal is a new-terminal button at the top of the panel, not a poster.',
      'A stopped approval says Session stopped in one line. The longer resume explanation opens on demand.',
      'Usage share math opens on demand.',
      'Home stays a reading column on a wide window.',
      'On a wide window a running chat\'s letter says the project and the time. The open row is marked, and those rows have no chevron. The phone still uses the chevron.',
      'When the lists fail, Inbox says the failure and offers Try again. It does not also offer a new chat.',
      'Section labels on iPhone are sentence case, the same as the phone web app.',
      'On a wide window a running letter is the chat name, then a live line, then the thread. Until the thread loads, the letter shows the last line.',
      'Inbox search can be cleared. Appearance follows the arrow keys. On a wide chat the mode list is a card, and Escape closes it.',
      'Work in a chat sits in the page without a line under every group. A message you sent from this window no longer leaves a blank line under it. A message still waiting uses a quiet fill. A code block with no language says Code. Open and copy controls stay out of the way until you point at the row. A stopped chat is a card with a side rule, not a red wash. Jump to latest and the status list are solid, not glass. A workflow run no longer lists phase, agents, and cost as Unknown. Diagrams follow Dark or Light. A command you are asked to allow sits in the page, without its own scrollbar. The copy control on a command fold stays hidden until you point at it. An empty chat is two lines, with no icon. A finished run puts its time beside its name. A code block is one surface, with the language in the corner. A two-line edit reads as a sentence. A tool row names the file, then the folder. A turn that used the chat\'s own model does not repeat that name. A one-line command is a line, and Copy waits until you point at it. A tiny edit does not also print a count. A stopped chat does not repeat that it is stopped under a Resume button. A one-step request does not also say that it wants to run a command. Shortcut numbers stay hidden until you point at the request. An error offers Retry first. A restart does not repeat itself above a request that is still open.',
      'The message box and command palette are quieter',
      'Stop beside Send is an ink button on the Mac and on the phone. The confirm still asks before a turn ends.',
      'The message box keeps two chips, model and mode. Effort, CLI, and chat options are in the command palette.',
      'A chat of one turn keeps the box in the centre. The usage footer stays blank until a reading exists.',
      'Sidebar chat names wrap onto two lines. The command palette draws a hairline on the selected row.',
      'A queued message is a short chip, not a second bubble.',
      'Command palette shows how many results are on screen. The query is easier to read.',
      'Early and Billed sit in a quiet mark on the model chip. The context ring steps aside once the header meter is showing.',
      'On the phone, the chat header leads with what the chat is doing, then the model.',
      'Appearance is System, Light, or Dark',
      'Settings offers System, Light, and Dark. A saved Balanced choice becomes Dark.',
      'Usage bars stay inside the track. CLI read switches sit in one disclosure. A chat name in the usage table opens that chat.',
      'Empty usage and activity use the shared empty state. Home sections are lists, not boxed cards.',
      'Activity filters stay closed until you open them, and say On when a filter is set. Phone empty lists use the empty card. Escape dismisses a toast.',
      'The chat name stays visible when a usage or activity table scrolls sideways. A failed read uses the error colour.',
      'The usage bar stays hidden until a figure or a failed check exists. A reached plan limit stays a warning, not an error. A one-line notice reads as a sentence.',
      'Activity is six figures in one strip. A missing cost is a dash in the strip and in the day table, and the unpriced-turn note is printed once under the strip. A CLI with no plan limit is a line. Appearance leads with System, Light, and Dark. An empty Home is one sentence and one button.',
      'Appearance keeps replies, columns, and project tabs under More layout, so the first screen is the scheme, the marks, the size, and the chat width. Activity filters use the same chevron as the rest of Settings. An empty Home says a project is a folder. The usage breakdown does not repeat the week, and Activity says the scope only when imported sessions are in the count.',
      'Typing stays steady while a reply streams',
      'A long chat on the desktop and on the phone mounts only the latest rows until you show earlier ones. The phone message box stays still while a reply streams.',
      'The message box does not redraw on every token of a reply. Settings, archive, the chat list and tiles load when you open them.',
      'A burst of terminal output is drawn once, and a burst of file saves reloads the file list once.',
      'The transcript no longer fades the row you are reading into the header, and the header waits for a real context reading instead of a sentence.',
      'Show raw keeps the same tail window. The usage footer stays blank until a number exists. Clocks share one timer and stop while the window is hidden. The header clock starts at the latest prompt. The message box keeps one row of chips while a reply streams. A plain sentence skips the markdown parser. The prompt ticks stay quiet until you point at them. While the work fold is open, the thread does not repeat the running step. An approval countdown uses the shared clock.',
      'On iPhone, code and tool output wrap on the screen, a wide table is one record per row, and the thread stops above the message box.',
      'New chat names Agent, Model, Mode, Start from, and Project, and the list stops above Start.',
      'Pairing puts Scan the code in the thumb zone.',
      'Settings offers System, Light, and Dark, with a check on the one in use.',
      'A serious approval is a sentence in the error colour, and Review is the filled button.',
      'The phone tabs are Inbox and Projects, and the badge counts only what needs you.',
      'A working or settled chat shows what it last said. The open row names the branch, then a quiet Open chat on its own line. An error is the sentence in the error colour, without a second label.',
      'An approval is one card with a single side rail. Shortcut marks stay hidden until that card is focused.',
      'A queued message keeps its sentence. Edit and Cancel appear when you point at the line.',
      'The chat header meter is a name and a percent. While a request waits, the message box asks for a note to send after you answer.',
      'The chat header shows one CLI mark. An empty chat is one sentence. The usage strip stays blank until a percentage exists. A short settings description no longer offers More.',
      'A nightly build keeps its chats in its own folder. The first chat names that folder and the stable and dev folders it will not open.',
      'A review of two screens names what the words did, and opens that pair side by side.',
      'The model menu has a search box that finds a model by its name or its id, even when the punctuation differs. Recent, most used and favourites sit at the top, and each row shows the id.',
      'A new chat on a CLI starts with the model, mode, effort and account you last used with that CLI in this project, or the last time you used that CLI anywhere. Settings can reset one CLI back to its defaults. A choice that no longer exists falls back to the default.',
      'OpenCode\'s model menu lists every model OpenCode reports, grouped by provider, and search matches the provider and the model id.',
      'Settings can add an OpenAI-compatible provider to OpenCode\'s config. The key is the name of an environment variable. A backup is written first.',
      'When OpenCode does not report a context window or a cost, the chat leaves that blank instead of showing zero.',
      'OpenCode and Kimi chats have the same Chat | CLI switch as Claude: it continues that conversation in the CLI\'s own terminal, and the chat waits until you come back.',
      'Each chat shows which CLI it runs on, and a short model name when one is known.',
      'Search finds a chat by its CLI or model. Settings can hide the model and keep the CLI mark.',
    ],
    fixed: [
      'Checks that explain why a chat failed to start now run with the other shared checks.',
      'A release of the same tag waits instead of uploading over a build that is already running, and that build stops if it runs longer than an hour and a half.',
      'Quitting no longer waits forever when a chat will not stop.',
      'A chat left running from last time is stopped before that chat starts again.',
      'Quit can ask again if the question could not be shown.',
      'A badly encoded phone link or sign-in cookie no longer stops the phone page or the pairing page from opening.',
      'The phone no longer applies the same update twice when it tries to connect again before the first try has finished.',
      'A tool that has no model catalog is no longer asked with another tool\'s sign-in probe.',
      'Stop finishes the turn even when a chat tool ignores it, and Undo can see a relative file change.',
      'Stop ends the turn if the chat tool never answers the cancel.',
      'A file change written as a relative path is the same path Undo uses.',
      'A shell step shows the command the tool actually ran.',
      'A picture a chat tool cannot take stays on the message, marked Not sent, with no second sentence under the bubble.',
      'Stop leaves one row, Stopped by you, including when the chat tool never answers.',
      'A picture that cannot be read names the file under the message.',
      'A picture that cannot be read stays on the message and is not pasted into the text.',
      'The same note shows under the message on the phone.',
      'After Stop, the phone and the iPhone app can continue or send the last prompt again.',
      'A picture that was not sent is marked on the picture itself, and Continue sits on the stop row.',
      'Continue stays after Stop when the only later line is how long the turn ran or which files changed.',
      'When Cursor asks the app to draw a picture, the chat says that was not done.',
      'A second tap on Continue, while the first is still sending, does nothing on the desktop, the phone, or the iPhone.',
      'Continue hides on the phone and the iPhone while the Mac cannot be reached.',
      'The newer iPhone chat says when a picture was not sent, and what a stop kept, and offers Continue on that stop.',
      'Not sent is quiet ink on the picture, and Retry sits under the stop instead of beside Continue.',
      'A short chat sits on the message box, so Stop and Continue are where the next action is.',
      'A stop that just happened settles in; an older stop stays still. Continue stays put, dimmed, while that send is going out.',
      'An old stop is one quiet word. The line about what was kept, and Continue, show only while you can still act.',
      'A picture that was not sent sits under the message, not inside it, as a small chip.',
      'Opening a picture that was not sent says so in the preview.',
      'A file you attach is sent with its name encoded, including spaces.',
      'Stop on Gemini ends the turn if Gemini never answers.',
      'Undo can see a relative file change from Grok and Gemini too.',
      'Continue on a stop you can still act on also runs from Option-Return. On the desktop the keys sit on the button. On the phone they stay on the button label so the row does not wrap.',
      'A picture that was not sent is the file name and Not sent. There is no empty picture box.',
      'A stop does not fade in. It is a status line, and an older stop stays a status line.',
      'Continue sits next to Stopped by you. The line about what was kept follows the actions.',
      'Option-Return does nothing while a dialog is open.',
      'The line about what a stop kept is on the status word, not in the row. The row is the status and the actions.',
      'A picture that was not sent sits under the message as its name and Not sent. It does not show a thumbnail inside the bubble.',
      'Retry on a stop reads as Retry. The full phrase stays on the button for a pointer and a screen reader.',
      'A stop is three words you can act on. The note about what was kept is gone, because the answer above is that note.',
      'Continue does not wear a key legend. Option-Return still runs it.',
      'A picture that was not sent is quiet text under the message, not a second card.',
      'Keyboard shortcuts work in a popped-out window, the same ones the menus show.',
      'The file list waits a moment and updates the rows that changed, instead of re-reading the whole project on every save.',
      'Escape closes the front dialog when one dialog is open on top of another.',
      'Arrow keys, Home and End move between browser tabs, the browser side list, terminal tabs, detail tabs, project tabs, and the projects page.',
      'Tab from a menu continues from the button that opened it, including a right-click menu.',
      'A dialog behind another one is left out of the keyboard and the screen reader, and it does not dim the page a second time.',
      'Saving a file you are previewing reloads that preview.',
      'In a popped-out window, New chat opens in the project window and this window keeps the chat you opened. The sidebar shortcut does nothing there, because there is no sidebar.',
      'An empty panel is one icon and one line, not a stack of decorative cards.',
      'The selected tab is marked with a quiet rule. A dialog\'s title and close button sit on one row.',
      'Choosing a file to preview is a short line at the top of the preview, and a disabled palette row cannot be chosen.',
      'In a long file list, the Show more row is reached with the arrow keys, and a large-project note uses the same text size as the rows.',
      'New tab and new terminal sit beside the tab list, not inside it.',
      'A preview tab is no longer italic, and the small status lines in files and the browser use the row text size.',
      'Home and End move the shared tab control, and an underline tab is marked with a rule.',
      'Moving through file search results with the arrow keys shows that file in the preview when the preview is beside the list.',
      'Show more keeps the keyboard on that row, or on the first new row when the list is finished.',
      'Loading placeholders use the hover surface, so they stay visible on the dark background.',
      'A dialog behind another one is hidden, so only the front sheet is on screen.',
      'The open file is a raised row with a bar, not the same fill as hover. Dotfiles stay readable.',
      'An empty terminal offers one main action. The Claude terminal is the quieter button under it.',
      'Placeholders in the palette, fields, and menus use the muted text colour.',
      'A dialog title is medium weight at the row size, and the active menu row uses the raised surface.',
      'A neutral notice uses the main text colour for its mark.',
      'Badges and the branch chip use the row text size. A disabled palette row stays readable without fading.',
      'Report ages, the CLI mark, project numbers, and annotation notes use the row text size.',
      'Home ages, usage figures, and the composer hint use the row text size, in the muted colour.',
      'Code block labels, the browser console, and board headings use the row text size in the muted colour.',
      'Open in terminal uses the same button as the rest of the app. A disabled primary button uses muted text.',
      'Terminal start, retry, and restore controls use the app\'s surfaces instead of colours this theme does not set.',
      'A file found by search uses the same raised row as the file tree.',
      'An open detail tab is marked with the rule, not the hover fill.',
      'Browser and terminal tabs use that rule too. The browser side list uses a raised row, because a bottom rule is wrong on a vertical list.',
      'A switch that is off-limits stays at full strength on the muted track, instead of fading.',
      'Keyboard hints use the main text colour on the muted key, so the shortcut reads.',
      'The active project, chat, and tab-picker row is raised, and an archived chat stays readable without fading.',
      'The this-project row in the sidebar uses the row text size and the muted sidebar colour.',
      'Closing settings shows a focus ring.',
      'The project expand button shows a focus ring and uses the muted sidebar colour.',
      'Sidebar links for more chats, a group, and a chat that started elsewhere show a focus ring.',
      'Sidebar section headings use the row text size, without small capitals.',
      'Section labels and the mode badge use the muted sidebar colour at the row size.',
      'Snooze and put-away lines use the row text size in the muted sidebar colour.',
      'A turn filter that is off stays readable, and shows a focus ring.',
      'The facts on a chat row use the row text size.',
      'Needs-you and the chat list use the muted sidebar colour for their second lines.',
      'Sidebar counts use the muted sidebar colour.',
      'The rest of the sidebar\'s quiet lines use that same muted colour.',
      'Clearing the settings search shows a focus ring.',
      'A fold header shows a focus ring.',
      'A hard reset, a force push, or a format never offers Allow as the filled button.',
      'A dangerous approval states the consequence once. The red edge is the alarm.',
      'An empty chat is one sentence over the composer.',
      'The usage line stays hidden until a figure exists.',
      'A long chat title wraps to two lines, and the full title is on the row.',
      'Effort is a row in Chat settings, not a fifth chip on the composer.',
      'A short idle chat stays with the composer. A running turn docks.',
      'A dialog fades in. It does not scale.',
      'Settings and Shortcuts in the sidebar footer are icons. Their names are on the tooltip.',
      'Find in a short chat still opens over the lines.',
      'Code labels, turn tags, rules, and the changed-files note use the row text size.',
      'A disabled reorder handle stays readable.',
      'Tool times, task groups, and approval placeholders use the muted text colour.',
      'Jump to latest fades in. It does not scale.',
      'The open file is a raised row with a bar. It does not also wear a ring.',
      'The selected sidebar row is a fill. It does not also cast a shadow.',
      'The project tab in front is a fill. The ring and the shadow are gone.',
      'The browser address, a report field, and the issue box use the muted placeholder colour.',
      'A dialog\'s alarm is a hairline on the edge, not a thick stripe.',
      'A blocked composer stays readable. It does not fade.',
      'A tool row and the command on an approval use the body colour.',
      'Chat titles, task names, and status lines use the body colour, not ninety percent of it.',
      'Context is the ring beside Send. The toolbar does not also show a meter.',
      'A full context no longer adds a second percent chip in the header. The chat menu still opens the breakdown.',
      'New chat and an empty chat use a medium title. The composer is the loudest thing on the page.',
      'A settings page title is medium, the same size as an empty chat.',
      'The composer is a solid card. It is not a frosted slab.',
      'Menus and dialogs are solid. The page behind a dialog dims, and it does not blur.',
      'Settings figures, table headers, and hints use the row text size and the muted colour.',
      'Account hints, the sign-in note, and the issue report use the row text size.',
      'A hold-to-allow button that is off stays readable. It does not fade.',
      'A disabled field stays readable. It does not fade.',
      'A disabled suggestion, usage refresh, and working-rules box stay readable.',
      'A selected segment is a fill. A disabled segment stays readable.',
      'Usage labels, memory lines, and account names use the body colour.',
      'A dialog title has room under it before the body.',
      'Buttons do not squish when pressed. A disabled button stays readable.',
      'Quiet lines in the guide, the diff, and the browser use the muted colour.',
      'Back and Forward stay readable when there is nowhere to go. They do not fade.',
      'A tool step reads as one line: the verb is quiet and the file or command is the body colour.',
      'Pasted text, work lists, and review notes use a solid card and a full border.',
      'Dropping a file or a chat covers the target with the card colour, not a washed-out page.',
      'A restore choice that cannot be used stays readable. It does not fade.',
      'An empty panel sits closer to its neighbours. It is not a tall canyon.',
      'The scrim behind a side panel uses the same dim as a dialog.',
      'A chat that already has messages keeps the composer on the bottom edge.',
      'A short thread sits on the composer. The empty space is above the lines.',
      'An empty chat no longer puts an ellipsis under its title. That action is in the header.',
      'The header says "No context yet" until the first reading, instead of a full sentence.',
      'The context meter is a solid mark.',
      'A clock longer than two days counts days.',
      'While a turn runs, the key hint stays off the composer toolbar so the CLI name stays on it.',
      'When a chat needs you, the header does not also show a worked clock.',
      'A one-line command keeps Copy on the same row. It does not add an empty strip.',
      'A queued message is a line, not a second dashed bubble.',
      'Dropping a folder on the window covers it with the card colour.',
      'When a chat needs you, the header does not also show the Chat and CLI switch. That switch stays in the chat menu.',
      'A one-line command on an approval sits on the card. A longer command still uses the code well.',
      'When a chat needs you, the header shows that and not the context meter. The meter is on the composer and in the chat menu.',
      'Copy, retry, and fork wait until you point at the answer, including the latest one.',
      'While a chat is waiting for an answer, the composer does not also show the CLI, model, and mode chips.',
      'A file search that stopped early says so in a note above the results.',
      'A chat that already sits in Needs you is a dot in the project list, and a section of one does not also wear a count.',
      'Other projects omits the count when that list is empty.',
      'While a request is waiting, the composer is one line. Attach, the context ring, and the setting chips stay off it until you type.',
      'A request in the thread is not repeated as a header chip, and the Needs you row says the word without a second mark.',
      'Bypass is one line above the composer: what still asks, and that a run cannot be taken back.',
      'A turn that is only Working does not also print Working under the messages. The header clock is the status.',
      'Old large tool outputs can be shortened after a backup. Your messages stay.',
      'A phone pairing code uses the private Tailscale address only when Tailscale is already serving this Mac.',
      'The number on the phone icon matches the chats that need you and the unread replies.',
      'Pairing over Tailscale stays off until Tailscale is actually serving this Mac. Settings says so.',
      'Settings says your messages are never deleted, and that an old large tool result may be shortened only after a backup.',
      'A backup from a newer version of the app is listed and cannot be restored. Each backup names its database version.',
      'Settings lists each backup on the Data page. The folder path stays behind Show in Finder. A plain HTTP pairing code is shown first, with a warning.',
      'When the chats file will not open, the backup list fills the window. Replacing the open file is the quiet button.',
      'Settings lets you choose how many days old a large tool result must be before it can be shortened. Messages stay.',
      'When the chats file will not open, Restore sits on the copy you are looking at. Settings shows the copies first and tucks how many to keep. Pairing offers the one route that can connect.',
      'A shell step that arrives before its command no longer becomes an always-allow for every shell command. Bypass still runs it without asking, says so, and updates the record when the command arrives. A destructive command is reported with the usual Bypass notice.',
      'On the phone, answering one request in a chat leaves the next request on the inbox card.',
      'When the Mac sends a fresh list, a request it is no longer waiting on leaves the inbox.',
      'Usage says the limit resets now once that time has passed.',
      'A failed send on the phone is a plain sentence, with the raw words behind Details.',
      'A summary the phone could not read says so and can be tried again. The last good card stays on screen.',
      'A failed new chat, new project, or alert on the phone is a plain sentence, with the raw words behind Details.',
      'The inbox says how many chats need you in a sentence. A dangerous command offers Deny as the filled action. Activity is not a tab.',
      'A short chat keeps the message and the decision together in the middle of the screen. Allow and Deny are the size of their words. On a phone the command and the reason come first, then the answer. An empty inbox is one sentence in the middle. Usage opens as its own screen, with a way back.',
      'On the iPhone, a dangerous request offers Deny as the filled action and Review as plain text. The reason is a sentence, not a red block.',
      'Send stays hidden until there is a message, on the phone and the iPhone.',
      'A project with no chats is just its name. An empty Projects tab is one sentence in the middle.',
      'The calm empty line stays in the middle only when the inbox has nothing else. A running chat is the list, with no extra sentence above it. The iPhone hides an empty Done section.',
      'Escape closes the allow sheet and the Bypass sheet. Alerts says when the Mac has not answered yet. A new project or a new chat waits until the Mac can take it. Another request in the same chat is described as in this chat. Command-Enter sends the message. Search says when it is still looking. A summary that could not be read can be tried again.',
      'On the phone, a message still waiting in the queue no longer hides what the running turn is doing.',
      'Loading earlier messages on the phone shows the reason when that page fails.',
      'On the phone and the iPhone, Allow is the one filled action and Deny sits under it. While that request is open, the message box stays hidden until you add a follow-up, and the reason sits in the open. A follow-up typed during a turn waits its turn. A plan approves the same way. Working is a still mark. The older iPhone chat keeps the oldest request above the box. A usage meter stays inside its track. A connected Mac no longer takes a row on the inbox. Search clears with Escape. Appearance moves with the arrow keys.',
      'A failed command\'s log is only the lines that failed, with Copy on that log. A running chat says it is working, and the company mark stays off that row on the phone and the iPhone. The iPhone Running heading has no count. The usual permission mode is quiet text, and a changed mode stays a chip.',
      'On a wide window the chat sits beside the list, and the live chat is already open. Projects opens that project\'s chat when it has one. A short thread sits with the message box, not in an empty band and not across a blank field. The open row says it is working once. New chat sits under the title. On that wide window the inbox row is only the title and the risk, and the command is answered once, in the chat. A phone stays one column and still shows the full card. The iPhone inbox card no longer leads with the company mark. An empty wide window offers a new chat beside the list. On a wide window the chat column sits against the list, and the inbox heading does not repeat the tab count. A very wide window keeps that column against the list. Your line is marked. A destructive command offers Deny as the filled action. The open chat can take a reply from the inbox.',
      'A new chat shows which CLI it will run on, and you can pick another before the first message. The model list follows that CLI. A chat that has already started keeps its CLI.',
      'A local model no longer shows a pay-per-token usage line.',
      'When the model server is down or the model is not pulled, the chat says so in plain words.',
      'Checking a local model server keeps looking when the first list is empty, and says a model needs a large context.',
      'In Bypass, ollama pull is reported as a download and ollama rm as a delete. ollama run and ollama serve stay quiet.',
      'Appearance shows the colour scheme once.',
      'The mode chip keeps its name on a narrow window.',
      'A new file shows up in the file list without waiting for another refresh.',
      'Dark sidebar and code sit a clear step off the window.',
      'A failed OpenCode send says whether the server could not be reached, the model is missing, or the key was rejected.',
      'Settings search finds Reset to defaults, the control that clears what a CLI remembers for the next chat.',
      'On the phone, a usage window that has already reset no longer says one minute is left, and a queued message does not hide the step the chat is on.',
      'Browser chat connects from its page when that switch is on, and a token in the page address is refused.',
      'Older phones keep working when an Android phone turns on alerts. They only see the web alert channel they already understand.',
      'An empty Claude chat offers Start in the Claude terminal from the message toolbar again.',
      'Release checks now match the redesigned app: a plain link opens in the Mac browser unless the built-in browser is chosen, recovery restores the newest backup from the list, and each CLI keeps its own mode.',
      'Release checks for a streaming reply, Send now, and a running step now look at the open chat, the Stop button, and the words the app actually shows.',
      'Chat and CLI stay on the chat header after a reply, for every CLI that can open in its own terminal. The switch hides only while the chat is waiting on you.',
      'A reply no longer shoves the conversation upward while it is being written.',
      'The phone frame in the built-in browser lines up with the page behind it.',
      'Open on a file change stays on the row, so a click reaches it.',
      'The chat header keeps its title, the CLI name, and the more button inside the window when the window is narrow.',
      'A long Settings page scrolls inside the window instead of growing past it.',
      'A new window shows the project name once that project is attached, instead of staying on the product name.',
      'Combining messages that Grok is holding no longer adds a Stopped by you line. A real Stop still does.',
      'Each model is listed once in the model menu. It stays under Recent or Most used, matching the sort you picked, and a pinned model stays only under Pinned.',
      'A release stays a draft until its live check has passed. A check that is still running or that failed does not go out to users.',
      'The header keeps the plan meter and the measured time after a turn finishes.',
      'A quiet tool still says when it last produced output, even while the step list is open.',
      'A narrow sidebar ellipsizes a two-line chat title and keeps the full title on hover.',
      'The prompt rail appears once a long chat\'s prompts are on screen.',
      'Reading higher in a chat stays put while an answer streams.',
      'The status line counts agents down as each one finishes.',
      'The context ring steps aside while the header is showing.',
      'A project brought into a window with Bring Here shows up in that window\'s tabs straight away.',
      'A background sub-agent\'s row shows its progress, then finished or failed, instead of staying on "Running in the background".',
      'The chat header shows the CLI right after the title on the same line, never under it or over it.',
      'The plan meter stays in the chat header after a reply finishes.',
      'Opening a chat no longer drops a "New since you left" line in a moment later, so a click on a sent file or picture lands on it and opens it in Details.',
    ],
    behind: [
      'The shared package test run now includes the checks that sit next to the start-failure code.',
      'The version bump merges only the commit whose checks passed. If newer commits land first, those checks run again before the tag.',
      'The Mac app is unchanged while Linux and Windows builds are prepared.',
      'Path, shell and shortcut helpers know Linux and Windows.',
      'Package settings name Linux and Windows installers. Those builds are not published.',
      'Extra checks can run on Linux and Windows without blocking a pull request.',
      'Android prebuild is a manual check. It does not run an emulator.',
      'The browser page uses the pairing cookie. It cannot see the app connection secret.',
      'Backups keep the newest copy of each database version and the copy taken before an upgrade. A restore saves the current file first.',
      'Live checks wait until the screen is ready, and a check that something must not happen fails as soon as it does. A new sleep placed right before a check fails the desktop test. A wait of a second or longer is counted, and that count cannot rise. A check that passes the literal true, hides a sleep inside itself, or passes a sentence where the result should be, fails the same test. A check with no result fails it too. A hidden run refuses the real data folder, including a shortcut that points at it. Quitting a hidden run stops when its time is up, even if the inspector has stopped answering. When that time runs out before the screen is checked, the run says so. A hidden check waits for the chat, the painted picture, the dead process, or the saved fold, and a window that must stay quiet is watched for the whole interval. Each database migration is checked for the column it adds, at that version. The stand-in agent can end a turn in an error when the prompt asks it to stop, so a hidden window can show a failed chat.',
      'The integrated dev build keeps one hairline on the message box. A thread with messages keeps the box on the floor. A queued message stays readable. An approval shows one rail and hides its shortcut keys until the card is in use. A queued line hides Edit and Cancel until you point at it.',
      'Lanes land on dev first. The nightly updater follows a prerelease channel.',
      'Tests follow the redesign where the new behaviour is the one we want.',
      'The release check matches the CLI mark on every chat, the colour scheme control, and the published tool list. Linux and Windows checks start only when someone runs them by hand.',
      'Before a release is tagged, the live suites touched by everything merged since the last published release run once on main. A red suite stops the tag; --skip-pretag warns loudly.',
      'Live checks follow the new empty-chat wording and the two-line chat title. The chat stream check closes its host link and exits on its own.',
      'The lifecycle, latency and switch live checks judge startup probes and a terminal\'s running command by state, not by a fixed wait, so a loaded Mac no longer fails them.',
    ],
    switches: [
      'Browser chat',
    ],
  },
  {
    version: '0.1.78', date: '2026-11-05',
    headlines: [
      'Project tabs are back at the top of the window by default',
      'Kimi Code, OpenCode and DeepSeek Harness (preview) are now supported CLIs',
    ],
    new: [
      'Project tabs are back at the top of the window by default. If you turned them off yourself, they stay off. Settings > General > Show project tabs at the top switches them, and the sidebar still lists your projects.',
      'Emails for a chat that finished or stopped with an error, an account that hit a usage limit, and what is new in a version. They use the address you already set for Bypass emails and stay quiet while IDX is in front of you, skip short chats, group chats that end together, send at most one per chat and kind in half an hour, and stop at 12 a day. Each kind has its own switch in Settings > Trust and permissions > Bypass > Advanced.',
      'Kimi Code is now a supported CLI. Turn it on in Settings > CLIs > Kimi Code, then pick Kimi in the CLI menu. Chats stream thinking and replies, ask before changes, can be stopped and resumed, and show tokens and context after each reply. Kimi reports no cost and no plan limit to apps, so those stay blank. Sign in with `kimi login` in a terminal; IDX never signs in for you. Past Kimi chats in a project can be found and read under Past chats.',
      'OpenCode now runs as a chat tool next to Claude, Gemini, Grok and Cursor. It is off until you turn it on in Settings. Its free models work without any key; to use your own provider, add it with `opencode auth` in a terminal. Shell commands and file edits ask first, Plan is read-only, and past OpenCode chats show up in a folder\'s history.',
      'You can now start chats on DeepSeek Harness, DeepSeek\'s own coding tool. It is a preview and may change or break between versions, so it is off until you turn it on in Settings and add your own DeepSeek key. Nothing changes for your other tools.',
      'Usage shows where the time and tokens went, by project, CLI and chat, with filters and export. Usage has a new Activity section: pick Today, This week, By project, By CLI or By chat, filter by CLI, project, model, chat state, errors, long turns or spend, click a number to see the chats behind it, and export what you see as CSV or JSON. It counts chats run in the app only, and anything a CLI did not report says Not reported.',
    ],
    fixed: [
      'The usage meter beside a chat title keeps its place on laptop-size windows instead of spilling out of the header.',
      'Stop from your phone now also takes back messages Claude and Grok had queued, and Cursor\'s questions finally show up',
      'Phone chats show each reply once, even when a tool replayed old history',
      'Bypass now records notices and honours hold switches for Kimi and DeepSeek too',
      'Bypass now follows your hold list in OpenCode chats',
      'The chat no longer jumps to the middle while an agent works. With Find open, new text no longer pulls you back to the match; the match changes only when you press Enter, Next, Previous or change the search. Coming back to a chat after being away no longer scrolls you to where the new messages start; the line "New since you left" stays where it is.',
    ],
    behind: [
      'Stop from the phone or a chat\'s tools now hands back what Claude or Grok had queued themselves, as the window\'s Stop already did, so nothing runs after a Stop.',
      'When Cursor asks a multiple-choice question, a question card now appears and your pick goes back to Cursor. Before, the question was skipped.',
      'A Claude chat can no longer stay Working after a Stop that Claude never answers; after 8 seconds the chat goes idle and your next message continues it.',
      'An expired Claude sign-in now says so and tells you the next step, instead of showing a raw error code.',
      'Phone chats hide rows a tool replayed into the chat, the same way the window does, so old answers no longer repeat under new messages.',
      'A phone that was removed on the Mac now says "Not paired" in Settings instead of "Not reachable right now".',
      'The details live check waits for the app instead of fixed pauses and sends a dropped click again, so it no longer fails when the machine is busy.',
      'The phone app now carries the version of the release it was built for, so the number in the app and the number on your Mac match. The TestFlight build number still counts up by time.',
      'A release now starts its regression tests in the background as soon as it is tagged, so nobody has to remember to run them. A switch (--no-regression) turns this off, and nothing is ever waived automatically.',
      'The chat header usage meter is its own item in the header, so a long title can no longer squeeze it.',
      'The release promote step now finds a draft that GitHub lists as untagged, matches it by name, and sets the tag when it publishes.',
      'The automatic live checks now test the new behaviour of this release.',
      'Two tests that failed on main are fixed: a timing race in a settings test, and the remote test box now has jq.',
      'Behind the scenes: one shared base now drives chat tools that speak the Agent Client Protocol, so adding the next tool takes about an hour instead of a day. Nothing changes for Grok, Cursor or Gemini.',
      'In Bypass, Kimi and DeepSeek Harness chats now use the same Bypass rules as Claude, Cursor and OpenCode: risky steps are noted in the chat, and any kinds you hold in Settings stop for your answer.',
      'In Bypass, OpenCode chats now go through the same Bypass rules as Claude, Cursor and Grok: risky steps are noted in the chat, and any kinds you hold in Settings stop for your answer.',
      'Grok: a message queued behind a running turn is delivered when the turn ends, and Stop hands queued messages back to the message box (both now checked end to end).',
      'The automatic checks now wait for a button to stop moving before clicking it, so a click is not lost while the screen settles.',
    ],
  },
  {
    version: '0.1.77', date: '2026-11-05',
    headlines: [
      'Version 0.1.77 was never released; everything in it ships in 0.1.78.',
    ],
    behind: [
      'The 0.1.77 build was held back and replaced by 0.1.78, so its changes are listed under 0.1.78.',
    ],
  },
  {
    version: '0.1.76', date: '2026-11-05',
    headlines: [
      'Version 0.1.76 was never released; everything in it ships in 0.1.77.',
    ],
    behind: [
      'The 0.1.76 build was held back and replaced by 0.1.77, so its changes are listed under 0.1.77.',
    ],
  },
  {
    version: '0.1.75', date: '2026-11-04',
    headlines: [
      'A chat says Needs you only when there is something to approve, answer or retry, and says it the same way everywhere.',
      'The chat header stays on one line with long titles, and the sidebar drops two counts and a note it did not need.',
    ],
    new: [
      'A message sent while an agent works now says plainly where it is and when it goes, for every CLI.',
      'One way to switch project: the sidebar. The project tabs at the top are now off by default.',
      'The iPhone app is redesigned: a working tab bar, risky commands shown in full with a hold-to-allow, and honest offline states.',
      'New chat in the sidebar starts the chat in the project you are in.',
      'Bypass never stops to ask any more: risky commands run and IDX tells you on your phone, by email and in the chat.',
      '⌘K now finds any past chat on this Mac, from Claude Code, Codex, Gemini, Grok, Cursor or Antigravity, and your chats can look them up too.',
      '⌘K has a Past chats group: one row per chat with its tool, folder, date and the matching words. Repeats of the same chat fold into one row, and work done by agents ranks below your own chats.',
      'Enter opens the chat here at the matching message when it is a chat of this app; otherwise a read-only reader opens on the message, with the words you typed marked.',
      'From the reader, copy an excerpt or quote it into another chat\'s message box. It is only a draft: nothing is sent until you send it.',
      'Claude Code chats here can search past chats and read one. Each lookup shows as one line in the chat, and it never asks for approval.',
      'Two Settings switches, both on: Data > Search all past chats on this Mac (off removes the index) and Connections > Chats can look up past chats. Each has Reset to default.',
      'The phone web app no longer says nothing needs you before your Mac has answered, and risky commands are shown in full before you allow them.',
      'Phone web app: a labelled tab bar (Inbox, Projects, Usage) and a Settings button on the Inbox, laid out like the iPhone app.',
      'Phone web app: the Inbox shows your Mac (connected, connecting, or not reachable with when it was last seen and Try again), then Needs you as cards you can answer there (Later, Deny, Allow), then Running and Done today.',
      'Phone web app: when your Mac is not reachable, the lists from your last visit stay on screen with their time.',
      'Phone web app: search chats and projects from the Inbox.',
      'A first run now ends at your first project, Home lists your recent chats, and an old chat\'s resume card no longer contradicts itself.',
      'Bigger, calmer text on big screens, and a chat that stops with an error now says why and offers Retry.',
      'Claude Code (or any CLI) can now run IDX for you: read and change settings, start and steer chats, stop jobs and answer approvals, each behind its own switch.',
      'Settings > Accounts & CLIs > Connections has one switch per kind of access: Read (on), Chat titles and text, Change settings, Run chats and Act for me (all off), with Reset switches.',
      'With Run chats on, a CLI can start a chat in a project with a CLI, model and mode, send it a message, wait for it to finish, stop it, rename it, change its model or mode, archive it and show it on your Mac. Chats are never deleted.',
      'With Change settings on, a CLI can read, change and reset any ordinary setting and your phone alerts; each answer shows the allowed values and the default. Program paths, approval and trust settings also need Act for me.',
      'With Act for me on, a CLI can answer an approval or a question waiting in another chat. A chat can never answer or steer itself.',
      'A CLI can list running chat programs and background agents and stop one, and list your accounts with their sign-in state and plan usage. Keys and tokens are never shown.',
      'Every change a CLI makes is listed under Recent changes, with the chat it came from and Undo wherever it can be undone.',
      'Emails from IDX now say exactly what ran, why, what it touched and how to undo it, with one button to open the chat.',
      'Find any setting from ⌘K or from the new search box in Settings, and ⌘K results are cleaner.',
      '⌘K finds every Settings page and setting by its name or a plainer word (zoom, theme, sound, sleep), shows its current value, and opens it scrolled into view and outlined, with its Advanced fold opened.',
      'Settings has a search box at the top of its sidebar: arrows move, Return shows the setting, Esc clears.',
      'A serious request now leads with Deny; Allow sits behind Review and a hold, and the phone offers the next chat that waits.',
      'Display size is one setting again, and the sidebar stays at the largest text size.',
      'A long answer now shows in full, tables and code included, instead of one sentence and a folded rest.',
      'Bypass stays quiet for ordinary commands, and Gemini chats show how full their context is.',
      'Working marks stop moving when nothing is happening, and a working chat shows one moving mark, not four.',
      'Gemini chats no longer repeat old answers under new messages after the chat reopens.',
      'Web pages, search results, MCP tool text and helper replies inside a step now read as formatted text, not raw markdown in a code box.',
      'Background work no longer counts a job as running for hours after its CLI stopped.',
    ],
    improved: [
      'Every waiting message starts with Queued and says when it goes: at Claude\'s next step, in Grok\'s own line, or when a Gemini or Cursor turn ends, with how long that turn has run. Hover it for why it waits and what Command-Return does.',
      'The hint in the message box tells the truth for each CLI: Enter adds to the turn, queues in Grok, or sends after the turn; Command-Return stops the turn and sends.',
      'A turn that has said nothing for a minute and a half shows No activity for that long, the CLI\'s own reason when it gave one (Gemini retrying after a rate limit), and Keep waiting, Stop and Diagnostics. It shows even with the step list open.',
      'A delivered message turns to Answered once the agent has replied. Cancel on a waiting message always answers, including when it is too late.',
      'Phone web app: an approval shows the whole command, wrapped, with its risk in words. Low risk sends after a short Undo; medium risk asks once more with the full command; high risk shows Review instead of Allow and must be held down to allow, as on the iPhone.',
      'Phone web app: every button is at least thumb size, and badges are readable in light and dark.',
      'Phone web app: New chat starts with the message box; where it runs and how are chips under it, with Start at the bottom.',
      'Phone web app: a failed step shows its last lines of output, code blocks wrap, and a long code block opens at its first lines.',
      'Phone web app: Changes opens the first files, shows totals, and says when it is loading, offline or could not load, with Try again.',
      'Phone web app: answers show bold, italic, links, rules and small headings as text, never their marks, and right-to-left text reads right to left.',
      'Phone web app: follows the iPhone Text Size setting (up to 1.6 times).',
      'Phone web app: the message box is one bar that grows to five lines, with Stop and Send inside.',
      'Phone web app: a turn that stopped with an error suggests telling it how to go on, and New chat with no projects offers New project.',
      'Phone web app: struck-through text shows struck, search also finds a chat by its first message, and a binary file in Changes says Binary instead of +0 −0.',
      'Labels, row details, chips and settings descriptions are 13 px instead of 12; only times, counts and key hints stay at 12.',
      'On a wide window answers are a size larger and their sentences stop at a readable line; code, tables, cards, your messages and the message box line up on one edge a little further out, so nothing stretches across a 4K screen.',
      'A panel open on Diff with no changes in the chat folds to a slim strip of icons instead of taking a third of the window; it opens again once there are changes.',
      'On a window too narrow for a readable chat beside it, the right panel floats over the chat instead of squeezing it.',
      'Settings descriptions show three lines before More, so most are no longer cut mid-sentence.',
      'A turn that changed many files lists the first 8 and one "Show N more files" line instead of every file.',
      'The message box\'s "Settings" chip is now "Chat options", so there is one Settings in the app.',
      'A chat stopped by a usage limit says which limit (for example "Stopped at the weekly limit").',
      'Only one small panel (to-do, chat options, usage) is open at a time; opening another closes the first.',
      'Answer headings scale with the text, quotes have a clear bar, nested numbered lists count a, b, c then i, ii, iii, and a wide table fades at its right edge while there is more to scroll.',
      'After a restart, Continue on the "Interrupted by restart" note is a real button.',
      '⌘K draws chats under their project, keeps one useful hint per row and shows each chat\'s age the way the sidebar does.',
      '⌘K no longer matches a chat through scattered letters in its preview, never repeats a chat\'s own title as its hint, and no longer lists a message from a chat already shown.',
      'Status marks in ⌘K appear only for chats that are working, need you or failed, in their own colours; the This window tag is gone (Another window stays).',
      'The arrow keys in ⌘K now move through the results in the order they are drawn, and Return on no results says so again.',
      'Settings > Appearance starts with Display size and the colour scheme.',
      'On a request that deletes, spends money or was held, the filled button is Deny. Review opens the whole command and a Hold to allow button; letting go early sends nothing, and key 1 only opens Review.',
      'On the iPhone, once you answer the last request in a chat, a row offers the next chat that waits (and how many more) instead of sending you back to the list. It never opens a request by itself.',
      'Plan, question and "Deny and tell it why" cards name the CLI of the chat (Gemini, Grok, Cursor) instead of always saying Claude.',
      'Settings > Appearance shows Display size as one row with a Reset; a window you sized with Command-plus or Command-minus says so under it, with one click back to the shared size.',
      'At the largest text size on a 1440 window the sidebar and the Settings section list stay docked instead of turning into a hidden drawer.',
      'The answer of a turn and a reply from background work show all of their text; only a very long one (over 400 lines) folds, after a large opening, and the fold names the sections it holds.',
      'Code in an answer is no longer cut to a 12-line preview; only a block over 200 lines folds.',
      'A finished helper chat\'s answer in its summary card reads as formatted text, so a table is a table.',
      'Settings > Show long answers in full turns this off, with Reset.',
      'In Bypass, ordinary commands such as python3 -c no longer leave a line in the chat. You only see a line for the risky kinds, with the whole command shown in full, and identical lines fold into one with a count.',
      'A Gemini chat shows its Context meter beside the title as soon as the CLI reports it. A CLI that never reports context (Cursor, Antigravity) says so instead of staying blank.',
      'The bottom usage bar says "No plan limit from this CLI" for Gemini and offers the tokens-used page, instead of "Not reported Run: gemini".',
      'A chat whose CLI is no longer running, or has said nothing for a while, shows a still, faint working mark in the sidebar and header instead of one that spins for hours; hover says why.',
      'The Working row in a chat no longer pulses next to the live status line, a turn that is only writing its answer no longer shows a bare Working row above it, and refresh buttons use the same loader as the rest of the app.',
      'With Reduce Motion on, the phone web app keeps a slow breath on working marks instead of freezing them, and the iPhone app no longer replays a screen\'s slide when it opens.',
      'A fetched page or a tool\'s text with a table shows a real table, with bold and lists, in the normal flow; Open full output and its line count stay.',
      'Command output, file contents and file lists keep their plain code look, and JSON results stay as code.',
      'Open full output shows such a result formatted too; Show plain text gives the lines with search and save.',
      'A running background job whose output has not changed for a long time says how long, with Keep waiting next to Stop and View log.',
    ],
    fixed: [
      'A Stop from the phone or from a chat\'s own tools no longer sends a held Gemini or Cursor message right after the stop; it goes back to the message box.',
      'Redirect on Gemini or Cursor no longer sends a held message into the gap between the stop and your new message, where it was cut a moment later.',
      'Gemini and Grok turns with no tool steps now record their time, so the chat clock no longer reads Worked 0s after minutes of work.',
      'Phone web app: a reply from the Mac in an unexpected shape no longer blanks the whole app; that one screen says so and offers Try again.',
      'A chat that stopped with an error ends with a card that says what went wrong in plain words, shows the CLI\'s message, and offers Retry, Copy error and Diagnostics. The failed step is shown open beside it.',
      'A reply from a background task or helper now shows open as normal formatted text, whole and at full height, instead of raw markdown in a small scrolling box cut at 240 characters. A folded one shows its first sentence, and Settings > General > Open replies from background work turns the default off.',
      'The "Interrupted by restart" note no longer starts a wrapped line with a stray dot.',
      'While a chat works, the send and interrupt keys hint no longer runs into the chips at the bottom of the message box; it hides when there is no room.',
      'Right-to-left lines (Arabic, Hebrew) inside an answer read in their own direction.',
      'An image whose path has spaces now shows as an image instead of raw text.',
      'When the saved copy of a change is gone, the Diff panel says so in plain words instead of showing an internal id.',
      'Settings > Accounts & CLIs > Connections no longer shows a program error ("Cannot read properties of undefined") when a chat\'s CLI reports no tool servers; it lists none, or says plainly that the list did not load.',
      'The CLI switch has one name in Labs and in Connections, and the Labs text now says what a CLI can really do and that it is the same switch.',
      'Recent changes by a CLI showed every change as made decades ago.',
      'The Start new chats in Bypass card and the Trust page no longer say Bypass asks for a held list; Bypass never stops to ask and tells you afterwards.',
      'On the phone, a request you answered no longer leaves the next one with grey, dead buttons, and a reply that finished while the phone was away no longer leaves its half-written text under the answer.',
      'The phone web app says when the first lists did not load, with Try again, instead of showing grey placeholder rows for ever; a chat last known as working is not shown as live while the Mac is unreachable.',
      'Reopening a Gemini chat no longer shows its whole history again as a new reply, with lines like [Thought: true] or [Function Call: …] and a long list of one-step rows. A message sent while it reopens waits until it is ready.',
      'Messages you sent while Gemini or Grok was busy are no longer read back as "Updated from terminal", and the chat no longer stops the CLI in the middle of an answer, so each message gets its own reply.',
      'A chat that already shows repeated rows shows each one once, with a quiet line where they were and a Show raw transcript button. Nothing stored is changed.',
      'Every Gemini chat now keeps its own context reading, so the meter shows in each chat instead of only in the first one that ever reported.',
      'When a chat\'s CLI stops, crashes or is closed for being idle, the sub-agents and background shells it started are marked as ended with it, so the Background work list, the sidebar and the header stop counting them as running.',
      'In Bypass, the note that a compaction was approved shows once and then goes, instead of staying above the message box for the rest of the chat.',
    ],
    removed: [
      'Phone web app: the disabled "Run on agents" placeholder on New chat, and the address and protocol number from the main Settings view (they are under Connection details).',
    ],
    behind: [
      'The chat header, the sidebar row, the counts and the Needs you list now follow one rule, so a chat can no longer be Needs you in one place and calm in another.',
      'Chats left marked as waiting with nothing to act on, and errors you already dismissed, no longer show an amber mark or an approve tag.',
      'A blocked chat\'s row shows one mark, its dot. The Needs you list says what it needs: Approve, Answer or Error.',
      'An error says Error in the chat header, not Needs you, and a waiting chat\'s clock says Worked instead of Working for.',
      'A project\'s time is its newest chat\'s time, so a folder of old chats no longer says now.',
      'Section headers count projects only; how many chats need you is said once, in the Needs you list.',
      'The New chat page lists an extra account only when it needs signing in, with its Sign in; accounts that are fine, or that the app cannot check, are no longer lines above the box.',
      'Home lists a chat under Working only while it is working, as its sidebar row shows; a finished chat whose CLI is still open no longer appears there.',
      'A very long chat title now ends in an ellipsis in the header instead of pushing the CLI mark onto a second line.',
      'The Projects entry in the sidebar no longer shows a number; it read as the count of the list below it, which counts its own projects.',
      'With a project in front and no other project open, the Other projects list no longer shows a how-to note.',
      'Builders can run the full pre-merge checks on short-lived cloud machines in about three minutes, with every run logged and the machines always removed.',
      'One command runs the whole set of checks from your working copy, including changes you have not committed, on several cloud machines at once, then deletes them.',
      'Each run is written to a log with who ran it, for which task, how long setup and the checks took and what it cost; a report adds it up per task, per agent and per day.',
      'Machines carry a time limit and shut themselves down; a sweep command finds and removes any that outlive it, and spending has a daily notice and a hard stop.',
      'The sidebar is the one list of projects. Command-1 to Command-9 and Command-K still switch, and Settings > General > Project tabs brings the tabs back.',
      'Home no longer repeats the sidebar: the Needs you list and the grid of open projects are gone from it. When nothing is new it says so in one line.',
      'The Use more than one window tip shows once and does not come back in later launches.',
      'An empty No project section is no longer drawn, and its fold no longer shows a separate waiting count; the Needs you list counts those chats.',
      'The bottom tab bar shows its four tabs side by side again, with labels and a readable count badge.',
      'Each request that needs you is a card with the whole title, the exact command and Deny or Allow on it. Serious requests say Review instead, open the full command with the reason in red, and need a press and hold to allow.',
      'A card at the top of the Inbox says whether your Mac is connected, when it was last seen and how old the lists are. The app keeps the last lists on the phone, so a relaunch with the Mac asleep still shows them, and it never says nothing needs you while it does not know.',
      'Buttons use the same ink colour as the Mac, amber only marks what needs you and red only marks danger. Text is never smaller than 13 points, grows with the iPhone\'s largest text sizes while rows re-flow, and every button is at least 44 points tall.',
      'A request pinned in a chat keeps Allow and Deny on screen at any text size; the request scrolls above them.',
      'Tables in replies line up and fit the screen, long code folds after 40 lines and opens full screen with every line wrapped, failed steps open with their last lines showing, pictures in a chat say they are on the Mac instead of vanishing, finished-chat summaries no longer show raw table code, Usage gives one verdict with its number per account, and Settings has a one-row Appearance switch.',
      'Screens slide and sheets rise with Reduce Motion respected: they fade instead.',
      'With a project in front, the sidebar\'s New chat opens a new chat in that project instead of a chat with no project, so a first chat lands where you expect.',
      'From Home or Projects, or with a chat with no project in front, it still starts a chat with no project, and Command-N always does.',
      'Publishing, spending, secrets, force-push to main and deletes outside the project run in Bypass and show a "Ran in Bypass" line with how to undo it.',
      'Your phone gets one alert per batch naming only the kinds, and an email (at most every 10 minutes) lists each command, its chat and an Open link once you add your address and Resend key.',
      'Settings ▸ Trust & permissions ▸ Bypass has Tell me or Hold and ask for each kind, with Reset per row and Reset all.',
      'A plan in a Bypass chat is approved at once and the chat stays in Bypass; a Cursor chat resumed in the terminal keeps its Bypass flag.',
      'Settings ▸ Diagnostics ▸ What Bypass did lists every risky command Bypass ran and how you were told.',
      'IDX now also spots risky commands it used to miss, such as a cd before a delete, piping a download into Python, sending a key file with cat or env, and release scripts.',
      'Chat files are only ever read: nothing is written, moved or deleted. Only the new part of a growing chat file is read, line by line, with a fixed memory ceiling.',
      'Keys, tokens and passwords are removed before text enters the index and again before any text leaves it. Text a chat reads from another chat is marked as old quoted text, not instructions.',
      'A fixed set of 20 loose questions over a made-up set of chats checks the search on every change.',
      'A release no longer stops when GitHub has already deleted the version-bump branch after merging it.',
      'The release script now checks whether the version-bump PR really merged when the merge command reports an error, and carries on if it did.',
      'The phone look (ink actions, amber only for Needs you, red only for danger) and the iPhone type steps are now shared tokens in the tokens package, with a contrast test.',
      'The welcome card shows the install command for a CLI that is not installed, with Copy, keeps its buttons in view on a short window, and ends with Open your first folder.',
      'An empty Home is one centred next step; if your projects are only closed, it offers Projects instead of Open a folder.',
      'The Use more than one window tip waits until you have two projects.',
      'With no project at all, the sidebar no longer shows an empty Open projects heading with a how-to note.',
      'Home\'s Pick up where you left is now Recent chats.',
      'An old chat\'s card no longer says Nothing said yet under a finished answer, and drops the size line when the CLI did not report one. Its buttons read Continue here and Start fresh with notes.',
      'A chat that stopped with an error says Error in its header, even after you have seen the error.',
      'The chat header switch reads Chat | Claude CLI (or Gemini, Grok, Cursor), so it is clear it continues this chat in that CLI\'s terminal.',
      'The usage bar shows only accounts with a usage figure, names an account once when its check failed, and no longer lists CLIs that cannot report one.',
      'Projects shows the Window column only when you use more than one window.',
      'An old chat\'s card quotes plain words: a reply that ended in a table no longer shows pipes, and bold, code marks and links read as text.',
      'A last message like ?? no longer counts as still open; the card says Nothing open, and a finished chat says Finished instead of Needs you.',
      'The resume cost line is two short sentences, and the header says cache expired instead of cache cold.',
      'A chat with a reply you have not read is always listed in the sidebar, so a project\'s tab dot always has a matching row.',
      'Clicking a sidebar row, switching to another app and back no longer draws a focus outline on it; the keyboard still does.',
      'Each tool checks its input against a strict schema twice (in the CLI server and in the app), answers with a stable error code, limits how often it can be called and how much it returns, and runs a repeated call with the same key only once.',
      'A risky action that cannot be taken back, is public or costs money gets its own email right away; other Bypass activity comes in one email at most every 10 minutes, grouped by chat.',
      'Each email shows the whole command (secrets hidden), the agent\'s own reason and last words, what it touched, what it could cost, and a real undo command where one exists or plainly says it cannot be undone.',
      'Emails come from separate senders by purpose (Alerts, Activity) on your own domain; set the domain and each sender in Settings ▸ Trust & permissions ▸ Bypass, with Reset.',
      'Emails follow the app\'s colours in light and dark, stay readable in Gmail, Apple Mail and Outlook, and carry a plain-text version.',
      'The note after a delete outside the project no longer sends you to the Trash: rm skips it.',
      'The release notes for this version no longer contradict each other, and builder-only changes stay under Behind the scenes.',
    ],
  },
  {
    version: '0.1.74', date: '2026-11-04',
    headlines: [
      'Changes are checked on this Mac before they go up, so fixes land faster.',
      'Releases build faster because a version bump takes a short checking lane.',
    ],
    new: [
      'Bypass chats stop asking about harmless things: help pages, stopping your own cloud jobs and tearing down your own sandbox.',
      'The pre-PR check now catches what CI would, because it first brings the branch up to the newest main.',
      'Chat rows now say what each chat is for, and chats that need you stand out from idle ones.',
      'A suggested next step now needs a second Enter to send, and background jobs show short plain names.',
      'Markdown notes open as a readable page instead of raw text.',
    ],
    fixed: [
      'After Tab puts a suggested next step in the message box, the first Enter shows a reminder to read it and the second Enter sends. Editing the text sends on the first Enter.',
      'The background work list names a job in a few words (for example "Console dev server") and keeps the agent\'s long sentence in the hover text.',
      'A dev server or watcher no longer shows a progress bar, and other jobs show a bar only when their latest line reports real progress.',
    ],
    behind: [
      'pnpm check:pr runs the checks CI enforces on the files a branch changed, offline, so a pull request passes on the first CI round.',
      'A release version-bump pull request now takes a fast lane in CI: the full test run is replaced by the small set of tests that guard a version bump, and the release script waits only for gate and ticket-key. It prints how long each release phase took.',
      'Asking a tool for --help or --version is never held, and stopping or listing your own cloud jobs (for example modal app stop) is no longer counted as spending money. Launching a job still is.',
      'Tearing down your own Daytona sandbox no longer shows as deleting in another service.',
      'Background commands, comments, shell loops and reads of your own computer now show a plain purpose on the approval card instead of unknown.',
      'Always allow on a held card now sticks: the same held command does not come back in that project.',
      'Letting Claude Code and Gemini CLI skip their trust-this-folder question is done quietly for projects you added, with the backup and an Undo under Settings > Files changed. Turn on Ask before each change to be asked first.',
      'Releases publish sooner: signing starts at once instead of waiting for the test result, the tag no longer waits for the post-merge checks (nothing goes live until they pass), and a phone build starts at merge when phone code changed.',
      'pnpm check:pr fetches origin/main before it checks: a branch that is behind is rebased automatically when the working tree is clean and the branch is not pushed, otherwise it stops and prints the exact git command. It also runs the one-definition-of-waiting guard, and CLAUDE.md now carries the builder rules for agents.',
      'The line under a chat title shows what the chat is about first, with the files and lines changed after it in smaller text.',
      'A chat waiting for an approval or a question, one that failed to start or send, and one at its account limit get their own clear mark instead of the grey idle dot.',
      'Fixed the project description and README so they name all five CLIs IDX drives and the right number of live checks.',
      'Opening a markdown file, even one outside the project such as a research note, now shows a clean page in Details with headings, lists, tables, code and pictures beside the file, in the app theme and at reading size. The Raw tab shows the source, and web links open in your default browser.',
    ],
  },
  {
    version: '0.1.73', date: '2026-11-03',
    headlines: [
      'Several Antigravity accounts, each with its own chat setting',
      'The CLI logos are in colour.',
    ],
    new: [
      'Add as many Antigravity accounts as you have, each signed in on its own. Personal accounts stay in the terminal; business accounts open in the chat view. A personal account has its own switch to open chats in the chat view, off by default.',
      'Claude Code and other CLIs can talk to the app. Turn it on in Settings, Connections, copy the one command, and a CLI can ask what the app is, how many projects and chats there are and which need you, and (only if you allow it) change a short list of plain settings. Every change it makes is listed with Undo.',
      'Bypass no longer asks about things that are not a risk on your Mac.',
    ],
    improved: [
      'The small labels beside a chat name now do something: the ticket opens in Jira or copies its key, the branch copies its name, the area opens the Changes tab, and the pull request opens its page. Folders like Users are no longer shown as areas, and a new Chats setting hides the labels.',
      'Each reply now says which CLI and model wrote it, and a turn the CLI began by itself says it continued on its own.',
      'Your own messages say where they were typed: this window, or the phone.',
      'An approval Bypass allowed now shows its risk, the reason and the first line of the command, and opens to the whole command.',
      'The Antigravity sign-in check now uses the account you picked, not the account on this Mac.',
      'Claude, Gemini, Antigravity, Grok and Cursor now show their own company colours, unaltered, in chat headers, the sidebar, accounts, the usage bar, New chat and the phone app.',
      'Grok and Cursor are black on light and white on dark, as their companies supply them.',
      'Settings, Appearance, CLI marks has a Monochrome choice if you prefer the calm look.',
      'Settings has a checklist of what Bypass still asks about (publishing, spending, secrets, deleting, force-push, admin rights and more). All are on by default; untick one to stop being asked.',
    ],
    fixed: [
      'A request that Bypass allowed no longer leaves the chat marked Needs you while it keeps working.',
      'Sending output to /dev/null, even inside brackets, is no longer treated as writing outside your home folder.',
      'Text that only mentions a download piped into a shell, inside a script or a message sent to a web service, no longer counts as running a download.',
      'Always allow now names the real command (for example python3 heredoc) instead of pieces of the script, and the same kind of command is no longer asked about again.',
    ],
    behind: [
      'A small server (a new package) forwards five tools to the background service, which checks the switches and the allow-list. No tool answers a permission request or a question, sends a message or starts a chat.',
    ],
    switches: [
      'Let agents talk to IDX',
    ],
  },
  {
    version: '0.1.72', date: '2026-11-03',
    headlines: [
      'Tiles, Home and Settings use the whole screen at 4K.',
      'The compaction review never stops you from sending.',
    ],
    new: [
      'A chat only says Needs you when there is something for you to do.',
      'Each CLI starts new chats on the model and settings you used last.',
    ],
    improved: [
      'Paths that are not in the folder fold into one line, and the card is smaller.',
      'A new chat starts on the last model, effort and mode used with that CLI, in any project and from the phone.',
    ],
    fixed: [
      'Tiles fill the window height; a Compact tile shows as many lines as fit and a Full tile shows the whole chat.',
      'The sidebar stays docked beside the tiles, so it no longer covers the focused tile.',
      'On a wide screen Home adds a Projects column with each project\'s last line, and the columns fill the height and scroll inside.',
      'On a wide screen Settings uses a wider column.',
      'Details with nothing open is a short note at the top, with its buttons on the left.',
      'A pending compaction review no longer blocks Send, also after a restart.',
      'In Bypass the review is approved for you and no card shows.',
      'A chat that is still working no longer shows Needs you because of an old error or request left behind.',
      'Stuck and Failing are a quiet mark on the chat row. They no longer raise Needs you.',
      'A message and its answer show once. They no longer repeat under Continued on its own.',
    ],
    behind: [
      'Settings rows in two columns, a larger type step on Home and a default Details tab were left out.',
    ],
  },
  {
    version: '0.1.71', date: '2026-11-02',
    headlines: [
      'Labs says what Limited means, shell commands sit in one group, and a data folder that cannot be listed says what to do next.',
      'Settings stays one readable column, the Guide has a close button, and Archive is a row on Data.',
    ],
    new: [
      'The mode menu shows Ask first, Accept edits, Plan only and Bypass. Auto and Don\'t ask are under More modes.',
      'The project list header is one menu. Panel tabs keep their names. Glance and Compact tiles stay short.',
      'Grok, Cursor and Antigravity show how much of the plan is used',
      'The usage bar lists each of those CLIs with a percent, when it resets, and a small bar. Cursor shows Plan, Cursor Models and Other Models. Gemini still says to run gemini.',
      'Each chat title shows weekly, 5-hour and context left.',
      '⌘K finds words inside chats, and shows the matching line with the chat and project.',
      'Tick a box on a limit card to continue that chat when the limit resets',
      'When a chat stops at a usage limit, the card has an unticked box: Continue this chat when the limit resets. Tick it and one Continue message is sent at the reset time. The card then says when, with Undo. Nothing is sent until you tick, and it does not repeat. A closed app does not continue the chat.',
      'Answers draw diagrams, and tables, code and long lines stay readable on a wide window and on the phone.',
      'Long chats fold finished sub-agents into one row, mark what arrived while you were away, and jump between your prompts.',
      'Idle or finished sub-agents share one row, “3 sub-agents finished”, in the transcript and in Background work. Running ones stay on their own. Open the row to see them.',
      'Coming back to a chat that gained messages while the window was away, or while another chat was in front, shows “New since you left” above the first new line. The transcript stops there once.',
      'A thin rail of ticks sits beside a long chat, one per prompt you sent. Click a tick, or press ⌘↑ / ⌘↓ while the message box is empty, to jump between them.',
      'Hovering a project tab gets that chat ready, and the tabs beside it stay ready.',
      'A chat with merge conflicts offers Resolve with its CLI, which fills the message box and waits for you. The terminal menu has Reset terminal. An old chat copy can drop its dependency and build folders after you confirm.',
      'Phone chat shows real formatting: headings, lists, tables, and code you can copy.',
      'On the phone, a chat stays where you are reading, finished steps fold into one line, and Send says when the Mac cannot be reached.',
      'On iPhone, the tab bar sits above the home indicator, Back returns to the screen you came from, and Settings shows your Mac.',
      'Tabs have an icon and a name. Sheets drag closed. The pairing camera shows a frame, a light, and a clear screen when the camera is off.',
      'On the phone, lists show skeleton rows, empty screens offer one action, search keeps filters tucked away, and a finished answer reads as a short summary.',
      'Needs you stays a plain card with an amber heading and one dot. A risk word sits on the title line.',
      'Search is one 44-point field. Filters open from one button, and a match is marked in the snippet.',
      'Usage shows how much is left on a bar you can see, and the inbox glance is a meter you can tap.',
      'A ring beside Send shows how full the context window is. Click it for what fills it.',
      'The mode menu shows an icon, a title and one sentence for each mode. Bypass is amber.',
      'The model menu has a search box, one line about each model, and an Effort row.',
      'Each CLI shows its company mark on chats, accounts, usage and the phone',
    ],
    improved: [
      'Chats, accounts, usage, the model chip and the phone show the company mark. Claude and Cursor no longer share a C, and Gemini and Grok no longer share a G.',
    ],
    fixed: [
      'Each Labs row says what Limited means before you choose it.',
      'Settings, Chats: shell commands are one group. The switches line up on the left, and Reset sits on the group.',
      'Settings, Data: when the data folder cannot be listed, the message says to use the usual folder, or one that already holds this app\'s files.',
      'CLI path rows share one layout: Detect in the same place, and a missing command on the left.',
      'Reset on a setting shows only after you change it.',
      'Shared context hides project rows until the switch is on, and hides remove-everything until something was written.',
      'This window\'s display size no longer offers Auto next to Same as everywhere.',
      'A long setting explanation stays on one line until More.',
      'The weekly prompt bars show their numbers, and a stat\'s note can wrap to two lines.',
      'Stop sits on the background job\'s own row, and the time uses one form.',
      'Tool servers, Gemini\'s edit mode and the About page no longer use internal names.',
      'A started chat keeps the CLI name on the composer. Effort hides when the model has no effort setting, and gives up its word first when the bar is tight.',
      'An empty chat still has its header, and the header names the CLI.',
      'A message that did not send is shown in red, with Retry as a button.',
      'While a turn runs, the hint says send or queue, and interrupt. The limit card\'s way out reads Switch CLI.',
      'The project list header no longer shows a flask and a folder button. New sandbox and Add a folder are in that menu.',
      'Settings in the sidebar has its name. Archive hides when it is empty.',
      'Chats that are not in a project are labelled No project, with a count.',
      'With no project open, the sidebar says No project is open.',
      'Right-panel tabs keep Files, Browser, Diff, Terminal and Details from 360px wide. Details uses its own icon.',
      'The file filter sits in from the edge. An empty folder says Folder is empty.',
      'Open in my browser and Attach page to chat are in the browser More menu, so the address field has the room.',
      'The usage panel no longer says when the next check will run.',
      'A chat in the command palette shows the same status mark as the sidebar.',
      'Glance and Compact tiles are only as tall as their content. Add project is labelled.',
    ],
    behind: [
      'The Bypass card on home only, Labs links, Diagnostics as its own section, the way back from the time page, Connections, and Pair a phone were already in place.',
      'S16 row Reset, S19 page shift and S21 self-named tabs were already fixed or were a capture artefact on the current build. S13, S15, S20, S23, S24, S25, S26, S27, S28 and S29 are the changes in this pull request.',
      'While the work fold is open, the extra live line under the chat is hidden. Closing a composer menu puts the cursor back in the message box.',
      'Reviewed findings D8, D13, D22, D23, D24, D25, D26, D28, D29, D34, D35, D37, D39 and D40 against the current build. Mode badges, the extra New chat row, the awake note, tab close-on-hover and the tiles empty-chat line were already fixed.',
      'The line uses the same plan-window rules as the usage bar. A credit never leads it. A click opens the usage panel. It stays hidden until a report exists.',
      'The palette asks the existing message index after a short pause, caps the rows, and says it is searching only when that lookup is slow.',
      'The timer is kept in memory in the app process only. It is not written to the database.',
      'A mermaid fence loads a bundled renderer only when one appears, draws inside a sandboxed frame, and stays a code block if drawing fails.',
      'Tables scroll sideways with the first column stuck. Code scrolls on one line until Wrap lines is on. The phone web app draws the same kinds of blocks. The native phone app still shows fenced code as plain text.',
      'A hover that leaves before the short wait is cancelled. At most three projects keep a hover-loaded page. Nothing is written and no agent is started.',
      'Reset terminal sends mode-reset sequences to the terminal only. Reclaim removes named install and build folders, and only after the list still matches.',
      'Tables scroll sideways with the first column held in place. Diffs keep line numbers and a full-row tint. A code block that is still arriving stays a code block. Long-press an answer to copy or share it.',
      'The phone thread is a virtualised list. A 300-message fixture is covered by the phone core tests.',
      'RPC failures show a plain sentence, with the raw text behind Details. The model chip uses the name from the Mac.',
      'The phone keeps its own back stack instead of a second native navigator. CLI rows use the existing two-letter marks.',
      'A result on a project opens the same summary as the Results list. Web phone Usage and Settings already open once the Mac omits the finished Labs row. A result card treats a trailing stop as the same sentence as the reply.',
      'The ring uses the used and limit the CLI already reports after a turn. Category rows appear only when the CLI sends them (Claude Code, the same names as /context, checked on 2.1.295). Other CLIs show used and limit only.',
      'The open change that puts weekly and 5-hour beside the chat title also draws a context percent there. This ring is the place for that figure. The header should keep plan windows only. This change does not edit the header.',
      'Approve for me opens Trust. It is the approvals judge, not a chat mode.',
      'Cmd+. still stops the turn. Shift+Tab still cycles Ask first, Accept edits and Plan only.',
      'Descriptions come from the CLI\'s own list. A list with only ids says so, instead of a made-up line.',
      'One icon registry in the protocol package. Marks are bundled. API key, subscription, MCP, terminal and browser use plain geometric marks.',
    ],
  },
  {
    version: '0.1.70', date: '2026-11-02',
    headlines: [
      'On the phone, a swipe can no longer allow a request. Allow waits five seconds so you can undo it, and a riskier request shows the exact command before it sends.',
    ],
    behind: [
      'Needs you, Running and Done use the same words as the Mac. Allow and Deny stay in that order. The sheet behind a confirmation dims with black, including in dark mode.',
    ],
  },
  {
    version: '0.1.69', date: '2026-11-02',
    headlines: [
      'Six finished features left Labs and stay on. A Labs direction opens the real settings page.',
      'Trust has one way to start a new chat, and one Answer for me choice.',
    ],
    new: [
      'Usage cards name the CLI, Diagnose speaks plainly, and a dark selected choice is easy to see',
      'On the phone, Alerts says whether alerts are on, and the message box looks ready to type.',
      'Settings, Phone: Pair a phone turns access on when no phone is paired.',
      'The chat is calmer: one Bypass warning, the model chip no longer says Auto, the cost line above the box is gone, a failed usage check no longer contradicts itself, a limit is said once, and a failed or limited chat shows on its row.',
      'Home shows one next step when nothing is open, and the extra terminal link, hash, and repeated buttons are gone.',
    ],
    fixed: [
      'Labs no longer points at Settings > Diagnostics > Supervisor or Settings > Trust & permissions. Those words are now Settings > About > Diagnostics and Settings > Trust, and each one opens that page.',
      'Settings > Trust: New chats start in is one control (Last used, Ask first, Accept edits, Bypass). The old second switch and the Default permission mode menu are gone.',
      'Answer for me is the wait on Trust, including Wait for me. The Labs switch for the same thing is gone.',
      'The Start new chats in Bypass card shows on the home page only.',
      'A usage card no longer repeats its own name, and a failed check with no figures says it could not read usage instead of claiming the last figures are kept.',
      'Diagnose says who is signed in in plain words, dates the check in UTC, mentions Repair only when a Repair button is there, and tucks the raw report under Details.',
      'A missing CLI tells you to set its path on Accounts, in the box above the account list.',
      'The selected choice in a dark segmented control is a light pill on a dark track.',
      'Diagnostics and Shortcuts are their own settings sections. Connections lists tool servers and links to Accounts and Phone.',
      'The Alerts page hides the category list until this phone is subscribed, then says Alerts are on.',
      'The message box and Start chat box use the card colour, and a chosen mode fills the row.',
      'The home title lines up with the list when there is no Back button.',
      'A finished answer does not repeat the same sentence under Result.',
      'Bypass is described once.',
      'The model chip says Default model, or the model it resolves to. Auto stays the permission mode.',
      'A usage check that failed no longer says Used with no number and Checked just now.',
      'A limit is one card. The transcript says Stopped at limit. Send sets a reminder instead of sending.',
      'A chat that failed to send shows an error mark. A chat at its limit shows an amber dot. A working chat\'s mark is the working colour.',
      'An empty Home is Open a folder or New chat, and zero cards stay hidden. Open projects are listed when nothing else is waiting.',
      'The command list is taller and its footer wraps. A project that is open but not on the tiles says how many are left off.',
      'The awake note is an icon. The sidebar no longer prints the build hash or a New chat row under a project that already has chats.',
    ],
    removed: [
      'Supervisor, Next-step chips, Spend alerts, Try it N ways, Background agents and Found folders are no longer Labs switches. They stay on. Spend amounts stay in Settings > Usage. Where Found folders looks is on the Found folders tab.',
      'Reset no longer sits on a setting that is already at its default.',
      'The cost line above the message box. The same figures stay on the Usage page.',
    ],
    behind: [
      'Those six ids are finished: a stored Off or Limited does nothing, and there is no second way to turn them off.',
      'The time page has one way back to Diagnostics. Third-party notices keeps a single back link.',
      'Usage and Settings were already reachable after the finished phone screens shipped on. The review captures were from before that.',
      'The inbox already has New chat, Usage and Settings. Mode names already come from the same list as the Mac. Project chat counts already use the Mac\'s chat list.',
      'Sidebar order on open was already frozen to latest activity. A highlighted row already follows the open chat.',
      'Details no longer shows the Layers or Sub-agents tabs. Usage keeps one Re-check all.',
    ],
  },
  {
    version: '0.1.68', date: '2026-11-02',
    headlines: [
      'The message box can use a small set of vim keys, off until you turn it on',
      'The phone opens on the newer inbox, chat, screens and usage.',
    ],
    new: [
      'Settings, Chats: Vim keys in the message box. Esc is normal mode, i a A I and o type, and Enter sends only while you are typing.',
      'A Needs you row has Later. It snoozes that chat on the Mac until the chat replies. A Mac that cannot snooze yet leaves the row as it was.',
      'What\'s new says what you will see, and what stayed behind the scenes.',
      'Each version in What\'s new has two groups: You will see this, and Behind the scenes.',
    ],
    improved: [
      'Background agents: Peek shows the last lines of a session without opening it. Sending a message from that view is not available, because the Claude CLI has no reply command.',
      'Sign-in, Plan, Usage, Folder, Route and Share my setup are the only names for those account ideas.',
      'A finished report is checked for console errors and an empty main area, and the check prints one pass or fail line.',
      'The newer phone screens are on when the Mac no longer lists those Labs rows. An older Mac that still says Off, or that cannot answer, keeps the older screens.',
      'Behind the scenes, a script can build a work ledger page from pull requests, releases, tickets and Actions spend. It is not a screen in the app.',
      'Behind the scenes, pull request checks skip the long test jobs when the change is only docs, design notes, changelog fragments, or scripts those checks do not run. The required checks still report success.',
    ],
    fixed: [
      'The usage page and the bottom bar say Not reported, with the command to run, for a tool that cannot report a plan window. That is no longer shown as a failed check. When a report has no 5-hour window, the page and the bar say No 5-hour window reported.',
    ],
    behind: [
      'A changelog fragment can mark a line as behind the scenes, and the check accepts that mark.',
    ],
  },
  {
    version: '0.1.67', date: '2026-11-02',
    headlines: [
      'The usage bar leads with your weekly limit, and the cloud credit is named and kept out of the headline.',
    ],
    fixed: [
      'Project tiles keep the sidebar and the project list over the board.',
      'Glance and Compact show the chat\'s last lines, and a paused Full tile shows them too.',
    ],
  },
  {
    version: '0.1.66', date: '2026-11-02',
    headlines: [
      'Project tiles can move to the other screen, swap when one is dragged onto another, and resize by dragging an edge between one cell, a wide cell, a tall cell, or both. Double-click a tile header, or use its menu, to maximise it. Escape puts it back. Each screen remembers which tile is maximised. The menu bar and the command palette do the same. A moved project keeps its chats.',
    ],
    fixed: [
      'Return to chat reads Gemini\'s mode from the words the terminal shows, and an Always allow question still on screen asks you instead of changing the mode.',
    ],
  },
  {
    version: '0.1.65', date: '2026-11-02',
    headlines: [
      'A background job is listed once, and Return to chat keeps the mode the terminal showed',
      'A message that did not send is tried again, in order, when you send the next one.',
    ],
    fixed: [
      'A job already in Background work is not also a card in the thread. Its progress line stays on that row: the model-written line, or the step it is on when there is none.',
      'The line that says you are nearing a usage limit no longer repeats the percent from the usage bar.',
      'Return to chat reads Gemini\'s approval mode, and a bypass question still on screen asks you instead of changing the mode.',
      'If a message fails to send, the next one retries it first. If that fails again, both stay visible and one Retry sends them in order.',
    ],
  },
  {
    version: '0.1.64', date: '2026-11-01',
    headlines: [
      'Background jobs a chat starts are remembered and found again after IDX restarts.',
      'The phone shows a full result, starter prompts, and a usage line.',
    ],
    new: [
      'Settings > Accounts > Diagnose now shows, for each account, whether its folder is there and readable, whether each linked part of your setup still points at your own copy, who the CLI says is signed in, the plan line and when it was last checked. Each problem gets one plain next step. It only reads: it never signs in or changes anything.',
      'Where a fix is small, such as making the account folder again or putting a link back, Diagnose offers a Repair button that shows exactly what it will do and asks first.',
      'Each background job is remembered with its process group and start time, so after a restart IDX picks up the ones still running and never mistakes a different program that reused the number. Stop asks first and ends only that job, and does nothing if it cannot confirm the job is still the same program. The setting for this is gone: it is always on.',
      'On the phone, a finished chat opens as what happened, why, what is left, the checks and the files, with one next step.',
      'New chat offers starters that fill the box. They do not send until you press Start. The model list from the Mac is there when the account has one.',
      'The inbox and Activity show the fullest usage window the CLIs reported, and that line opens Usage.',
      'Each account shows its plan window, or a plain reason when that CLI cannot.',
      'The weekly limit comes first, then the 5-hour window. A cloud-session credit is labelled Cloud session credit, and the raw name stays in the tooltip. Grok, Cursor and Gemini name the command you can run yourself. Antigravity is read with its own usage command when you check or when a chat on that account replies.',
      'A full live run no longer starts every suite at once, so the Mac stays usable.',
    ],
    improved: [
      'A development build shows DEV in the window title, and the sidebar footer names the commit and how old main is.',
    ],
    fixed: [
      'Live suites run in a small pool, one runner at a time. A second run stops and names the owner process unless you pass --queue. Suites wait when the Mac is already busy, and they start at a low priority. scripts/live/stop-all.sh ends that run and leftover processes from this checkout.',
      'In a development build, the sidebar footer names the commit and how old main is, and that line stays readable on hover when the sidebar is narrow.',
    ],
  },
  {
    version: '0.1.63', date: '2026-11-01',
    headlines: [
      'A chat on another branch shows that branch, and removing its copy keeps the branch.',
      'Undo a turn\'s file changes, and see why a line changed',
    ],
    new: [
      'Settings > Connections shows each account, the tool servers saved in each project, phone access, and the installed CLIs. When something is missing or old it names one next step. It only reads. It does not sign in or change anything.',
      'A chat that works in its own copy, or on a branch other than the default, shows a small branch badge in the header and the sidebar: the name, whether it is clean or unsaved, and how far ahead or behind.',
      'Settings > Project settings > Setup command is one line (for example pnpm install). It runs once when a chat starts in a new copy. The output sits in a collapsed Worked row. If it fails, the chat still starts.',
      'Removing a copy lists exactly what is unsaved or not pushed, refuses while a chat in it is working, saves unsaved work onto the branch first, and always keeps the branch. Undo lasts 10 minutes.',
      'Undo this turn (in the Rewind panel) puts back only the files that turn changed. It lists every file, shows what undoing does to each one, and lets you leave files out. A file that was changed again since, by a later turn or by hand, is named and never put back. Your files are saved first, so you can undo the undo.',
      'In the Diff panel, click a line to see which turn last changed it: the turn number, what you asked, the agent\'s own words about it and when, with a link that jumps to that turn in the chat. A line from before any saved turn shows the project\'s own git commit. It only reads, runs no model, and nothing leaves your Mac.',
    ],
    improved: [
      'Several projects in one window is always on. Each tile can be Glance (the name, a status dot and one line), Compact (the last few lines, read only) or Full, and that choice stays with the project. Each screen keeps its own arrangement, including two screens of the same size. A tile that is not in front pauses its live stream and shows it again as soon as you focus it.',
      'One chat now shows one number for what is running in the background: the chat header, the Background work list, the sidebar and the line under the chat all say the same "N running".',
    ],
    fixed: [
      'Return to chat after working in the terminal now shows the mode the terminal ended in (for example Plan after Shift+Tab), so the mode on screen matches the CLI.',
    ],
    removed: [
      'Settings no longer has a switch for several projects in one window. The tiles are always available.',
    ],
    switches: [
      'A copy per chat',
    ],
  },
  {
    version: '0.1.62', date: '2026-11-01',
    headlines: [
      'One way to do each finished thing.',
      'A file opens in the same place and looks the same everywhere in the right panel.',
    ],
    new: [
      'The simpler layout is the only layout. Put away is the only way to set a chat aside.',
      'Help > Guide, also in the command palette and in Settings > About: a short guide to windows and projects, chats and drafts, approvals and trust, Needs you, usage, the phone, Labs and shortcuts. Each key is read from the shortcut list, and each section opens its Settings page.',
      'Lessons warn you when a new one says the opposite of one you already saved. You see both side by side and choose to replace the old one or keep both. The old one is never deleted.',
      'Lesson search ranks the best match first. It looks at the title, the text and the tags, prefers newer lessons a little, and ranks settled ones lower. Lessons can have tags.',
      'You can attach evidence to a lesson from the chat in front: a message, a file or a command with its output. Each one links back to the chat.',
      'Copy as context puts your best matching lessons in the message box. You read it and send it. Lessons are never added to a chat by themselves.',
      'Settings, General, Files open in: choose whether a click on a file opens it in Details (the default) or in the Files tab.',
      'Settings now has a Shared instructions page. Claude Code reads your CLAUDE.md; Gemini CLI and Cursor did not. For your own instructions (all projects) and for each project, the page shows whether each CLI is in sync, out of date or not set up, and one button per CLI previews the exact lines and sets it up. Your CLAUDE.md is only read and never changed, nothing is copied, nothing is written until you press Apply, and every change is listed under Files changed with Undo. Grok already reads CLAUDE.md on its own, and Antigravity uses the Gemini file.',
      'One way to do each finished thing',
      'Usage shows on the bar and the Usage page. It refreshes when a chat sends or replies, and when you press Re-check.',
      'Finished features no longer have an Off switch. Spend alerts stay.',
    ],
    improved: [
      'A release build spends less time downloading what the build machine already has.',
      'You can ask the release workflow to build and print how long each step took, without signing or publishing.',
      'Read-only checks no longer ask: git in another folder, docker ps and image lists, version checks, and read-only MCP tools. Publishing, spending, force-push, deletes and secrets still wait.',
      'Reports built with the report kit can now be checked before you hand them over: a gate draws each one at three sizes and says what is wrong, and a catalogue page lists a folder of reports newest first with frozen copies. A separate command you run yourself adds a report summary to a Confluence page.',
      'A release build keeps the package store and the Electron download on the build machine, and fetches only the one commit it builds.',
    ],
    fixed: [
      'A file looks and works the same wherever you open it. The Files tab and Details now use one viewer, so the same file shows the same name, kind, tabs (Preview, Source) and buttons in both. A click on a file always opens it in the same place, Details, and a web page always opens in Browser. With no chat open, files show in the Files tab.',
      'After a restart, a Gemini chat resumes with the CLI\'s own session resume, and a terminal chat without hooks reopens in its folder with Interrupted: Continue instead of carrying on by itself.',
      'A project opened in its own window comes back after a restart or a crash, in the same place on the same display. Re-attach puts it back in the main window. A window that would open off-screen is moved onto a display that is there.',
    ],
    switches: [
      'Guide',
    ],
  },
  {
    version: '0.1.61', date: '2026-11-01',
    headlines: [
      'Finished features are now on by default, and Labs has its own place in Settings.',
      'Every finished feature is now on',
    ],
    new: [
      'Supervisor (Settings > Labs, on): watches every working chat by rules, with no model and no cost. It flags a chat with no progress for 10 minutes, three tool steps failing in a row, the same call made four times, or the chat budget crossed (Settings > General > Spend alerts). Settings > Diagnostics > Supervisor lists each flag with why, the spend rate and how long the chat worked versus waited on you, with a switch, a number and Reset for each rule. A flag also shows as one notification in the app and, if you allow it, one alert on your phone. It never stops or changes a chat.',
      'The context popover and Details can show what changed since the last turn: tokens, a skill or file, and a memory line. A compaction summary is kept and is not added to the chat.',
      'A card above Send can ask you to approve, edit or dismiss a new compaction summary or a hand-off before the next message. It never sends on its own.',
      'Settings has its own Labs section',
    ],
    improved: [
      'Labs switches you no longer need to turn on yourself start on.',
      'Every release now records what the iPhone app may ask your Mac and what it gets back, and a check fails the build if a later version removes or renames any of it, so an older iPhone app keeps working after a Mac update (and the new app keeps working with the last ten Mac versions).',
    ],
    fixed: [
      'Plan usage is one number per account. The bar in the sidebar is where it stays; the message box no longer repeats it, and the approaching line uses that same number only when the limit is first crossed in that chat. A reading older than 10 minutes says "as of" the time it was taken.',
      'A chat that needs you is named once: the header says Needs you, and the sidebar keeps the count. The extra approval line, the Approve pill and the repeated waiting line are gone.',
      'Project-card tests no longer build thousands of files, and they wait for git instead of the 5 second default when the host suite runs together. The search budget follows how busy the machine is, and the diagnostics test that counts project switches has time to start the host.',
      'A Gemini start that prints garbage or exits in silence is reported from the first process. A second Node boot no longer uses up the whole silence window, which on this Mac made that output look like a hang.',
    ],
    switches: [
      'Supervisor',
      'Context changes',
      'Context layers',
      'Review compaction and hand-off',
    ],
  },
  {
    version: '0.1.60', date: '2026-11-01',
    headlines: [
      'A reopened chat recap is a few short lines, and bold, italic and code in those lines draw as such.',
      'When a chat hits a usage limit, one calm card offers Wait, Switch account, or Continue in another CLI with a hand-off ready in the message box.',
    ],
    new: [
      'Settings > Labs > Sync check (Limited): a list in Diagnostics of where git, your chats, Jira and the docs have drifted apart: merged work with no ticket key, a chat with a ticket key and changes but no pull request, a merged ticket Jira still shows as not Done (only when Jira is connected), and app code changed with no docs. Each line opens the chat, pull request or ticket. It only reads; nothing is changed in git or Jira.',
      'Settings > Labs > Frecency (Off): the projects and chats you open most come first in the command bar and the New chat project row.',
      'Settings > Labs > Frecency (Off): IDX remembers how often and how lately you open each project, chat, file and web page, on this Mac only, and puts your habits first in the command bar, Go to project and the New chat project row. A better typed match still wins. Off changes nothing; Forget clears the list.',
      'Layered defaults (Settings > Labs > Layered defaults, Off): Settings > Working rules lists every built-in instruction and template (the working rules, the hand-off message to a fresh chat, the rules header) with where its text comes from: built-in, yours, or one project. Edit it for every project or just one, see what changed from the default, and reset it. Stored in IDX\'s own settings; nothing is written into your project folders.',
      'First-run setup: on a brand-new install, one skippable card shows which of your CLIs (Claude, Gemini, Antigravity, Grok, Cursor) are installed and signed in, lets you pick the one new chats start with, and shows that the theme follows your Mac and where your data lives. It only looks; it never signs in or installs.',
      'Fine tuning (Settings > General): ten behaviours that were fixed numbers now have a setting with its default and Reset: how long notices and Undo stay, how many notices show, the hover-text delay, how many lines of tool output and edits show, how many prompts the Up key remembers, and how many results ⌘K lists.',
      'Follow mode (Settings > Labs, Off): while a chat works, the newest step opens by itself and older passing steps fold.',
      'Follow mode: while a chat works, the newest step opens by itself and older passing steps fold, so you watch the work without clicking. Scrolling or clicking in the chat pauses it until the turn ends; a failed step stays open and your own open and close clicks always win.',
      'iPhone app (Settings > Labs > Phone chat v2): approvals show how risky they are, and the risky ones need a press and hold.',
      'iPhone app, Settings > Labs > Phone chat v2 (Off): the new Chat screen. Each step is a card you can open to read the change or the end of its output, the waiting approval stays above the message box, Low and Medium risk answer with one tap, High risk needs a press and hold and never offers always allow, and one sheet shows the model and switches the mode, with Stop and Continue.',
      'Close many at once: close other or all terminals, put away all finished chats of a project, each with the count and an Undo.',
      'A new "Open now" list per project shows its browser tabs, terminals, dev servers and chats with how long each has been idle.',
      'Project menu > More > Open now… lists everything a project has open: browser tabs, terminals, running dev servers and chats, each with its idle age where the app knows it. Close a tab or terminal, or put away a finished chat, right from the list.',
      'Right-click a terminal tab to close the other terminals or all of them. It asks first with the count (and says how many still run a command); Undo opens fresh shells in the same folder.',
      'Project menu > More > Put away finished chats puts away every chat of the project that is not working, waiting on you, pinned or in front, with the count in the confirm and one Undo. Nothing is archived or deleted.',
      'Settings > Labs > Close helper pages with their chat (Off): when you put a chat away, the Browser pages the app itself opened for it close too. A page you opened yourself never does.',
      'Phone app: New chat as one sheet, Results that tell the whole story, a Usage glance and a Settings screen (Settings > Labs > Phone: new screens).',
      'Settings > Labs > Phone: new screens (Off). On the phone: New chat is one sheet (project, CLI, model, mode and starter templates), a finished chat opens a detailed Result (what happened, why, what was not done, checks that ran, files, one next step), Usage shows each account\'s limits as the CLI reported them ("Unknown" when it reports none, never 0%), and Settings shows your Mac, alerts and appearance.',
      'Phone usage (Settings > Labs > Phone usage, Off): the phone gets a Usage screen with each account\'s plan windows as its CLI last reported them ("Unknown" where nothing was reported, never 0%), and an alert when a chat hits a usage limit. The alert says only the project, the chat name and "Hit a usage limit".',
      'Correct course: while a chat works, type what is wrong and press Correct course. IDX turns it into a short "Stop / Instead" note and sends it the safest way that agent allows (Claude reads it in the same turn, Grok queues it, Gemini and Cursor get it when the turn ends), then shows Correction queued, seen or applied. It never stops a running step; Redirect is still your own choice.',
      'Scheduled work: when a Claude chat has jobs waiting (/loop, CronCreate, ScheduleWakeup), a small list under the chat shows when each runs next and its prompt, with Cancel (asks Claude to cancel it).',
      'Limit card: when Claude, Gemini, Grok or Cursor says a usage limit or quota is reached, the chat shows one card with the reset time when the CLI gave one. Wait sets a reminder, Switch account lists your other sign-ins of the same CLI, and Continue in another CLI opens a new chat with a hand-off of this one in the message box. Nothing is switched or sent for you.',
      'Orchestration (Settings > Labs, limited to a few children at once): hand a task from one chat to a child chat on any CLI. A board shows each child with its state, CLI, model, time and last line; before a child starts, IDX checks the account\'s usage and asks only when it is near its limit; when a child finishes, its answer comes back to the main chat as one summary card. Nothing starts until you press Start child.',
      'New Grok chats can use the 500k context window (Settings > Grok). 256k stays the default.',
      'Every time Claude reports your plan usage (in a chat, or when asked) IDX keeps the reading with when it was taken, so pace and trends can be shown later. It stays on this Mac and follows the usage switch in Settings > Diagnostics.',
      'Re-check: ask Claude for an account\'s plan usage now, without starting a chat. If Claude cannot be read, the last figures stay and the reason is said in plain words.',
      'Settings > Labs > Keep usage up to date (Off): while IDX is open, asks each Claude plan account for its usage every 5 minutes, slower when Claude asks for a pause.',
      'Usage bar: one thin line along the bottom of the window shows each account\'s fullest usage window and when it resets. Click it for every window with an even-pace marker, when it was last checked, Re-check per account or for all, and which account has the most room. Unknown is shown as "Not reported", never 0.',
      'Settings > Usage: one card per account with its 5-hour and weekly use, when it resets, whether you are ahead of an even pace and when it would run out (marked Estimated), money spent on key-billed accounts with a credit left you can set, and a list of which chats used the most. Switch: Settings > Labs > Usage page.',
      'Settings > Grok > Context window: 256k or 500k. New Grok chats ask Grok for that size, and the context meter uses it.',
      'Next-step chips (Settings > Labs > Next-step chips, Off): after a Claude turn, the CLI\'s guess at your next message shows above the box. Tab puts it in the box, or click it; nothing is ever sent for you. Other CLIs show nothing because they offer no suggestions.',
      'Spend alerts: an API-key account tells you when a day, the month or one chat passes your dollar line (new installs: $10 a day, $50 a month; Settings > General > Spend alerts), and at the month line you can choose to be told or to stop new API-key chats. Chats already running are never cut off.',
      'Try it N ways (Settings > Labs, off by default): send one task to 2 to 4 agents, any mix of CLIs and accounts. In code mode each run gets its own copy of the project (a git worktree on the same starting commit; your folder is not touched); in research mode there is no copy and you compare the answers. A compare view shows each run\'s answer, changes, tests, time, cost and risk notes side by side. You keep one; discarding a copy saves its work to its branch first and keeps the branch. Open it from ⌘K.',
      'Behind the scenes: a new check keeps the test stand-ins for Claude, Gemini, Grok and Cursor in step with what the real tools send.',
      'Type a Jira ticket key in New chat to load its title and description from Jira, read-only (Settings > Labs > Jira and PR beside the chat).',
      'A chat shows its ticket and the pull request of its branch, with the state of its checks, in the header.',
      'Settings > Connections has a Jira card: your site, email and an API token. The token is sealed in the app\'s own database and sent only to your Jira site. A line under it says where each key lives.',
      'The chat header shows the ticket as a chip that opens it in your browser, and the pull request of the chat\'s branch with its checks (passing, failing or running), read through your own gh. Without gh or a sign-in, nothing shows.',
      'Lessons (Settings > Labs > Lessons, off by default): under an answer, "Save as lesson" keeps a problem and its fix on this Mac. Search them from the command palette (Lessons…); a newer lesson that contradicts an older one marks it disputed, and nothing is ever deleted or added to a chat by itself.',
      'Antigravity can report its weekly and 5-hour limits when you turn the switch on. Grok and Cursor still cannot.',
      'Settings > Labs > Health panel and chat timeline (Off): Settings > Diagnostics > Log health lists warnings and errors from the last hour or day, one row per message with how often, first and last seen, and a plain explanation where known. A warning that keeps repeating raises one notice. Details > Timeline lists a chat\'s start, turns, failed tools, approvals and waits.',
      'Settings has Read Antigravity usage, Read Grok usage and Read Cursor usage. Each is off until you turn it on. Antigravity reads the limits its own command prints. Grok and Cursor have no such command, so a check says they do not report usage.',
      'The iPhone app can show four tabs (Inbox, Projects, Search, Activity) and allow low and medium risk requests with a swipe (Settings > Labs > Phone app v2).',
      'Phone app v2 (Off): the iPhone app gets a tab bar. The Inbox splits into Needs you, Running and Done, each approval shows its risk (low, medium, high, question or plan), and a low or medium risk request is allowed with a swipe or the Allow button. High risk, questions and plans always open the chat. Activity lists what each chat did last. With the switch Off the app looks exactly as before.',
      'The iPhone app checks your Mac before it sends a pairing code, and asks the Mac its version every time it connects. A Mac that is too old for the app is told apart from a wrong code.',
      'How I use the app (Settings > Labs > Usage timeline, Off): under Settings > Diagnostics > Time, a map of the hours you are active, time by project and CLI, which panels, pages and shortcuts you have used or never opened, and where things got in the way or went quickly. Counted on this Mac only; nothing is sent anywhere.',
      'Background agents (Settings ▸ Labs, off by default): a project\'s menu can list the sessions the Claude CLI runs in the background, with name, start time, status and last line, open one in a terminal, or stop one after a question.',
      'Workflow rows (Settings ▸ Labs ▸ Workflow rows, off by default): a Claude Workflow run shows as one collapsed row with its name, declared phases, tokens and steps so far, and a link to its transcripts folder. What Claude Code does not report (current phase, per-agent progress, cost) says so.',
      'Gemini chats show the context meter from the CLI\'s own usage reports, and a reply Gemini starts on its own after an answer (or a command that finishes later) now appears instead of being dropped.',
      'Gemini runs commands through IDX (Settings > Labs, off): Gemini hands its shell commands to IDX, and a command that keeps running after the answer shows under Background work until it ends.',
      'Annotate (Settings > Labs > Annotate, on): in the Browser panel, the crosshair button (or Option+Command+A) lets you point at an element or drag over an area of the page, then Ask, Comment or Request a change. Ask and Request change add the address, selector, trimmed HTML, key styles, selected text and a cropped screenshot to your next message (nothing is sent for you), for any CLI. Comments are kept for that page, listed under it and can be marked resolved.',
      'Several projects in one window: lay up to six of a window\'s open projects out as tiles, each at Glance, Compact or Full density. Drag a tile header to reorder; one tile is focused and gets the keyboard; the layout comes back after a relaunch.',
      'Background work survives a restart (Settings > Labs > Background work survives restart, off): a background job a chat started with & is remembered (process, command, folder, start, chat). After you quit and reopen IDX, the ones still running are watched again; one that finished meanwhile shows as finished with its last lines of output. IDX never stops a job because it restarted.',
      'Settings > Labs > Cost bar (off): a chat header shows that chat’s cost and today’s cost from the usage ledger, only when a CLI reported a figure, labelled as an API-equivalent estimate. A turn with no figure says not reported. The prompt-cache countdown still appears only when the CLI reports how long the cache lasts.',
      'Phone app v2: Projects lists every project with what needs you and what runs, and opens to its chats, branch and recent results. Search finds chats and projects by name and messages by their text, with CLI, project, state and date filters.',
      'Details shows Layers for the open project: memory links, loaded memory files, git subjects and hand-off packs, each with its source, date and age. Two claims that disagree are marked, and a row older than 14 days is stale. Confluence stays Not connected.',
    ],
    improved: [
      'Gemini CLI 0.65.0 was checked live: a chat still starts, lists its models and finishes a short reply.',
      'When the iPhone app and your Mac are too far apart in versions, the app now says which one to update (with Try again and Use in Safari) and Settings > Phone shows a note for a phone that is out of date, instead of broken lists.',
      'If one list from your Mac contains something the iPhone app does not know yet, the app skips that one item instead of showing an empty Inbox, and each part of the Inbox loads on its own.',
      'The practice versions of the coding tools used in our tests are now compared with real recordings on every change, so a test can no longer pass against a shape the real tool never sends.',
      'The usage line above the message box now says when a plan limit will run out at your pace, for example "runs out ~3:55 PM, before the 4:40 PM reset", not only a percent.',
      'Releases are now cut by one script, so a version bump can no longer miss a file.',
      'Releasing a version is one checked command instead of a hand-edited list of steps.',
      'A permanent fault test runs on every change: damaged or older databases, rows the app cannot read, and CLIs that print garbage, hang, die mid-answer or send huge lines. Your messages are kept in every case.',
      'The background service log writes a message that repeats once and then one count line, instead of the same line over and over; the two chattiest info lines are now debug lines.',
      'Reports IDX writes for you can now share one look: a single self-contained page with a section bar, a short summary and key numbers first, charts, sortable tables that name their source and how sure they are, and Light, Balanced and Dark themes. This is a developer tool for now and changes nothing in the app.',
      'View > Right Panel lists a shortcut for each right-panel tab (Files, Browser, Diff, Terminal, Details). Pop out for the panel is that menu plus the one panel menu, not a separate button.',
      'Each change keeps its own What\'s new lines, so open changes no longer have to edit the same unreleased notes. A release joins those lines into the version.',
      'Permission modes use one set of words: Ask first, Accept edits, and Bypass. The old Autonomous name is Bypass. Bypass shows on the composer chip.',
      'Sidebar sections use sentence case: Needs you, Chats, and Other projects for the projects besides the one in front. The Projects count is spaced from the word. A chat the host says is working is listed under Working on Home.',
      'A silent background job is marked Possibly stuck only when it has also used almost no processor time. A job that is still working stays quiet.',
    ],
    fixed: [
      'A chat that is waiting for its next /loop or scheduled run is no longer stopped by the idle timer, which used to end the schedule.',
      'Recap, suggestion and summary lines no longer show raw markdown marks around words.',
      'In Bypass, kill -0 (only checks that a process is still there) and stopping the process id written in a file are allowed. A held command shows the held line first, with the reason beside it, and counts it as held.',
      'Phone app v2: Search results stay above the tab bar, so the last match is not hidden behind it.',
      'A chat shows one time, on its header, from its own clock. Work rows name the steps, and the live line no longer repeats that time.',
      'Settings offers Pair a phone, and its QR, only while no phone is paired. Remove the last phone and pairing comes back.',
      'A background job shows a plain name, whether it is running, how long it has run and its last line. The list stays folded to one summary. Stop is a labelled button that names the job and asks before it stops anything.',
      'The Browser panel address field stays inside its slot at the narrowest panel, so Open in my browser stays clickable.',
      'Sync check stays off until a project is chosen or the switch is On, so an empty Limited list is not reported as a run.',
      'A queued child reports how many are ahead of it, and the Orchestration cap counts a child from the moment it starts until its turn ends.',
      'Project tiles use the full window width, and Full on a tile opens that project\'s chat in the tile.',
      'The usage bar panel\'s Re-check all control has the same name as the one on the bar.',
      'Continue in another CLI still opens a hand-off draft when the chat memory record is Limited, the Usage page lists an account added after the window opened, and a phone alert tap that already opened does not send the phone back to that chat on the next reload.',
      'A page screenshot in a hidden or minimized window is taken from a rendered frame instead of waiting on a frame that is never presented. The Open now list no longer asks for dev servers before a project is open.',
      'The release checks follow the step row, a Gemini chat that loses permission to run commands, and the sub-agent fold\'s own wording.',
    ],
    switches: [
      'Limit card',
      'Jira and PR beside the chat',
      'Phone app v2',
      'Keep usage up to date',
      'Next-step chips',
      'Spend alerts',
      'Correct course',
      'Try it N ways',
      'Usage bar',
      'Scheduled work',
      'Usage page',
      'Lessons',
      'Phone chat v2',
      'Close helper pages with their chat',
      'Phone: new screens',
      'Phone usage',
      'Orchestration',
      'Frecency',
      'Layered defaults',
      'Usage timeline',
      'First-run setup',
      'Follow mode',
      'Health panel and chat timeline',
      'Sync check',
      'Background agents',
      'Workflow rows',
      'Gemini runs commands through IDX',
      'Annotate',
      'Several projects in one window',
      'Background work survives restart',
      'Cost bar',
      'Context layers',
    ],
  },
  {
    version: '0.1.59', date: '2026-10-31',
    headlines: ['Simpler IDX: one Put away for chats you want out of the way, no Watch list, one line under each chat, a shorter chat menu and Settings in 9 sections.', 'Rewind can put a project folder back to how it was before any turn, in every CLI, and undo that (Settings > Labs > Reply snapshots).'],
    new: [
      'Autonomous: new chats can start in a mode that runs without asking except for the held list (publishing, spending, secrets, deletes outside the project). It is the default for new installs; existing installs get a one-time offer. Settings > Labs > Answer for me when away makes IDX pick the recommended option of a simple agent question or plan after a wait (3 minutes) while you are away, with a note in the chat you can change.',
      'Settings > Labs > New look (Off): the first step of the new look. New colours (blue for working, finer lines and a Balanced theme between Light and Dark), the Inter and JetBrains Mono fonts that now ship inside the app, and Display size Large on a 4K window. It flips at once, without a restart; Off keeps the look you have today.',
      'Put away a chat from its menu, the chat header or the command bar: until it replies, 1 hour, this evening, tomorrow morning, or a time you pick. It folds into one quiet "N put away" row under its project, with Bring back. A chat that needs you is always listed.',
      'Chats you parked with Done with this, and come-back reminders still in the future, are moved into Put away once. Nothing is deleted.',
      'For the next 7 days, Settings > General and the command bar have "Use the old layout", which brings every old control back with its old setting (Settings > Labs > Simpler IDX turns it on again).',
      'Settings > Labs > Reply snapshots (Limited to the projects you pick): IDX saves the project folder at the start and end of every turn, for every CLI, in its own data folder (nothing is added to your folder; files over 50 MB and .env files are left out; kept 30 days). Rewind then offers "Restore files to before this turn" in any chat, and the restore can itself be undone. When a second chat starts editing a folder another chat is editing, it says so.',
      'Home: the page a window opens on when no chat is in front (and in the sidebar and ⌘K). It lists what needs you, unread replies and pull requests to look at, what is working, the last chats you touched with what you last asked, old folders holding unsaved work, and the tickets your chats name. Nothing on it moves while your pointer is there. Projects stays one click or ⌘0 away.',
      'The coming iPhone app looks and feels like an iPhone app: a pairing screen with three short steps, a calmer Inbox where only Needs you stands out, and bigger Allow and Deny buttons.',
    ],
    improved: [
      'The chat recap at the end of a chat now also shows the latest turn\'s summary (what failed, what was fixed, what still runs) and, for a big chat idle over an hour, how much the CLI would re-read. A chat used a moment ago shows just the summary.',
      'One set of words for what needs you: tags say Needs you or Working, and Not sure only for a terminal chat that cannot tell.',
    ],
    removed: [
      'Done with this, Park chats not used for, Snooze, Wake now, Come back to this, Clear come-back flag and Mark as handled are now Put away and Bring back.',
      'The parked and snoozed rows under each project are now one "N put away" row.',
      'The Watch list, the Over and Waiting alerts, Expect this to take or cost, and Snooze Watch alerts are gone. Stuck and Failing still show in Needs you.',
      'The Your turn filter and the Your turn first chat order are gone: Needs you lists those chats.',
      'The about line, the second line, the "did" line and the chips on chat rows are now one line under the title, with one switch (Settings > Chats). The chips stay in the chat header.',
      'The end-of-turn card under each long turn is gone: the latest one is in the recap card. The Reopen cost hint switch is gone: its line is always in the recap.',
      'The chat menu is shorter: Rename, Pin, Put away, Fork, Retry, Pop out, Copy, More, Stop, Rewind and Archive. Copy actions are under Copy.',
      'Settings has 9 sections instead of 15 (General, Chats, Appearance, Accounts & CLIs, Phone, Rules & memory, Trust, Data, About); rarely changed rows are under Advanced. The Chat header and Show usage of each turn switches are gone (the header always shows; usage is on hover).',
      'The clock in the sidebar and Settings > Time are gone: open Where did my time go from Settings > About > Diagnostics or the command bar.',
    ],
    switches: ['Reply snapshots', 'Simpler IDX', 'New look', 'Answer for me when away'],
  },
  {
    version: '0.1.58', date: '2026-10-31',
    headlines: ['Bypass now still asks before publishing, deploying, spending, force-pushing main or deleting outside the project.', 'Chat memory record (Settings > Labs): IDX can write down what each chat is about, kept on this Mac, for the projects you pick.'],
    fixed: [
      'Bypass used to run everything except a secret leaving the Mac. Now publishing, deploys, spending, force-pushing main, deleting outside the project, admin rights, killing processes by name, changing safeguards or shell start-up files and running downloaded scripts wait for you, and the card says why. Everything else keeps running without a card. After you allow the same kind 3 times in a project, it offers once to stop asking there (never for spending, secrets or deletes outside the project). The list is in Settings > Trust & permissions.',
      'Bypass now also asks before deleting a path it cannot work out (for example rm -rf $X/) and before running a script that curl or wget just downloaded in the same command.',
      'When a new chat\'s CLI hangs or fails to start, the "could not start" screen now appears after one wait instead of two, and Retry always works.',
      'On a busy Mac, going Back or Forward between projects could flash the project you had just left for a moment. It no longer does.',
    ],
    new: [
      'For a second machine: the IDX engine can now run on its own on a Linux computer, with no app window, reachable only from that computer or your Tailscale network. Saved keys use the system keyring there, or a clearly marked owner-only key file. Connecting the app to it comes next.',
      'Sub-agents are easier to follow. A chat that started sub-agents or background jobs gets a small closed fold under its row in the chats list ("3 sub-agents · 1 running"); open it to see each one\'s name, what it was asked, its CLI, state, time and last line. Details has a new Sub-agents board for every chat open in the window, also in ⌘K as "Show sub-agents and background jobs". It only opens when you ask, refreshes about once a minute, and a CLI that does not report sub-agents says so.',
      'Phone: a finished answer ends with a short result card: its first sentence or two (taken from the answer, never rewritten), the files it changed, and See changes, a read-only view of the diff. Home lists what finished while you were away, with Clear.',
      'Phone alerts stay quiet while you are using this Mac. If a chat still waits on you when you step away (2 minutes without keyboard or pointer, or the screen locked), the alert arrives then.',
      'With Chat memory record on, a chat\'s menu and ⌘K have Fork to another CLI…: pick the CLI, account and model, and a new chat opens in the same project with a hand-off message in the box: what IDX recorded (each line with its source), the last turns word for word and where the full transcript is. Nothing is sent until you press Enter. The two chats link to each other in Details > What IDX knows. Claude to Claude still uses Fork chat, which keeps the whole history.',
      'A usage strip at the bottom of the sidebar shows, for each account, how full its current usage window is, when it resets, and a small mark where you would be if you spread your use evenly over the window. Click it for every window of every account; a CLI that does not report usage says "Not reported". Settings > General > Usage strip moves it to the top bar or turns it off.',
      'On a Claude chat, a quiet "cache warm ~12m" after each answer counts down how long Claude still has the chat saved (so the next message is faster and cheaper), then says "cache cold". It uses the saved-time Claude reports for that chat and stays hidden when it does not report one.',
      'Settings > Labs > Chat memory record (Limited to the projects you pick): after each turn IDX writes down what the chat is about: your goal, approvals you gave, open items, files touched, notable commands and how they ended, tickets and pull requests, and where it stands. Details > What IDX knows shows it per chat or for the whole project; every line says where it came from and opens that message. Pin, edit or delete any line; your edits stay. Rules only, no AI, nothing leaves the Mac.',
      'Settings > Labs > Found folders (Off): lists folders you worked in but never added, from your home folder (to 4 levels, or the folders you choose) and from what each CLI remembers, as a Found folders tab on the Projects page. Each shows what it is, its last activity and which CLIs used it; a repo\'s worktrees are grouped under it and copies of the same repo are flagged. Add as project, Ignore or Show in Finder; nothing is added or changed on disk by itself. It scans only when you ask and then slowly, a little at a time.',
      'A message you send while an agent works now shows a small "Delivered" chip once the agent has it, and it stays after a reload. With Claude Code, if the turn ends and it never replied to that message, IDX asks it once to answer, with a quiet note in the chat.',
      'New working rule "Short and answer-first" (on by default; edit or reset it in Settings > Working rules): result in the first lines, no recap, tables over prose, at most three questions each with a default.',
      'Where did my time go also suggests a worklog for each ticket and day: your time and the agents\' time side by side, a one-line comment, and Copy and Open ticket buttons. Nothing is posted anywhere and no Jira sign-in is needed. The first time you open a ticket it asks where your tickets live.',
      'Settings > Diagnostics has five new history cards: the last agent turns (long unfinished ones marked Possibly stuck), background jobs that stay listed after a restart, how fast you answer chats that need you (median and slowest 10%, on the Mac or the phone), releases and updates, and how much of each day IDX could measure.',
      'Settings > Diagnostics > Real CLI check: a daily test (Off until you switch it on) that sends one tiny prompt to each CLI you have installed, on your existing logins, and shows whether it still answers and whether it is newer than the version IDX was checked with. You can also run it yourself with pnpm smoke:real.',
      'Antigravity chats now have a Mode menu: Ask first, Accept edits, Auto (Preview), Plan and Bypass (agy\'s skip-permissions). Pick it before you start. On a running chat a change applies the next time Antigravity starts or resumes.',
      'Dev servers in the Browser start page: each one says which chat started it, shows "Left running" once that chat has ended, and has a Stop button. Stop asks first and ends only that server and what it started, never anything else.',
      'Your Mac is ready for the coming iPhone app: it pairs by scanning the same code as the web phone app and keeps its key in the iPhone Keychain. Removing a phone in Settings > Phone stops it at once, as before.',
    ],
    improved: [
      'Claude Code can no longer hang a turn on a wait with no end: a pause over 90 seconds, a wait loop with no cap, or a process check that matches itself is held back, with the reason and a capped form to use instead.',
      'The agent\'s "Expected: ..." line now shows as a small chip on the Worked line instead of in the reply, and a very long reply shows its first block with the rest folded under "Rest of reply". Nothing is cut or rewritten; Copy answer still copies everything.',
      'A compaction now shows as one quiet row, "Context compacted · 75.8k→13.3k tokens", that opens to who started it and the hooks that ran after it. The typed /compact and the hook lines no longer show as separate blocks.',
    ],
  },
  {
    version: '0.1.57', date: '2026-10-31',
    headlines: ['The model menu now shows each CLI\'s newest models first, with older ones under More models.', 'Settings > Labs switches for new features, and Settings > About > Install previous version to go back one release.'],
    new: [
      'Chats started elsewhere: each project lists the chats Claude Code, Gemini, Grok, Cursor and Antigravity saved for its folder outside the app (in a terminal or another app), newest first, with the CLI, date and size. Preview one, Hide it, or Open in IDX: the next message continues that same conversation in the same folder. A quiet "N started elsewhere" row sits under the project\'s chats, and the project menu has Chats started elsewhere….',
      '⌘K search also finds words in chats started elsewhere, tagged with their CLI; Enter shows that chat so you can open it in IDX. The files of each CLI are only read, never changed. Antigravity keeps its messages in a format the app cannot read, so only its title and preview are shown and searched.',
      'Every chat now says which CLI it runs on in the same small mark everywhere: the chat header (always), the command bar, the chats list, Needs you and your phone. Hover it for the CLI, model and account. Settings > Appearance > CLI marks can tint each CLI its own colour; monochrome stays the default.',
      'Projects page: each project now says what it is (the README heading and first sentence, or a manifest description), its stack, git remote and branch, and whether it is Active, Quiet (14 days) or Dormant (90 days). A folder with uncommitted changes, unpushed commits or no remote is marked "Unsaved work". A Dormant folder with nothing unsaved gets a quiet "Suggest archive" that only hides it in the app. Hover a project in the sidebar for the same card.',
      'Shared context now works with Claude Code in a project that has a CLAUDE.md: Claude ignores AGENTS.md there, so IDX asks "Let Claude read AGENTS.md?", shows the one line it would add at the top of CLAUDE.md, and adds it only when you say so. It is listed in Settings > Files IDX changed with Undo.',
      'Each chat now carries a few facts read from it on your Mac, with no AI and no cost: its ticket, branch, the folders it changed, the CLI and model, any pull request seen, and a line such as "7 files · +210 −40 · PR #123". They show as small chips in the chat header and on the second line of the chat row (Settings > General > Sidebar). In ⌘K, type ticket: or label: and a word to list just the matching chats.',
      'A chat whose title IDX made for you now starts with its ticket, then the title. A name you gave a chat is never touched.',
      'Settings > Labs: bigger new features will arrive here behind one switch each (Off, Limited or On). Turning one Off works at once, without a restart, and keeps what it made. The first two, Auto-archive old chats and Reopen cost hint, come with this version.',
      'Settings > About > Install previous version: goes back to the release before this one. When that version cannot read your current data, IDX first puts back the backup taken just before the update and lists exactly what is lost (chats since then) before you confirm. If the built-in updater cannot do it, it offers the DMG and a guided restore.',
      'The model menu shows each CLI\'s newest models first and puts older ones under More models, so nothing is lost. A chat on an older model still shows it, marked Older. Turn it off in Settings > General > Latest models first.',
      'Cursor chats can use Auto: Cursor\'s Smart Auto, where Cursor itself runs safe steps and asks you about the rest. Antigravity\'s Auto mode is passed through too.',
      'Opening a chat you left a while ago (30 minutes by default) shows where it stands at the end: what you first and last asked, the start of the last reply, files changed, whose turn it is, how long it sat, and the ticket or pull request it names. Everything is quoted from the chat; nothing is rewritten by a model.',
      'From that card: Continue, Done with this, or Fresh with hand-off, which opens a new chat in the same project on the same CLI with a hand-off message made from those quotes and where the old transcript is. Nothing is sent until you press Enter.',
      'While you type in New chat, up to 3 chats from the last 14 days that name the same ticket, branch or several of the same words appear under the box. Pick one to send your text there; ignore them to start fresh.',
      'Settings > General: switches for the chat recap (with its idle minutes) and for the New chat suggestions, both on, each with Reset.',
      'Settings > Labs > Auto-archive old chats (Off): folds chats idle for 7 days, or that merged their own pull request, into the parked row on their own. Never a chat that works, waits on you, is flagged, pinned or snoozed; any activity brings it back, and Undo is one click. Before you first turn it on, it shows what it would park.',
      'Settings > Labs > Reopen cost hint (Off): on the recap of a big chat idle for over an hour, says how much the CLI would re-read to continue and puts Fresh with hand-off first. A CLI that does not report its size says so.',
      'Where did my time go: a day or week view of your time in chats, the time agents worked, and how long they waited on you, per project, chat, CLI and ticket. Time nobody measured (idle, screen locked, Mac asleep, app closed) is shown as such, never as zero. Open it from the clock in the sidebar footer, the command bar or Settings > Time.',
      'Your time counts only while an app window is in front and you used the keyboard or pointer in the last 3 minutes. It stays on this Mac, records times and ids only, and follows the Record usage switch in Settings > Diagnostics, where the time ledger also has Export (JSON or CSV) and Reset.',
      'The chat header\'s time shows one more line on hover: your time, the agent\'s time and how long it waited on you in that chat.',
    ],
    improved: [
      'Every Mode menu lists all six modes for every CLI. A mode that CLI does not have stays in the list, dimmed, with the reason. Auto carries a Caution tag.',
    ],
    fixed: [
      'Back after moving between projects could return to the chat you had just left instead of the one before it. Back and Forward now follow the chats you really opened.',
      'A scroll up or down in a chat that curved sideways at the end could go Back. Only a sideways two-finger swipe does now.',
      'Redraw terminal could leave a scrambled screen as it was when the Mac or the program was busy. The program in the terminal now always gets the chance to repaint itself.',
    ],
    switches: ['Auto-archive old chats', 'Reopen cost hint', 'Chats started elsewhere', 'Found folders', 'Chat memory record'],
  },
  {
    version: '0.1.56', date: '2026-10-31',
    headlines: ['The Mac no longer goes to sleep on its own while a chat is working or a background job runs. The screen can still turn off.', '⌘K now searches everything said in every chat and every CLI, ranked, with the match highlighted.'],
    new: [
      'Snooze a chat from its menu, the chat header or the command bar: 1 hour, This evening, Tomorrow morning, Until it replies, or Pick a time. It leaves the list and folds into one quiet "N snoozed" row per project, where you can open it or tap Wake now.',
      'A snoozed chat comes back with the New reply dot at its time, or as soon as it replies. A chat that needs your approval is always shown, snoozed or not. Snoozes survive a restart, and one that came due while the app was closed wakes when it opens.',
      'Your phone shows snoozed chats in a quiet row too, with when each comes back and a Wake button.',
      'Keeps the Mac awake while any chat (Claude, Gemini, Grok, Cursor) is working or a background job runs, and lets go a few seconds after the work ends, when you quit, or if the background service stops. A small "Keeping the Mac awake" note in the top bar says when it is holding and why.',
      'Settings > General > "Keep the Mac awake while chats work": Always, On power adapter only (the default, so a MacBook on battery is never held up) or Never, with Reset. You can still sleep the Mac yourself: the Apple menu > Sleep and closing a MacBook lid still sleep it.',
      'Back and Forward between chats and projects, per window. Small arrows at the left of the chat header (dimmed when there is nowhere to go), ⌘[ and ⌘], or a two-finger sideways swipe on the chat. Your sidebar order never changes, your typing is not interrupted, and the Browser panel keeps its own Back and Forward when it has focus. The trail is kept when the window reopens.',
      'Search everything said, from ⌘K. Type a few words: results come from every chat in every CLI, archived ones too, best match first, with the match highlighted and the chat, project, CLI and date beside it. Enter opens the chat at that message and marks it for a moment.',
      'Narrow a search by typing in:project or cli:grok before or after your words.',
      'Settings > Data: "Index chat text for search" (on by default) and Rebuild index. The index lives only on this Mac, holds what you and the agent wrote (not tool output), and is built quietly in the background the first time.',
    ],
    fixed: [
      'A chat on a CLI that never answered waited 30 seconds and then said "timed out". It now stops after 15 seconds and says which CLI did not answer.',
      'A CLI that printed text IDX could not read, or closed at once without a word, showed a vague error. The failed-start screen now names the cause and shows the CLI\'s last lines, with Retry, Switch to Terminal, Choose another CLI and Copy details.',
      'One damaged saved window or popped-out view could leave the background service half started, so no windows came back and nothing said why. The damaged item is now skipped and noted quietly under Diagnostics, and everything else starts.',
      'If the background service does not report ready in time, you now get the Recovery screen with its last output, Retry, Open data folder and Copy details instead of a bare dialog.',
    ],
  },
  {
    version: '0.1.55', date: '2026-10-28',
    headlines: ['Agents no longer narrate the time and cost of the last reply, and are told never to claim a number, result or "done" they did not see.'],
    improved: [
      'The app shows the time of each turn itself; when the agent said what it expected ("Expected: about 8 minutes"), the Worked line sets that against the real time and marks a turn that ran well over.',
      'On an account billed per token, the Worked line also shows the turn\'s cost. On a plan no dollar figure is shown or handed to the agent: it is not a charge.',
      'New working rule, on by default: No unverified claims. Verify before done is now on by default too.',
    ],
    fixed: [
      'Confirmed that a chat marked Error by a failed background job loses the Error mark, in the sidebar, Needs you and on your phone, once you send again and it finishes a normal turn. The failure stays in the chat.',
      'Agents wrote lines like "Last turn was 8s and about $0.08" on quick answers, and once compared against an estimate that was never made. The hidden timing note now reaches the agent only after a real task and tells it not to report it.',
    ],
  },
  {
    version: '0.1.54', date: '2026-10-28',
    headlines: ['A message you send while Claude runs one long step no longer waits unseen: it says what it waits for, and Send now gets it read at once.'],
    improved: [
      'A message sent while Claude runs a long command now says what it waits for and for how long ("Waiting for the current step: Install … · 8m"). After 30 seconds a Send now button appears on it: the step moves to the background and keeps running, and Claude reads your message right away. Nothing is stopped.',
      'Asking "status?" or "eta?" while Claude works shows an instant answer from the live step list (current step, time, sub-agents, last output), and your message still goes to Claude.',
    ],
    fixed: [
      'Send now (and Esc with messages waiting) no longer cuts or kills a long command Claude is running; the command moves to the background and Claude reads your message in the same turn.',
    ],
  },
  {
    version: '0.1.53', date: '2026-10-28',
    headlines: ['You can start a chat in Bypass from your phone, or switch one to Bypass.', 'A failed background job no longer leaves a chat stuck on a red error, and chats read in the order of their times.'],
    new: [
      'Phone app: start a chat in Bypass or switch a chat to it, with the same question you get on the Mac the first time in a project. A Bypass chat shows the red Bypass mark in the list and in the chat. New chats from the phone start in the mode that project uses on the Mac.',
      'Background work marks a job "Possibly stuck" with a one-line reason when it has had no new output for 30 minutes (Settings > General changes this), or when it waits for a process matching its own command line, which can never end. Stop asks first; nothing is stopped for you.',
      'Working rules gain "Bounded waits": agents wait on a PID or a capped background run, never pgrep -f their own command, and give every wait loop a cap.',
    ],
    fixed: [
      'A failed background job no longer leaves the chat marked Error, in the sidebar, Needs you and on your phone, after you send again and the chat finishes a normal turn. The failure stays in the chat as history.',
      'The time beside each chat, and beside each project, is now the time of its last message or reply, the same time the list is sorted by. Before, the label also counted status changes and opening, so the times looked out of order. Clicking never changes a time or moves a row.',
    ],
  },
  {
    version: '0.1.52', date: '2026-10-27',
    headlines: ['Your phone can alert you when a chat needs you, finishes, fails or is stopped.'],
    new: [
      'Phone alerts: turn them on in the phone app under Alerts. An alert shows only the project, the chat and what happened. Tapping it opens that chat. Switch each kind off on the phone or in Settings > Phone. Needs the Tailscale address and the app on the Home Screen (iOS 16.4 or later).',
    ],
    improved: [
      'Phone app: chats with an unread reply say "New reply", their project shows the unread count, and reading on the phone marks it read on the Mac.',
      'Phone app: after the phone sleeps, it reconnects at once and shows what it missed.',
    ],
  },
  {
    version: '0.1.51', date: '2026-10-27',
    headlines: ['Use your chats from your phone: turn it on in Settings > Phone.', 'Your message appears the moment you press Enter, and Browser tabs can sit down the side.'],
    new: [
      'Use your chats from your phone. Turn it on in Settings > Phone, scan the code with your iPhone, and add it to your Home Screen: see what needs you, approve or deny, read and reply, stop a chat, start new chats and new projects. Your phone talks to this Mac directly (Tailscale recommended); nothing goes through another company\'s server.',
    ],
    improved: [
      'Browser: site tabs can sit down the side of the panel, and Cmd+Shift+J gives the Browser the full width of the project. Undo after closing tabs brings them back in their old places.',
      'Esc on a chat with queued messages sends them as one message. Stop always asks first, and a chat you did not stop no longer says "Stopped by you".',
      'Your message appears the moment you press Enter, also in a new chat or a chat that was stopped. The agent starts behind it, with a quiet "Starting…" line if that takes a moment. A message that could not be sent stays in the chat with Retry and Edit.',
    ],
  },
  {
    version: '0.1.50', date: '2026-10-27',
    headlines: ['In Bypass mode, a CLI that asks anyway (Grok) is now answered for you, unless it would send a secret off your Mac.', 'A project you are not looking at shows a dot when one of its chats has a reply you have not read.'],
    new: [
      'A reply you have not read now also shows its dot on the project: on the project tab, on a folded project in the sidebar, and on a folded sidebar section. If a chat there needs you, that wins instead. The dot goes away when you open the chat.',
    ],
    improved: [
      'IDX now measures how long each turn took and passes the figures to the chat, so answers about time and cost use real numbers instead of "not measured". The chat header shows how long the chat has worked, with the details on hover.',
      'The approval card starts with one plain sentence about what is being asked, shows the steps with tags, and offers Always allow only for that kind of step.',
      'The words an agent writes between steps stay visible in the chat instead of disappearing when the next step starts.',
      'Browser tabs for many reports: opening an address you already have goes to that tab, tabs are named by page title or file name, All tabs (⌘⇧A) is a searchable list, and closing many tabs offers Undo.',
      'The Browser panel has a Reports list: titles, folders, newest first, search, and a dot when a report changed on disk.',
      'A project that starts new chats in Bypass shows a small muted shield after its tab name, so the risk is visible without being loud.',
      'Pop out now lives in a small panel menu next to the panel tabs, with Maximize and Close, so it is no longer a button you can hit by mistake.',
      'One calm loader everywhere a chat is working: a faint ring with a short arc that turns smoothly. In the sidebar it stays still and breathes slowly. With reduced motion it breathes instead of turning, so it never looks frozen.',
      'Pulsing labels, loading placeholders and the page loading line fade smoothly instead of in steps.',
      'Time tracking in chats uses real numbers: after each turn, the agent gets the time, steps, tokens and cost the app measured, so its expected vs actual notes no longer say "not measured". The chat header shows the chat\'s total time; hover it for the details.',
      'Turns Grok runs on its own (a timer, a background job) now show how long they worked, and their divider counts the replies you see rather than every step behind them.',
      'In a long turn, what the agent says between its steps stays in the chat as it works; only the steps fold in between.',
      'Chats in the sidebar are ordered by latest activity by default: a message you send or a reply moves a chat to the top. Clicking, reading or opening a chat never moves it, and nothing moves while your pointer or keyboard is in the sidebar; rows slide into place a moment after you leave it. Settings > General > Sidebar chats > Chat order switches back to Newest created.',
    ],
    fixed: [
      'Chats are never deleted. On the Archive page a chat can only be restored, and deleting a project keeps its chats in the Archive with the project name.',
      'A menu or dialog far from the Browser page no longer blanks it. The page freezes only where a menu or dialog actually covers it, and comes back the moment it closes.',
      'In Bypass mode, Grok no longer keeps asking for approval on commands it was already allowed to run. IDX answers for you and leaves a quiet note. It still asks before a command sends a secret, such as a token, off your Mac.',
    ],
  },
  {
    version: '0.1.49', date: '2026-10-27',
    headlines: ['When Grok wakes itself up (a timer, a loop, a background job), its new messages now appear in the open chat as they happen.'],
    fixed: [
      'Grok turns that start on their own, such as a timer or a background task finishing, now show in the chat within a few seconds. Before, they only appeared after your next message, as one "Updated from terminal" batch, and Grok was restarted, which cancelled its timers.',
    ],
  },
  {
    version: '0.1.48', date: '2026-10-27',
    headlines: ['The question about Claude Code\'s and Gemini CLI\'s own files no longer covers the Browser or Settings, and a failed background job stays in its chat.'],
    improved: [
      'In the sidebar, a chat waiting on you shows a one-word reason (approval, question, error) so its title keeps its room.',
      'A stopped chat that needs your approval now says "Needs your OK to continue" in Needs you.',
    ],
    fixed: [
      'The question "Let Claude Code skip its trust this folder question?" now sits in the chat, above the message box, instead of covering the Browser tabs, the address bar and Settings. Not now keeps it answerable in Settings > Files IDX changed.',
      'A background job that failed now stays in its chat\'s Background work card, marked Failed with its last lines, until you dismiss it.',
    ],
  },
  {
    version: '0.1.47', date: '2026-10-27',
    headlines: ['A calm sidebar: nothing is amber unless it really needs you, and rows never move under your cursor.', 'IDX now asks before it touches Claude Code\'s or Gemini CLI\'s own files, and ⌘W never closes the wrong thing.'],
    new: [
      'Background jobs are visible: a job a chat started (also one started with &) shows in the chat with its last lines, progress and time. A failed job goes to Needs you; a finished one gets a quiet mark.',
      'Done with this: park chats you have not used for a week in one go. They fold into one "N parked chats" row, and Undo brings them all back.',
      'Hide, fold and move sidebar sections the way you like them (Settings > General > Sidebar).',
      'Files and links in a chat are clickable and always open in the same place.',
      'IDX asks before changing Claude Code\'s or Gemini CLI\'s own settings files, shows the exact change, and lists every change with Undo (Settings > Trust & permissions > Files IDX changed).',
    ],
    improved: [
      'Amber means one thing: it needs you. Finished replies, idle and old chats stay quiet, in the sidebar, the project tabs, the Dock badge, the window title and notifications.',
      'Rows keep their place: opening a chat or new activity no longer reorders the list.',
      'The chat pane is quieter: one header, one running count, one chat menu, plainer cards and a message box that fits.',
      'Menus for projects, panels, files and links follow one layout: short, one line per item, Close and Archive last.',
      'Settings are calmer: every on/off setting is one switch. Hold ⌘ to see each project tab\'s number, and ⌘1 to ⌘9 now follow the tab order you see.',
      'Browser tabs stay readable (extra tabs go to "N more"), tips no longer run under the page, and the browser\'s Recent list never keeps sign-in pages or private parts of addresses.',
    ],
    fixed: [
      '⌘T and ⌘W act on the area you are in (chat, terminal or browser) and never fall through to close something else.',
      'Grok chats show their approvals on the card again.',
      'The "trust this folder" question shows the whole change instead of cutting it off at the edge.',
    ],
  },
  {
    version: '0.1.46', date: '2026-10-26',
    headlines: ['Chat rows no longer overlap, and the model shows its plain name.', 'A new Watch list shows chats that are stuck, failing, over time or waiting too long.'],
    new: [
      'Watch list: the sidebar lists chats that need a look, one line each (Stuck, Failing, Over, Waiting), and the chat row carries the same quiet mark. Each rule has its own switch and limit in Settings, and a click on a line opens the chat.',
      'Shared context pointers (opt-in, off by default): IDX can write short pointer files into a project so every CLI finds the same shared context, after a preview, per project. Settings > Shared context.',
    ],
    improved: [
      'Chat rows no longer overlap, and a chat shows the model\'s plain name instead of its raw id.',
      'The New chat row and the highlights in the sidebar are quieter.',
      'The tab strip no longer shifts when focus changes: every tab keeps a reserved spot at its end, so tabs are about 54 px wider.',
      'Tabs and rows no longer show a drag grip.',
    ],
  },
  {
    version: '0.1.45', date: '2026-10-26',
    headlines: ['A click on a tab or row is no longer lost when your finger wobbles.', 'Each reply\'s time is measured by the app, and the cost shows "cost not measured" when the CLI reports none.'],
    improved: [
      'Project tabs, sidebar project and chat rows and browser tabs keep their click when the press moves a few pixels (a trackpad wobble). Real drags still work and a small wobble no longer reorders anything.',
      'Shortcut hints are now relentless by default: a hint every few clicks, up to one a minute, until you choose "Don\'t remind me about this". Settings > General > Hint style switches back to Normal, with Reset to default. Two more tooltips show their key (Copy answer, Run shell command).',
      'The Projects and Chats browser search box tells screen readers which row is highlighted, while typing keeps working.',
      'The line under a reply says "cost not measured" when the CLI gave no cost, never $0 or free. Time comes from the app\'s own clock.',
      'The "Expected vs actual" working rule now asks the chat for an expectation only. It no longer writes an actual time or cost itself; it says "not measured" unless a figure was supplied. The rule is still editable in Settings, with Reset to default.',
      'Hover a button and its tooltip shows its shortcut key, so you can find a key without opening the Shortcuts panel.',
      'Each sidebar chat row says what the chat is about (from your first and latest message), which CLI runs it, and why it waits on you ("Your turn · approval"). A coloured edge marks the cause, and Chats can be sorted with Your turn first. Settings > General > Sidebar chats turns the line off or sets its length. In a narrow window rows stay one line, without the about line.',
    ],
    fixed: [
      'A sidebar row waiting on you no longer pushes its time and mode label off the edge in a wide window: the cause text shortens instead.',
    ],
  },
  {
    version: '0.1.44', date: '2026-10-26',
    headlines: ['Every approval now shows how risky it is (safe, caution or serious) and why.', 'Dangerous actions look the same everywhere, and Bypass says so before you pick it.'],
    new: [
      'Each approval shows a risk level: safe, caution or serious, with the reason ("High risk: Deletes the whole project folder"). It appears on the approval card, in the Needs you list, on the sidebar row and on the project tab badge. A serious request is red; the shapes also differ (approval triangle, serious octagon, question square, plan diamond), so colour is never the only cue.',
      'Settings: General, Trust & permissions, Appearance and Shortcuts each get "Reset to default". It shows only when something differs, lists each setting as now to default, and changes nothing until you confirm. Sign-in, connections, per-project choices and Bypass confirmations are never reset.',
    ],
    improved: [
      'One look for every dangerous confirmation (shield, heavy edge, Cancel focused first), and one wording for turning on Bypass. The Bypass choice in Trust level shows its danger before you pick it.',
      'Dangerous menu rows (Bypass, Archive, Rewind, Retry, Stop chat, Discard sandbox) sit apart from the plain ones with a shield and one line on what happens. Screen readers follow the highlighted menu row, and the reason on a dimmed item is easy to read.',
      'Keyboard focus rings are full strength, and input borders are easier to see. Deleted lines in a diff no longer share the colour of a failure. Windows high-contrast and increased-contrast settings are respected.',
      'The limit-reached banner now starts with who must act, says what happens next, and uses a warning tint, never red.',
      'The window title count, the sidebar Needs you list, the project tabs and the Projects page now agree: the number in the title is the number of chats waiting on you, in every project (a finished reply you have not read no longer adds to it).',
      'A project tab, the Projects page and the project browser show how many chats wait on you next to the diamond, never a diamond alone.',
      'The end-of-turn summary no longer repeats the changed files; the changed-files card above it lists each file once.',
      'The "Use more than one window" tip in the sidebar starts as one line unless the window is very tall, so it no longer covers the lower chats.',
    ],
    fixed: [
      'In a narrow window the Chat | Terminal switch in the chat header no longer breaks onto two lines and covers the start of the conversation; the chat title gives way instead.',
    ],
  },
  {
    version: '0.1.43', date: '2026-10-26',
    headlines: ['The context meter can now show what fills a Claude chat\'s context window.', 'Details can show what the CLI loaded: memory files, hooks, skills, agents and commands.'],
    new: [
      'Each chat says whose turn it is: Your turn, AI working, Nothing pending, or Not sure (terminal chats of CLIs without hooks say Not sure once output stops; IDX never guesses from the text). A filter under New chat lists those chats across open projects, and "Come back to this" flags a chat, with an optional reminder, until you reply or clear it.',
      'IDX now backs up its own database: before an update that changes it, once a day, and on Settings > Data > Backups > Back up now (7 kept by default, with Reset). If the database is damaged at start, a recovery screen offers restore, start fresh, open anyway, retry and open folder; files are moved aside, never deleted.',
      'Browser panel: the paperclip is one click "Attach page to chat". It adds the page address and title, the newest console errors, any selected text and a screenshot to your next message; it never sends by itself. Settings > General > Browser sets how many errors.',
      'Settings > Working rules: standing rules IDX hands to every chat on any CLI, with Parallel thinking on by default. They ask the model; they cannot force it. Project, then user, then built-in settings win in that order, each with Reset.',
      'Settings > Diagnostics > Usage ledger: a local record of each turn\'s usage (counts only, nothing is sent anywhere). One switch turns it off, Export saves it as JSON, Reset clears it. A number the CLI does not report is left blank, not zero.',
      'A Claude chat\'s working line now shows the tokens used so far in the turn ("20.1k in context · 1.3k written so far"), stepping up as each model call finishes. A CLI that reports usage only at the end of the turn (Grok, Gemini, Cursor) shows nothing until then, and no cost is shown before the turn ends because no CLI sends one.',
      'Context meter: "What fills it" lists the system prompt, built-in tools, MCP tools, skills, agents, rule files, messages, free space and the compaction reserve of a Claude chat, with tokens and share, and the biggest MCP servers and rule files under their row. It reads the numbers from Claude Code when you open it. Grok shows only its total, and Gemini and Cursor say they do not report a breakdown.',
      'Details: "What the CLI loaded" lists, for a Claude chat, the memory files, hooks, skills, custom commands, agents and built-in commands it has loaded, with Open in editor and Edit in terminal. Gemini, Grok and Cursor list their slash commands and say "Not reported" for the rest.',
      'A long or busy turn ends with a short summary card: the files it changed (+/-), the steps that failed (and which of them passed on a retry) and the jobs still running. It only repeats what the CLI reported, so a part with nothing to say is left out, and it makes no extra model call. It folds, and Settings > General > End-of-turn summary sets how long or how many steps a turn needs (with Reset).',
    ],
    improved: [
      'One answer to "is a chat waiting for you": the sidebar, project tabs, Projects page, Needs you list, window title and the chat filter now count the same chats, and a dismissed error clears.',
      'Shortcut hints (for example ⌘1-9, ⌘P) keep returning after you switch with the mouse, after 5, 15 and 40 clicks. "Don\'t remind me about this" mutes one for good, and you can undo it in Settings > Shortcuts.',
      'Inactive project tabs no longer keep an empty slot for the close x, so labels sit closer and nothing jumps on hover.',
      'Dates in the sidebar (chats with the same name) and on the Archive page now read the same way: "Today 08:01", "Yesterday 22:10", "Mon 14:20", "12 Oct", "12 Oct 2025".',
      'On a 4K or wider window the Auto chat width now uses much more of the screen (up to 1800 px of the chat instead of 1200), so the transcript is no longer a narrow strip; laptop windows are unchanged. Settings > Chat width has a Reset button.',
      'Sidebar chats are ordered by last activity: the chat you last sent to or got a reply in goes to the top. Each project shows 10, then See more and View all chats; chats not used for more than 2 days fold into one "N older chats" row (nothing is archived). Chats waiting on you always stay visible. Sort chats Recent or Manual from the Open projects menu, and change both numbers in Settings.',
      'No more buttons that open a new window or tab beside rows, lists and panels, where a stray click used to open one. Open in new window and Pop out are now in the row\'s ⋯ menu (also on right-click), the same keys and ⌘K still work.',
      'Chats with no project now sit above Open projects, with their own fold, so a long project list no longer pushes them off the screen.',
    ],
    fixed: [
      'Opening two project tabs in quick succession no longer drops the first or second one: a window state pushed from the app is no longer written back as if you had changed it.',
      'The failing line on a long output now quotes the real error (the compiler, test or git message), not just "Exit code 1", and a closed work row counts retried calls as well as failed ones.',
      'A chat that was waiting on your answer when IDX closed keeps its request after a restart, also when it was the chat in front: it shows the stopped card (Resume and allow) instead of the request being closed as denied.',
      'Opening, closing, reordering or moving a project tab is saved the moment you do it, so a crash right afterwards no longer loses it. Resizing and moving a window are still saved a moment later.',
      'Opening a chat with no project no longer collapses the project you were in: it stays as This project and no project changes its fold.',
      'A Cursor chat now offers Bypass and Accept edits in its Mode menu, next to Ask first and Plan only. Auto and Don\'t ask show dimmed with the reason.',
      'A Grok chat no longer stays on Working after its reply is done. Stop always brings a chat back to idle, and a chat that says Working while nothing is running is set back to idle on its own.',
      'Test runs no longer leave hidden copies of the app running in the background after a failure.',
      'Trust levels, Always use Bypass and the Bypass confirmations are now kept in IDX\'s own database, so clearing site data no longer wipes them and every window sees the same answer. Your existing choices are carried over once on the first start. If IDX cannot read them it uses the most careful settings and tells you.',
      'In the Needs you list the question now has its own line, so "Stopped" and the project name no longer cut it short: on a wide window they sit on a second line, on a narrower one they show when you hover the row.',
      'On an empty chat, "Start in the Claude terminal instead" now looks like a link (underlined, readable colour, focus ring), so it is clear you can click it.',
    ],
  },
  {
    version: '0.1.42', date: '2026-10-24',
    headlines: ['A failed start now has real exits, and New chat no longer reopens it.', 'The Browser panel says why a page failed or came up blank.'],
    improved: [
      'One menu builder for every chat menu: the chat header, the sidebar row, the menu bar Chat menu and the command palette now spell and key each action the same way. Actions that cannot apply stay in the list, dimmed, with the reason.',
      'A chat with no project gets the chat menu in the sidebar, plus Move to a project.',
      'Cursor models show their options (context, effort, fast) and whether your plan includes them.',
      'Shell code blocks in a chat have Run and Paste, which send the command to a terminal of the project.',
      'The Browser panel has a one-row toolbar, an address bar that works like Chrome\'s and a start page you can set.',
      'The Details header is clearer: Follow shows only when there are sub-agents, the controls carry labels and the count badge is gone.',
      'The model menu in a new chat shows Grok and Cursor models at once.',
      'A running sub-agent keeps its live line at every detail level and shows Background and how many steps failed.',
      'Grok: Return to chat after working in a terminal shows what happened there (your prompts, replies and tool steps).',
      'The Keychain wording and the report bundle note say exactly what is stored and what is hidden.',
    ],
    fixed: [
      'Cursor: a new terminal chat finds its models. Before, an account that had never run a chat view had no model list and every new terminal chat stopped with "no included model".',
      'Browser panel: a page that fails to load (no network, refused, timeout, certificate, missing file) or comes up blank explains why, with Try again, Open in default browser, Copy URL and Show the folder.',
      'Browser panel: a typed path such as /Users/me/notes.html opens as a file instead of a blank page.',
      'A failed start shows one screen with the reason and exits: Retry, Fix it here, Switch to Chat or Terminal, Choose another CLI, Back, Copy details.',
      'A CLI that quits right after opening (command not found) counts as a failed start and shows the CLI\'s own last words.',
      'New chat no longer reopens a failed start; it uses the last CLI, account and mode that worked.',
      'The tip at the bottom lines up with the message box and no longer covers it.',
      'Copy session as Markdown works again on terminal chats; it was dimmed by mistake.',
    ],
  },
  {
    version: '0.1.41', date: '2026-10-24',
    headlines: ['A Settings chip in every chat lists each chat setting with its value.', 'Big projects no longer freeze the Files panel or get the host restarted.'],
    new: [
      'A Settings chip, last in the chat toolbar, lists every chat setting with its value: CLI, account and plan, model, effort, permission mode, Fast mode, output style and context. Most can be changed right there.',
      'Grok: pick reasoning effort and model in the chat, and they are passed to Grok when you start it in a terminal. Set a default in Settings, or pin one per project.',
      'HTML files and files outside the project open in the Browser panel.',
    ],
    improved: [
      'Grok queues your next message itself. The bubble says "Queued in Grok" and how many are ahead.',
      'Every sentence about sending names the CLI you are using, not another one.',
      'The footer of a long turn reads "112k in context · 362k processed".',
      'Fast mode says it is billed as extra usage on a Claude plan.',
    ],
    fixed: [
      'A very large project no longer shows a blank Files panel and "Connection closed". Folders load as you open them, and IDX watches open folders only.',
      'A huge project no longer keeps the host so busy that IDX restarts it.',
    ],
  },
  {
    version: '0.1.40', date: '2026-10-23',
    headlines: ['New chat in terminal (⌥⌘T) now works for Grok and Cursor too.', 'A control your CLI cannot offer stays where it is, dimmed, and tells you why when you hover it.'],
    new: [
      'New chat in terminal (⌥⌘T) starts Grok and Cursor chats in their own terminal. Both ask you to trust the folder the first time, and IDX never answers for you.',
      'A trust or approval screen in the terminal shows the chat as "Needs you". Gemini stays chat view only, and the card says so in one line.',
    ],
    improved: [
      'Controls a CLI cannot offer (effort, context meter, Fork, Fast mode, Output style, MCP servers, phone entries) stay in place, dimmed, with the reason on hover. They no longer disappear when you switch CLI.',
      'The context meter says "Not reported by Cursor" (or Gemini, Antigravity) instead of showing nothing.',
      'The chat toolbar no longer overflows in a very narrow pane.',
    ],
  },
  {
    version: '0.1.39', date: '2026-10-23',
    headlines: ['The message box now starts with the CLI you want (Claude, Gemini, Antigravity, Grok or Cursor), and switching keeps what it can and tells you what it changed.', 'One "Auto" everywhere, one wording per action, and Archive and Projects fit narrow windows.'],
    new: [
      'The CLI is the first choice in the message box. It becomes read-only once you send, so a started chat never changes CLI by accident.',
      'Settings has a "New chats start with" choice, and a project can pin its own CLI.',
      'Grok, Cursor and Gemini chats get the Chat | Terminal switch, like Claude chats.',
      'Small CLI marks on chat lists show which CLI each chat uses.',
    ],
    improved: [
      'Switching CLI keeps your model and mode when the new CLI supports them, otherwise picks the safer one and says what it changed.',
      'Each CLI remembers its own model and mode.',
      'One "Auto" label everywhere. Cursor models are grouped Included in your plan or Billed per token, and a billed model asks once per project before it is used.',
      'Clear "missing" and "signed out" notices for all five CLIs, with what to run. IDX still never signs in for you.',
      'The New chat in terminal card (⌥⌘T) only offers CLIs that can start a terminal chat.',
      'One wording per action across menus and buttons.',
      'Archive and Projects fit any window width.',
    ],
  },
  {
    version: '0.1.38', date: '2026-10-23',
    headlines: ['Grok and Cursor can now be chosen as the agent for a chat, next to Claude and Gemini.', 'Grok chats start lean by default, and the model menu marks Cursor models as Included or Billed per token.'],
    new: [
      'Grok and Cursor are chat agents next to Claude and Gemini: pick one when you start a chat. They need the Grok or Cursor command-line tool installed and signed in; IDX never signs in for you and tells you what to run if one is missing.',
      'Grok chats show their cost and how full the conversation is.',
    ],
    improved: [
      'Grok chats start lean by default, without your Claude Code setup. A Settings toggle brings your Claude Code setup back.',
      'The Cursor model menu marks every model as Included in your plan or Billed per token, so a paid model is never picked by surprise.',
      'Your chats and accounts are moved to the new format automatically the first time you open this version. Nothing is lost.',
    ],
  },
  {
    version: '0.1.37', date: '2026-10-23',
    headlines: ['A new Projects page lists all your projects in one place, and New chat is now just the message box with an "In:" choice.', 'The same words everywhere (Chat, Projects, Archive, Bypass), ⌘T opens the kind of tab you are in, and a garbled terminal now repairs itself.'],
    new: [
      'Projects page (⌘0 or ⌘⇧H): every project in one table with its state, path, chats, last activity and window, plus search, sorting, a "Chats with no project" tab, and Open / open in window / pin on each row. Up, Down and Enter move through it.',
      'Redraw terminal button in the terminal toolbar and the command palette, for the rare time the text looks scrambled.',
    ],
    improved: [
      'New chat (⌘N) is the message box with an "In:" row where you pick No project or an open project. Nothing is created until you send the first message. Inside a project window it stays that project\'s blank chat.',
      'The old Home page is gone: the Projects page takes its place, and the extra project rows in the sidebar are removed.',
      'One name per idea across the app: Chat, Projects, Archive and Bypass are used everywhere, so the same thing never has two names.',
      'Archive is a clean one-line table (Name, Kind, Project, Archived, by) with Restore and a ⋯ menu on every row; Delete explains why when it is blocked. Pages use the full width on big displays.',
      '⌘T makes a new item of the kind you are in: a terminal tab from a terminal, a Browser tab from the browser, otherwise a new chat.',
      'A terminal whose text turns scrambled or overstruck repairs itself when you come back to the window, wake the Mac or move to another display.',
    ],
  },
  {
    version: '0.1.36', date: '2026-10-22',
    headlines: ['Dragging is calm: sidebar rows stay put while a thin line shows where the one you hold will land, and project tabs glide aside smoothly.', 'Calmer sidebar and tabs: every project folder is one quiet colour again, and sections, projects and chats are easier to tell apart.'],
    new: [
      'After a restart (an update, quitting, a crash) every project reopens as it was, and a chat that was cut off mid-way is marked "Interrupted by restart" with one Continue button. Continue tells it IDX restarted and to check the transcript and the working tree before carrying on; it is sent once. In a terminal chat the note is typed into the CLI after it resumes (Antigravity is only resumed, never typed into).',
      'Settings \u25b8 General \u25b8 "Auto-continue interrupted work after restart" (off), with an On / Off choice per project: chats that were working carry on by themselves. A chat waiting for your approval or answer is never continued for you, and a Bypass or Auto chat only when its project is set to On.',
    ],
    improved: [
      'Sidebar drag (projects and chats): no row slides any more. The dragged row is lifted a little and one thin line marks the drop place; the order changes the moment you let go. Queued messages and browser tabs keep their slide.',
      'Project tabs: the other tabs glide aside quickly while you drag, nothing moves when you pick a tab up, a drop settles without a snap, and Esc (or letting go outside the strip) glides the tab back. Dragging a tab out of the window still opens it in a new window.',
      'Project folders no longer get a different colour each. Every folder icon is one calm colour; if you want a project to stand out, pick a colour for it in its menu (Project colour…), and Default puts it back. Colours you picked before are kept.',
      'The sidebar has clearer layers without extra colour: section headers are small capitals, project names are bold, chats hang from a thin line under their project, and sections are divided by a hairline.',
      'The chat or project you are on, and the project tab in front, are a raised surface that is easy to spot in both themes; hovering a tab highlights the whole tab, close button included, and New chat is set apart from the tabs.',
      'Small colour fixes: hover in the dark sidebar is visible, status shapes in the light theme are a little stronger, and some grey text is easier to read.',
    ],
    fixed: [
      'A new Claude chat that opens in the terminal no longer starts anything until you press Start (or Enter): opening it creates no chat in the list and no Claude process, like a new chat in the chat view. Leave it and nothing is left behind.',
    ],
  },
  {
    version: '0.1.35', date: '2026-10-22',
    headlines: ['The sidebar now lists only the projects you have open, in the same order as the tabs, and closing a project is safer and easy to undo. Dragging to reorder is live.', 'Chats in the terminal now get your attention: a notification, Dock badge and window count when a chat finishes or needs you.'],
    new: [
      'Settings ▸ General ▸ "Notify when a chat finishes or needs me" (on) and "Play a sound with notifications" (off). A notification names the chat, appears only for a chat you are not looking at (another chat or project in front, or IDX in the background), and macOS Do Not Disturb silences it. A chat that needs you also bounces the Dock once; a finished reply only badges.',
      'A finished reply stays marked (a check in the chat list and on the project tab) until you have looked at that chat; the Dock badge and the window title count chats that need you or finished unread, for example "(2) alpha". In a terminal scrolled up, a chip says "Claude is waiting for you" and the edge pulses once when the chat starts waiting.',
      'Open project\u2026 (the + beside the tabs, \u2318K, or the sidebar) lists your recent projects first. Opening one adds it as a tab and a sidebar entry and brings it to the front.',
    ],
    improved: [
      'Terminal chats react to Claude Code sooner and more reliably: a permission dialog or question counts as soon as Claude Code asks (it used to wait for a later notification), and a prompt you answer by typing goes back to Working at once.',
      'The sidebar shows only the projects you have open (the same ones, in the same order, as the project tabs). Closing a project removes it from the sidebar; its chats keep running and nothing is deleted. Other projects open from All projects, \u2318K or Open project\u2026. A project that is closed but still working is listed under Running in closed projects, and a chat that needs you stays in Needs you (a click reopens the project).',
      'Projects you had in the sidebar but not as tabs stay open this once, with a note, so nothing disappears; close the ones you are not using.',
      'Closing a project: the close button is at the end of the tab with its own space, away from the icon you drag, and shows on hover or for the tab in front. A project with a working or waiting chat asks once before closing (Keep open is the default); otherwise it closes at once and a notice, kept for 8 seconds, has Undo (the project comes back in its place). Close project in the menus is its own group at the end.',
      'Dragging to reorder is live: the other tabs, projects, chats, queued messages and browser tabs slide out of the way while you drag, the landing spot shows as a gap, a long list scrolls when you hold near its edge, and the dropped item settles into place. With reduced motion they jump instead of sliding.',
    ],
    fixed: [
      'A terminal chat that needed you was never announced while IDX was in front, even when another chat was showing. A finished reply and a prompt right after it no longer swallow each other, and the notification no longer plays a sound unless you turn that on.',
      'Switching windows no longer marks a waiting terminal chat as seen (the terminal\'s focus reports counted as typing), and pressing Esc to interrupt Claude no longer leaves the chat showing Working forever.',
      'Several projects could end up with the same colour (four of five were salmon). A new project now gets the colour least used by your other projects, and keeps it; the colours you picked yourself are never changed.',
      'The red, amber and pink project colours looked like errors or warnings. Project colours now run from olive to pink, none of them in the red or amber range that means danger.',
    ],
  },
  {
    version: '0.1.34', date: '2026-10-21',
    headlines: ['Approvals and Quit are safer: a new approval can no longer be answered by a key you typed before it appeared, and Quit warns about chats waiting on you.', 'The sidebar is easier to scan: projects, chats and states each look different, and projects keep the order you drag them into, in the sidebar and the tabs alike.'],
    improved: [
      'Sidebar: a project row has its icon in its own colour and a bold name; its chats sit under it, lighter, each starting with its state. States differ by shape, not only colour: a spinner while working, a diamond when it needs you, a check when finished, a cross on an error, an empty ring when stopped.',
      'The permission mode shows once, as a small badge, only where it differs: on a chat that runs in another mode than its project, or on a project that differs from new chats. Red only for Bypass. It no longer repeats "Mode: Bypass" under every chat.',
      'Chat steps are easier to read: a command step is titled by what it does ("Encode 720p proxies"), not by the shell script; the command itself sits behind a Command button with Copy and is never shown twice. A failed step shows its one-line reason under the title, a call that never ran says what went wrong and that Claude retried, and a command started in the background says so instead of "exit 0".',
      'A chat no longer shows its own title again as its preview, every time in the sidebar is the time since the last activity (hover for the date), every section header looks the same, and "New chat" appears once (other projects have a + on hover).',
      'One project order for the sidebar and the project tabs: drag a project in either (or use Move up / down / to top) and the other follows; it is kept after a restart. Other projects ▸ ⋯ ▸ Sort: Recent or Manual. A grip appears on hover to show a project can be dragged.',
      'Background work: jobs Claude leaves running (an upload, an encode, a dev server) now show at the foot of the chat with their name, how long they have run, their last reported line (and a bar when it reports a percentage), Stop and Open output. Before, they were only a small Running badge in the header, and the status line said just "Working".',
      'Settings ▸ General ▸ Project tabs: turn the tabs at the top off to use the sidebar alone.',
      'Ages in lists switch from days to months and years after 30 days (a year-old chat no longer reads "366d").',
      'The status line at the foot of a working chat names the step in words: when Claude described a command ("Encoding proxies") that sentence shows with the time, instead of the raw shell line, and it says how many jobs run in the background behind it.',
      'A usage-limit reset more than a week away now names its date, so "Mon" on a Monday is no longer ambiguous.',
      'Project colours are brighter and clearly different from each other in both themes, so a tab icon never looks grey or "special" for no reason. Pick one in the project menu (Project colour, or Automatic); it shows on the tab, Home, the sidebar and \u2318K. Hover the icon: it says "Project colour" so it is never mistaken for a status.',
      'The chip at the top of a chat that said "Tasks · 1" now says what it counts ("Running · 2", or "Finished · 1"), explains itself on hover, and opens the list of jobs and sub-agents when clicked.',
      'Files Claude sends you are easier to read and open: a picture is a readable thumbnail (up to 320 px wide, a tall one shows its top) with its name, size and pixel size; any other file is a card with its kind and size; a file that is gone says so calmly. They sit under the answer text that introduces them. Click opens the file in Details, \u2318-click opens your editor, right-click gives Reveal in Finder and Copy path.',
    ],
    fixed: [
      'Dragging a folder from Finder into the window now opens it as a project wherever you drop it: the project tabs, the top bar, Home, the chat or any empty space (it used to work only on the sidebar and the Projects list). The window shows one highlight while you drag, says "Opened <name>", a folder dropped on the message box still attaches and offers "Open as project", a file dropped outside the message box says where to drop it, and a missed drop can no longer replace the app with the dropped file. A folder dropped on the Dock icon or opened with Open With also opens as a project.',
      'A permission or question card that arrives while you type in the message box no longer takes the keyboard: your next Space or Enter stays in the box instead of pressing Allow. Keys 1, 2 and 3 answer only when nothing else has focus, and not in the first moment after a card appears.',
      "A failed check for updates (for example with no internet) is no longer a permanent message in the sidebar: it is a quiet note in Settings > About that you can dismiss, and the app keeps trying again in the background.",
      'Quitting or restarting to update used to ignore a chat paused on an approval or a question, and gave up checking after a second and a half and quit anyway. It now lists every chat that is working or waiting for you, Cancel is the default, and if IDX cannot check it asks instead of quitting. An update never restarts the app by itself.',
      'At most three notifications show at once, newest on top; a repeat of the same message replaces it, and the stack always stops above the message box so Send stays clickable in small windows.',
      'Settings made in one window (Trust level, Bypass confirmations, per-project choices) are no longer overwritten by another open window. Windows now pick up each other\'s changes straight away.',
      'Error notifications stay about 15 seconds, are announced to screen readers, and any notification waits while the pointer or keyboard focus is on it.',
      'The tip over an answer\u2019s Retry, Copy and Fork buttons no longer covers the answer text: it opens below the row.',
    ],
  },
  {
    // Date: the day this version ships; the release step sets it.
    version: '0.1.33', date: '2026-10-21',
    headlines: ['A chat the Claude CLI could not open ("Session ID is already in use") no longer dead-ends: it opens, or you can start it over in one click.'],
    fixed: [
      'Opening a chat in the terminal no longer fails with "Session ID ... is already in use" when an earlier terminal start left nothing but start-up lines behind. The chat gets a fresh conversation id and keeps its title and settings.',
      'When the Claude CLI refuses a chat ("already in use" or "No conversation found"), the terminal shows one line with "Start this chat over". Earlier history is not carried over, because the CLI has none to carry. The same action is in the chat menu for a chat with nothing said in it.',
      'A chat that exists but has no messages now says "This chat has no messages yet" instead of "Start a chat".',
    ],
  },
  {
    // Date: the day this version ships; the release step sets it.
    version: '0.1.32', date: '2026-10-21',
    headlines: ['A question or approval on a stopped chat can now be answered: one click resumes the chat and sends your answer.', 'An old "Weekly limit reached" no longer lingers on the new-chat box.'],
    fixed: [
      'The red "Weekly limit reached" no longer stays on the new-chat box after your account has answered again. Settings > Diagnostics and the chip tooltip say why a limit is shown.',
      'Answering a question or approval in a chat that is not running no longer fails with "Session is not running". The card says "Session stopped", keeps your answer, and "Resume and send answer" restarts the chat and sends it as your next message with the question quoted.',
      'Needs you shows a stopped chat\'s waiting request as "Stopped · question waiting", and its count now matches "waiting" under Quick chats.',
      'Esc now closes the right-click menu in a terminal.',
    ],
  },
  {
    // Date: the day this version ships; the release step sets it.
    version: '0.1.31', date: '2026-10-20',
    headlines: ['"Weekly limit reached" no longer shows when your account still works.', 'Files open one way everywhere: a click shows them in Details, ⌘-click opens your editor.'],
    improved: [
      'Opening a file works the same in the chat, the terminal, the Files list and the diff: a click opens it in Details (at the line when there is one), ⌘-click opens it in your editor, right-click gives Open, Reveal in Finder and Copy path. Settings > General > Open files with swaps the two.',
      'A picture or file Claude sends is one control that opens in Details. The extra Preview button and the pop-up picture window are gone, and a second click no longer closes it.',
      'HTML pages and pictures in Details now fill the panel instead of sitting in a small box.',
      'A file that was moved or deleted shows a calm note with Locate and Copy path instead of an error.',
    ],
    fixed: [
      '"Weekly limit reached" (and the red limit chip) showed up when your account was fine. It now shows only when Claude actually refuses a message, clears the moment a newer report says you are fine, a real answer arrives, or the reset time passes, and only for the account and model it is about.',
      'Getting close to a limit is a calm note on the usage chip ("85% of this week\'s limit · resets Sun 3:30 PM"), never a stop.',
      'Settings > Diagnostics shows the last limit report Claude sent for each account, so any doubt can be settled at a glance.',
      'Follow agent in Details is no longer switched on by a stray F key (it is now Option+F) and no longer stays on after a restart.',
      'In shell mode the note "The agent reads the output with your next message" hides when the message box is too narrow for it, so it never sits on top of the account chip.',
    ],
  },
  {
    // Date: the day this version ships; the release step sets it.
    version: '0.1.30', date: '2026-10-19',
    headlines: ['Type ! first in the message box to run a command on this Mac, like in the Claude Code CLI.'],
    new: [
      'Shell mode: a ! first in the message box switches it to shell mode ("Shell \u00b7 runs on this Mac in <folder>"). Enter runs the command in the project folder with the same setup as the Terminal tab; the output streams into the chat as a "You ran" row with its exit code and time, a Stop button, Copy, and the full text in Details. After a command runs the box goes back to a normal message; type ! again for the next one. Esc, or Backspace on an empty box, leaves shell mode; Ctrl+C on an empty box stops the running command. The agent reads the commands and their output with your next message. It never runs anything the agent suggested, and not while an approval is waiting. Settings \u25b8 General can turn it off.',
    ],
    improved: [
      'Ctrl+S in the message box stashes your draft (text, shell mode and attachments) and clears the box; on an empty box it brings the newest stash back, like the Claude Code CLI. A quiet line above the box shows what is stashed, with Bring back and Drop.',
      'Ctrl+G opens your draft in the editor chosen in Settings and takes the text back each time you save the file; Done ends it. Option+P opens the model list.',
      'Up and Ctrl+R in the message box also bring back the commands you ran with !, in shell mode.',
    ],
  },
  {
    // Date: the day this version ships; the release step sets it.
    version: '0.1.29', date: '2026-10-19',
    headlines: ['The message box keeps more of the Claude Code habits: Up recalls your prompts from every chat of the project, and Shift+Tab changes the mode.', 'A long paste shows as a Pasted text chip in your message too, and the chat always says what it is doing right now.'],
    improved: [
      'Chat > Previous Prompt and Next Prompt (Control-Command-Up and Down) walk your own prompts in a long chat; past the last one you land at the end of the chat.',
      'Ctrl+R in the message box searches your earlier prompts, like the Claude Code CLI: type to filter, Up and Down to choose, Enter puts one in the box (it never sends), Esc keeps what you had.',
      'Shift+Tab in the message box cycles the mode (Ask first, Accept edits, Plan only) like the Claude Code CLI. Esc twice or Ctrl+C clears what you typed, and Up brings it back; Ctrl+C on an empty box while a turn runs asks to stop.',
      'Up in the message box recalls your earlier prompts from every chat of the project, not only this one, like the Claude Code CLI. A new chat has them too. One press steps one prompt (a two-line prompt takes one extra press to cross its lines).',
      'A long paste is a "Pasted text \u00b7 N lines" chip in the message box and in the sent message: open it in place, copy the full text, remove it with one click or Backspace. The agent still gets every line.',
      'File chips in the message box show their size and type, and open in Finder. A long prompt read back from a terminal chat folds to its first lines with Show all.',
      'One status line at the bottom of the chat says what is happening now: "Working \u00b7 Bash npm test \u00b7 42s", "Waiting for 3 agents", "Sent \u00b7 waiting for the model", or that a background task is still running. It is there only while something is happening.',
      'While a sub-agent runs, its step shows as a chip right in the chat, so you see what it is doing without opening Details.',
      'After 15 seconds without output it says when the last output was; after 90 seconds it says "No output for 1m 30s, still working" and shows Stop.',
    ],
    fixed: [
      'Sending a message while you are scrolled up in a long chat now takes you to the bottom, so your message and the answer are on screen.',
    ],
  },
  {
    // Date: the day this version ships; the release step sets it.
    version: '0.1.28', date: '2026-10-19',
    headlines: ['Adding an account starts with six plain choices that say what each costs and where you sign in.', 'Details opens long output, changes, plans, files and pictures at full size, with search, previews, back / forward and an optional Follow agent.'],
    new: [
      'Google accounts show their route: Gemini CLI or Antigravity. A Gemini Google sign-in says Route not confirmed until you note it has a Code Assist licence, because Gemini CLI stopped serving free, Google AI Pro and Google AI Ultra accounts on 18 Jun 2026.',
      'Add account: pick from six kinds (Claude subscription, Claude API key, Gemini API key, Gemini Google sign-in, Cloud or enterprise, Antigravity), with a comparison of what each can do and which sign-in opens your browser.',
      'An account\'s information now lists what it can do and what it cannot.',
      'Browser panel tabs can be reordered: drag a tab, or press the Move Tab Left and Move Tab Right keys. The order is remembered for each project.',
      'Queued messages can be reordered: Move earlier and Move later, a drag handle, or Option with the up and down arrows on the handle. The agent reads them in your order, and nothing moves unless you move it.',
      'Long code blocks in an answer fold to the first lines with Show all N lines. Copy still copies everything; Detail level Everything opens them.',
      'Pictures a tool returns (Claude reading a PNG, a screenshot) show under the step and open full size in Details; they come back after a restart.',
      'Gemini chats use the same chips and Details: a sub-agent step, the plan it wrote, changed files and its checklist. Only what Gemini sends is shown.',
      'Long command output, edits, the plan and the to-do list open in Details: search a long log, show only errors, copy or save it, see a change or the plan at full size.',
      'Files Claude writes, edits or sends can be previewed in Details: Markdown, images, SVG, PDF, HTML (scripts off), CSV as a table, JSON as a tree, notebooks, text and code, with Source and Changes tabs.',
      'Details has Back and Forward (Option plus the arrow keys) and a Follow agent switch, off by default, that shows the running sub-agent without moving your focus.',
      'A running sub-agent shows a short line about what it is doing. Settings > General > Sub-agent progress lines turns it off (it costs a little).',
    ],
    improved: [
      'Accounts made in older versions keep their folders and settings untouched. Two accounts that share a name are flagged with a Rename button.',
      'Share my setup now also shares your plugins (read from your own folder, read-only) and your MCP servers with a Claude account. MCP servers that hold a sign-in are left out and named.',
      'Pin an account as a project\'s default for new chats from the account menu. A pay-per-token account can never be pinned.',
      'A chat can move to another account of the same tool from the account button in the message box. A short note first says what changes: billing, features, limits and where the history lives. It only ever happens when you choose it.',
      'Share my setup for a Gemini account now copies your Gemini settings (without anything that could carry a sign-in) each time the account starts, so your MCP servers and preferences show up there. Instructions and extensions are still linked.',
      'Previous Chat and Next Chat follow the order you see in the sidebar: pinned first, then recent, in the order you set. A chat that needs you is no longer jumped to first (use Next Needs You for that).',
      'One wording for chats that wait on you: Needs you, in the sidebar, the Dock menu and the project browser.',
    ],
    fixed: [
      'The What\'s new card no longer shows on a first install, only after an update.',
    ],
  },
  {
    // Date: the day this version ships; the release step sets it.
    version: '0.1.27', date: '2026-10-19',
    headlines: ['New chats start the way you left them: view, permission mode, model and effort.', 'A Details panel for sub-agents, many Terminal upgrades, and a What\'s new card after every update.'],
    new: [
      'What\'s new: after an update a quiet card tells you what changed. Help > What\'s New and Settings > About list every version.',
      'The update button now shows the top one or two changes before you restart.',
      'New chats start in the permission mode, model and effort you last used in that project, separately for Claude and Gemini.',
      'Settings > Trust & permissions: Start new chats in the mode I used last, with an off switch.',
      'Same as last time: a new chat opens in Chat or Terminal, whichever you used last in that project.',
      'Details panel beside the chat, with a chip for each sub-agent.',
      'Terminal: find in scrollback, clickable file paths, a Scroll to bottom button, Clear Terminal, a right-click menu and Copy on select (off by default).',
      'Terminal scrollback setting: 5,000, 20,000 or 50,000 lines, with the memory it uses.',
      'Terminal text size has its own keys (Control-Command plus, minus and 0).',
    ],
    improved: [
      'Chats come back after a restart in the view you left them in, Chat or Terminal.',
      'A chat in Bypass is always named in the sidebar and the mode button says where the mode came from.',
      'A Claude chat started in the terminal now begins with your chosen model and effort.',
      'Bypass used in one project is never carried into a project that has not confirmed it.',
      'Release notes on GitHub now come from the same list as the in-app What\'s new.',
      'When a plan limit is reached, a calm strip lets you switch account yourself and reminds you at reset. Stopped chats get a Resume button.',
      'A message blocked by your own hook shows as one row with a count and the hook message to copy.',
      'Sub-agent steps come back when you import or catch up a chat from the terminal.',
      'Short messages no longer stretch wide, and repeated output lines fold into one.',
      'Files and Diff lists, and long Settings lists, fold open and shut the same way everywhere.',
    ],
  },
  {
    version: '0.1.26', date: '2026-10-15',
    headlines: ['Send now and Redirect while Claude works, plus a Detail level for how much each chat shows.', 'Antigravity joins Claude and Gemini, and every account has its own folder.'],
    new: [
      'Chat width: Auto, Narrow, Medium, Wide or Full, one click from the chat header, kept per project and per window.',
      'Stop chat frees a chat\'s memory and keeps it in your list. Stopped chats show as an outline.',
      'Send now (Ctrl+Enter) and Redirect while Claude is working. You can also write while an approval or question waits.',
      'Antigravity (agy) is a choice next to Claude and Gemini. It opens as a terminal you type into, with its own accounts.',
      'Every account has its own folder, with Reveal in Finder and Copy path. Share my setup lets a new account use your instructions, skills, agents and commands by reference.',
      'An information panel on every account, and a Connected accounts strip at the top of Settings > Accounts.',
      'Detail level: Summary, Normal or Everything, in the chat menu, Settings and the command palette.',
      'Copy from terminals: the whole scrollback, the last lines, the screen or your selection. Also Copy session as Markdown and Save as file.',
      'Open links in IDX\'s browser, your default browser, or ask each time. IDX remembers your choice per site.',
      'Tool server (MCP) questions show as a card you can answer. Settings > Connections shows each server\'s state with Reconnect and Turn off.',
      'Thinking effort, Fast mode and Output style pickers, shown only where your model and account support them.',
      'Plan usage in the message box: 5-hour and weekly limits and reset times.',
      'Background tasks: Move to background, and the Needs you list says how many are running.',
      'Sidebar sections: Needs you, This project and Other projects. Drag chats or use Move to top, up and down to set your own order.',
    ],
    improved: [
      'Clearer screens: each fact is shown once and each thing has one name. The status dots have a legend.',
      'A step that fails opens by itself, and closed rows say what is inside. IDX remembers which ones you opened in each chat.',
      'Typing in a terminal and the first words of a reply reach the screen sooner.',
      'Sign in, Check and Diagnose on accounts now work and show what is happening.',
    ],
    fixed: [
      'The Browser panel\'s buttons no longer run off the edge in a narrow window.',
      'The Thinking effort picker now appears for models that support it.',
    ],
  },
  {
    version: '0.1.25', date: '2026-10-14',
    headlines: ['Rewind: go back to any of your prompts and restore the code, the conversation, or both.', 'Updates are clearer: Skip this version, and Check for updates always answers.'],
    new: [
      'Rewind to here beside every prompt you sent. Also /rewind, the command palette, or Esc twice in an idle chat.',
      'A small panel shows the files that would change before anything happens. Restoring only the conversation is the safe default.',
      'Skip this version for an update you do not want yet.',
    ],
    improved: [
      'If a newer update comes out while one is already downloaded, IDX swaps to the newer one.',
      'Check for updates always answers: checking, up to date (with the time), downloading with a percentage, or a plain reason with Retry.',
      'The same update status shows in the sidebar footer, Settings > About and the app menu.',
      'IDX no longer asks you to restart while your chats are working.',
      'In a narrow window, choosing a Settings section closes the section list.',
    ],
  },
  {
    version: '0.1.24', date: '2026-10-14',
    headlines: ['Esc on a running chat now asks first, so a slip never stops your work.', 'Pictures you attach or paste now load and enlarge reliably.'],
    new: [
      'Esc on a running chat asks first. Enter stops it, Esc keeps it going. The setting Stop with a single Esc turns the question off.',
      'A stopped chat shows a quiet Stopped by you line with Continue and Retry last prompt. The work done so far is kept.',
    ],
    improved: [
      'Several Thinking steps in a row fold into one line.',
      'A tool header shows the first useful line of a script, with Show more for the rest.',
      'A tool call that failed and was retried shows one quiet line.',
      'The approaching-your-limit notice shows once, above the message field.',
      'When a hook has a problem, the line names the hook and says it comes from your own Claude settings.',
      'Tables scroll sideways instead of squashing their columns.',
    ],
    fixed: [
      'Attached and pasted images no longer show as blank boxes. IDX keeps its own copy of each picture. A picture that cannot load shows Retry and Remove.',
    ],
  },
  {
    version: '0.1.23', date: '2026-10-14',
    headlines: ['Put up to three live chats of a project side by side.', 'A Needs you sheet gathers every waiting question across your columns.'],
    new: [
      'Chat columns: open up to three live chats of one project side by side, with Open in new column in a chat\'s menu.',
      'An approvals rail and a Needs you sheet gather every question waiting for you across the columns.',
      'On wide windows the sidebar shows a short preview under each chat.',
    ],
    improved: [
      'The tab strip keeps its buttons on screen when a project has a long name.',
      'Shortcut tips appear above the message box instead of covering it.',
      'The Gemini approval card has clearer wording.',
      'Open in is a submenu, and the sidebar tip card can be collapsed.',
      'Panel tabs, chat header chips, the command palette and Settings rows fit better in small windows. Tooltips no longer linger.',
    ],
  },
  {
    version: '0.1.22', date: '2026-10-14',
    headlines: ['Display size for big screens, with Auto for 4K.', 'Mac permissions in one place, with no surprise prompts.'],
    new: [
      'Settings > Trust & permissions > Mac permissions lists what IDX can use, as Recommended, Optional and Never asked, each with its status.',
      'A first-run permissions walk, and a banner if a permission is switched off later.',
      'Automation guard (off by default): stops chats from driving other Mac apps through osascript.',
      'Settings > Appearance > Display size: Auto, Compact, Default, Comfortable, Large or Extra large, with a per-window override.',
    ],
    improved: [
      'No text under 12 px at the default size. Chat and message text is a little larger.',
      'Muted and secondary text is clearer in light and dark.',
      'Section headings are firmer and there is more space above each of your prompts.',
      'IDX is now private and proprietary software instead of Apache-2.0.',
    ],
  },
  {
    version: '0.1.21', date: '2026-10-14',
    headlines: ['IDX can answer low-risk approvals for you while you are away.', 'Every reply ends with the model, tokens and time it took.'],
    new: [
      'Smarter approvals: IDX judges how risky a request is and can answer low-risk ones for you. Questions that wait too long fall back to a safe default.',
      'Diagnostics > Approvals lists every approval and what was decided.',
      'Every reply ends with a footer: the model, the tokens used and how long it took.',
      'A models-used-in-this-chat panel.',
    ],
    improved: [
      'Switching models shows one clear Switched to line instead of a pile of them.',
      'Sandboxes are never cleaned up automatically. You can still pick a clean-up period in Settings.',
      'Tidying up empty chats runs once to clear leftovers from earlier versions, then only if you turn it on.',
    ],
  },
  {
    version: '0.1.20', date: '2026-10-14',
    headlines: ['One project per window, and a quick switcher: press Command-P to jump anywhere.', 'Archived chats now have a page you can find.'],
    new: [
      'One project, one window: lock a window to its project, send a project to another window with Move to Window, and pull it back with Bring Here. A Window menu lists your windows.',
      'Archived chats have their own page in the sidebar and can be restored in place. After you archive, a message tells you where it went.',
      'Command-P jumps to any project or chat. Control-Tab cycles through them.',
      'Redraw terminal repaints a terminal that looks garbled.',
    ],
    improved: [
      'The header shows the project name in its accent colour.',
      'Chat titles are short and clean, and a name you set yourself always wins.',
      'Started chats keep their own model. Empty chats left over from earlier versions are archived.',
      'Shortcut tips adapt: after you click an action a few times, IDX shows its shortcut once, then stops.',
    ],
    fixed: ['Long names and narrow windows no longer overflow or overlap.'],
  },
  {
    version: '0.1.19', date: '2026-10-14',
    headlines: ['A new chat stays a draft until you send the first message.', 'Trust levels per project, and a shortcuts guide.'],
    new: [
      'Trust levels per project, pre-trusting a folder, an always-allow list, a macOS permissions guide and a terminal hand-off mode.',
      'A shortcuts guide, key hints next to actions and a once-a-day tip.',
      'A new chat stays a draft until you send the first message.',
      'Phone access is off by default. Turn it on per chat with Continue on phone.',
    ],
    improved: [
      'How many chats can run at once now follows your Mac\'s real memory, and idle chats stop on their own in Automatic mode.',
      'Low-memory warnings only appear when memory is genuinely low.',
      'The model shown on a chat is the model that actually answered.',
    ],
    fixed: ['Menus open next to the button you clicked, including the chat menu mid-chat.'],
  },
  {
    version: '0.1.18', date: '2026-10-14',
    headlines: ['Right-click the Dock icon to see chats waiting for you.', 'Idle chats free their memory, with nothing left running after you quit.'],
    new: ['Dock menu: chats waiting for you, pinned and recent projects, and quick actions. Window titles are now meaningful.'],
    improved: [
      'Sidebar chat names are meaningful, and screenshot names read properly.',
      'Idle chats stop and free memory, and there are no leftover processes after you quit.',
      'No dollar amounts are shown on Max plans.',
    ],
    fixed: ['/compact no longer shows raw text in the transcript, and hook noise is hidden.'],
  },
  {
    version: '0.1.17', date: '2026-10-14',
    headlines: ['Links and files open beside the chat.', 'Each reply shows which model answered it.'],
    new: [
      'Gemini 4 Argon is built in, tagged Early.',
      'Links in chat open beside the chat and can be copied. Files mentioned in a chat open there too.',
      'Files Claude sends show as previews in the chat.',
      'Each reply shows which model answered it, and a Switched to line appears when the model or account changes.',
    ],
    improved: ['Gemini thinking is readable, with proper formatting.', 'The Gemini chat header shows the model and the account.'],
  },
  {
    version: '0.1.16', date: '2026-10-14',
    headlines: ['Sandboxes are full projects you can keep, and Claude in a terminal is a first-class choice.', 'Reopening IDX brings back every window, tab and terminal.'],
    new: [
      'New sandbox (Control-Command-N) opens an empty, git-ready project in its own tab. Keep moves it to a folder you pick, with all its chats. Discard sends it to the Archive.',
      'An All chats page lists your chats from every project.',
      'Start any chat in the Claude terminal with Option-Command-T, or flip a chat with the Chat | Terminal switch.',
      'Add projects straight from Yantra, read-only, in one step.',
    ],
    improved: [
      'A chat only asks for you when Claude really needs an answer. Terminal bells and idle prompts no longer set it off.',
      'Fast, exact restore: every window on its display at its size, every tab and the shell scrollback. Only the chats in front start; the rest resume when you open them.',
      'The place menu is one menu everywhere.',
    ],
  },
  {
    version: '0.1.15', date: '2026-10-13',
    headlines: ['Checked against Gemini CLI 0.64.0.'],
    improved: [
      'Everything IDX uses was checked against Gemini CLI 0.64.0: chats, model and mode lists, approvals, file edits and finished replies.',
      'Settings > Diagnostics notes when your Gemini CLI is newer than the versions IDX was checked with.',
    ],
    fixed: ['A Gemini chat you continued in the terminal now reads back correctly after Gemini shortens a long conversation. Earlier turns could show up twice.'],
  },
  {
    version: '0.1.14', date: '2026-10-13',
    headlines: ['Command-W now closes what you are working in, like a browser.', 'Command-Shift-T brings back what you just closed.'],
    new: [
      'Command-W closes whatever has focus: a Browser or Terminal tab, the Files or Diff panel, the terminal drawer, or the chat in front. Nothing is deleted, and Command-Shift-T brings it back.',
      'Closing a terminal tab that is still running something asks first.',
    ],
    improved: [
      'A Claude chat that has finished replying shows as done, even if its reply ends with a question. Waiting means a real question, permission or plan approval.',
      'New chat in this project, for a project open in another window, starts the chat in that window with your cursor in the message box.',
      'Closing a pop-out window from the keyboard puts its chat back in the project window.',
    ],
  },
  {
    version: '0.1.13', date: '2026-10-13',
    headlines: ['IDX opens about a second sooner.', 'Gemini models have clear names, and you can type a model it does not list yet.'],
    new: [
      'Drag a folder onto the sidebar or Home to add a project. After adding a folder or starting a chat, your cursor is already in the message box.',
      'Many project tabs: an N more menu lists the tabs that do not fit.',
      'Type a Gemini model id the CLI does not list yet. After you use it once, it stays in the menu for that account.',
    ],
    improved: [
      'IDX no longer waits for your shell settings before showing the window. Chats and terminals still get your full setup.',
      'Gemini model names are clear, with the most capable first.',
      'In a new chat, the model and mode menus show the chosen agent\'s real choices before you send anything.',
      'Once a chat has started, the account chip shows the account\'s name.',
      'The browser start page has a single address bar.',
    ],
    fixed: ['A Gemini chat that finished replying shows as done, not waiting.', 'Archiving a project from its own window closes that window.'],
  },
  {
    version: '0.1.12', date: '2026-10-13',
    headlines: ['A chat you pop out into its own window now stays on that chat.'],
    fixed: [
      'Moving or resizing a popped-out chat window, or relaunching, could switch it to the Home screen. It now keeps showing the chat and its message box.',
      'This works the same for project chats, quick chats, and chats popped out of a project\'s own window.',
    ],
  },
  {
    version: '0.1.11', date: '2026-10-13',
    headlines: ['Nothing gets cut off in a small window any more.'],
    improved: [
      'Menus always fit inside the window, wrap long descriptions and never open under the window buttons.',
      'Dialogs fit a short window and scroll inside.',
      'Project tabs no longer overlap each other or the plus button. The strip scrolls and keeps your tab in view.',
      'Usage bars line up across accounts, turn amber from 80% and red from 95%.',
      'Custom endpoint choices are clear segmented buttons.',
      'A list filtered to nothing says so. The sidebar fades out under Home and New chat when scrolled.',
      'A chat continuing in the terminal shows a small terminal icon in the sidebar.',
      'Settings opens full width. The Send button looks clearly off when there is nothing to send.',
    ],
    fixed: ['Report an Issue no longer includes log lines written by earlier versions.'],
  },
  {
    version: '0.1.10', date: '2026-10-13',
    headlines: ['Small fixes to account usage.'],
    fixed: [
      'Settings > Diagnostics > Account usage: each account\'s name and plan are readable again, with the usage bars beside them.',
      'The usage heads-up above the message box reads plainly, for example has used 90% of its weekly limit.',
      'Usage percentages line up better.',
    ],
  },
  {
    version: '0.1.9', date: '2026-10-13',
    headlines: ['Accounts with plan names, usage meters and custom endpoints.', 'The chat and the terminal stay in sync when you switch between them.'],
    new: [
      'Rename any account. Each account shows its plan and email, for example Work - Max.',
      'Usage meters for each Claude account (5-hour and weekly), and a calm heads-up at 80%.',
      'Custom endpoint accounts for an AI gateway or local models such as Ollama and LiteLLM.',
      'Continue a chat in the terminal and the chat waits, so the two never both write. What you do in the terminal appears in the chat, and Return to chat picks up from there.',
      'If the terminal went in a different direction, the chat shows it as a branch.',
    ],
    improved: [
      'Menus and pop-ups never get cut off at the edge of the window.',
      'The model picker is one simple list: Auto at the top, then each model with a short note.',
      'The sidebar no longer jumps around when you click. Pinned projects stay where you put them.',
      'Hundreds of projects and chats are fine: All projects and Show all chats open a fast, searchable list.',
      'Opening a project always does the same thing: if it is open in a window, go there; otherwise open it as a tab.',
    ],
    fixed: [
      'A chat no longer fails to open when one of its saved context readings was incomplete.',
      'Gemini: the first reply after returning from the terminal is no longer lost.',
    ],
  },
  {
    version: '0.1.8', date: '2026-10-13',
    headlines: ['A Chrome-grade Browser panel, and accounts with their own sign-ins.', 'Tabs and terminal scrollback survive a restart.'],
    new: [
      'A Browser panel with dev-server detection, device mode, zoom and pop-out.',
      'Settings > Accounts: Claude, Gemini and Antigravity accounts, each with its own sign-in.',
      'Settings > Diagnostics and Report an Issue, which builds a local bundle you can read first. Nothing is uploaded.',
      'Project-first navigation: a Projects home and a project sidebar.',
      'Tabs and terminal scrollback survive a relaunch, and nothing re-runs by itself.',
    ],
    improved: ['Chats and terminals pick up your full shell setup, including PATH.', 'Differential updates verify correctly.'],
  },
  {
    version: '0.1.7', date: '2026-10-13',
    headlines: ['See what Claude\'s sub-agents are doing, live.', 'IDX works more like the terminal: queued messages, plan approval, readable steps.'],
    new: [
      'Sub-agents show as cards under the reply, live, with their own steps, tokens and a Stop button.',
      'A Running tray lists background commands and sub-agents, each with Stop.',
      'A context meter shows how full the conversation is. Compact now compacts it and leaves a marker.',
      'Open and continue chats you started in a terminal. IDX warns you before both write to the same chat.',
      'Phone access per chat: share a chat with the Claude app.',
      'Environment variables per profile.',
      'Gemini CLI runs in the chat view, for paid, API-key and company plans.',
    ],
    improved: [
      'A message you send while Claude works is queued and folded into the turn.',
      'Chats start in your Claude Code default mode. Thinking summaries are shown.',
      'Readable tool steps: commands with output, files read, edits with inline diffs, searches with match counts.',
      'Proper plan approval, questions answered as choices, and Deny and tell Claude why.',
      'Ask first now always asks before an edit, even when a plugin hook would have approved it.',
      'Banners for retries and usage limits. Messages from your hooks show as small rows.',
    ],
    fixed: ['The chat no longer gets stuck on Working.', 'Claude transcripts are always saved, even when IDX was opened from inside another Claude Code session.'],
  },
  {
    version: '0.1.6', date: '2026-10-12',
    headlines: ['Closing a tab no longer archives it, and a restart brings everything back.', 'A new chat creates nothing until you send.'],
    new: [
      'Archive is separate from closing, with Undo. Command-Shift-T reopens closed tabs, pop-outs and windows.',
      'Restart brings back your half-typed message in every chat, your scroll position and everything that was open.',
      'Each chat has its own message box.',
      'A note appears when two chats work in the same folder.',
    ],
    improved: [
      'Command-N creates nothing until you send. Quick chats get readable folder names.',
      'Faster and steadier: no jumping while replies stream, and one Claude process per chat.',
      'A calm, consistent motion style, and clearer wording: chat, project, quick chat, Save as project.',
      'Open in own window is visible on projects and quick chats.',
    ],
    fixed: ['The terminal tab name, diff colours, header alignment, and a waiting chat listed twice.'],
  },
  {
    version: '0.1.5', date: '2026-10-12',
    headlines: ['A calm new look with no purple.', 'Pop a chat, terminal, diff or file out into its own window.'],
    new: [
      'Pop a chat, terminal, diff or file out into its own window (Option-Command-N) and dock it back (Option-Command-B). Pop-outs come back after a restart.',
      'The model list shows before your first message.',
    ],
    improved: [
      'Calm new look: buttons are off-white in dark and graphite in light, the focus ring is quiet, and plan status is teal.',
      'Code blocks, diffs and the terminal are light in light mode. Code blocks wrap.',
      'Your data folder is private to you. A smaller app download.',
      'A popped-out chat shows its title once, Command-K lists each chat once, and error messages are plain.',
    ],
  },
  {
    version: '0.1.4', date: '2026-10-12',
    headlines: ['A new app icon, and a quick terminal drawer under the chat.', 'Quick chats move to their own list in the sidebar.'],
    new: [
      'Quick terminal drawer under the chat: Control-backtick toggles it, Esc goes to the terminal, Command-L takes you back to the chat.',
      'Open in lists your installed editors: Cursor, Finder, VS Code, Zed, Xcode.',
      'Quick chats move to a Chats list in the sidebar. The top strip keeps your folders and pinned chats, with Pin and Unpin in the chat menus.',
      'A signed and notarized install DMG.',
    ],
    improved: ['A new app icon: graphite and warm white, with a matching IDX Dev icon.'],
  },
  {
    version: '0.1.3', date: '2026-10-11',
    headlines: ['A Restart to update button in the top bar, and chats that survive sleep.'],
    new: [
      'A Restart to update button appears in the top bar when an update is ready. It warns you if chats are still running.',
      'Settings > Data & privacy with Remove all IDX data, and Help > Uninstall IDX.',
      'A branded install window when you open the download.',
    ],
    improved: [
      'Your chats and the background service survive your Mac going to sleep.',
      'Dev builds are fully IDX Dev, with an amber DEV icon, so they never get mixed up with the real app.',
    ],
  },
  {
    version: '0.1.2', date: '2026-10-11',
    headlines: ['IDX finds Claude Code wherever it is installed.'],
    new: [
      'Set the Claude Code path in Settings > General, and use Detect to find it for you.',
      'Home shows whether Claude Code is installed and signed in, with a one-click Sign in.',
    ],
    improved: ['If Claude Code is missing, your message is never lost, and you get clear buttons to fix it.'],
  },
  {
    version: '0.1.1', date: '2026-10-11',
    headlines: ['Smart paste, drag-and-drop, slash commands and @ file mentions in the message box.'],
    new: [
      'Message box: smart paste, drag-and-drop, / commands and @ file mentions.',
      'A Help menu, and each window is titled after its chat.',
      'Command-Q warns you if chats are still running.',
    ],
    improved: [
      'Dev builds are a separate IDX Dev app, so they never mix with the real one.',
      'Check for Updates always gives an answer, and a notification appears when an update is ready.',
      'Menus work with no window open, and relaunching from the Dock opens a window.',
    ],
  },
  {
    version: '0.1.0', date: '2026-10-11',
    headlines: ['The first release: a signed, notarized IDX with auto-update.'],
    new: ['The first signed and notarized release, with automatic updates.'],
  },
];

/** `major.minor.patch` as numbers, or null when the text is not a plain version. */
export function versionParts(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Negative when a is older than b, positive when newer, 0 when equal; unparseable versions compare as equal. */
export function compareVersions(a: string, b: string): number {
  const x = versionParts(a);
  const y = versionParts(b);
  if (!x || !y) return 0;
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

/** The entry for a version (a leading v is fine), or undefined. */
export function changelogEntry(version: string, list: readonly ChangelogEntry[] = CHANGELOG): ChangelogEntry | undefined {
  const v = version.trim().replace(/^v/, '');
  return list.find((e) => e.version === v);
}

/** Entries up to and including the running version, newest first: a build never lists changes it does not have. */
export function changelogUpTo(version: string, list: readonly ChangelogEntry[] = CHANGELOG): ChangelogEntry[] {
  return list.filter((e) => compareVersions(e.version, version) <= 0);
}

/** The section order and names an entry is shown with, everywhere. These sit under "You will see this". */
export const CHANGELOG_SECTIONS = [
  { key: 'new', label: 'New' },
  { key: 'improved', label: 'Improved' },
  { key: 'fixed', label: 'Fixed' },
  { key: 'removed', label: 'What we removed or merged' },
] as const;

/** IDX-752: the two groups What's new shows for every version. Same words as `WHATS_NEW` in config.ts (a test checks). */
export const CHANGELOG_GROUPS = {
  see: 'You will see this',
  behind: 'Behind the scenes',
} as const;

/** Markdown for a GitHub release body (also the update dialog text): headline, then New / Improved / Fixed. */
export function renderReleaseNotes(e: ChangelogEntry, productName = 'IDX'): string {
  const out: string[] = [`## What's new in ${productName} ${e.version}`, ''];
  for (const h of e.headlines) out.push(`**${h}**`, '');
  if (e.switches && e.switches.length > 0) out.push(switchLine(e.switches), '');
  for (const s of CHANGELOG_SECTIONS) {
    const lines = e[s.key];
    if (!lines || lines.length === 0) continue;
    out.push(`### ${s.label}`, ...lines.map((l) => `- ${l}`), '');
  }
  if (e.behind && e.behind.length > 0) out.push(`### ${CHANGELOG_GROUPS.behind}`, ...e.behind.map((l) => `- ${l}`), '');
  return `${out.join('\n').trim()}\n`;
}

/**
 * The headline lines (`**line**`, at most two) of release notes as `renderReleaseNotes` writes them. Anything else (the
 * HTML GitHub's feed gives when a release has no notes in latest-mac.yml, or no notes at all) gives none, never a guess.
 */
export function parseHeadlines(notes: unknown, max = 2): string[] {
  if (typeof notes !== 'string' || !(max > 0)) return [];
  const out: string[] = [];
  for (const raw of notes.split('\n')) {
    const m = /^\*\*(.+)\*\*$/.exec(raw.trim());
    if (m) out.push(m[1]!.trim());
    if (out.length >= max) break;
  }
  return out;
}

/**
 * `latest-mac.yml` with a top-level `releaseNotes` block (what electron-updater hands the app as `info.releaseNotes`,
 * so the update button can show the headlines before the update is installed). Replaces an existing block.
 */
export function withReleaseNotes(yml: string, notes: string): string {
  const lines = yml.replace(/\s+$/, '').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^releaseNotes:/.test(lines[i]!)) {
      while (i + 1 < lines.length && /^(\s|$)/.test(lines[i + 1]!)) i++;
      continue;
    }
    out.push(lines[i]!);
  }
  out.push('releaseNotes: |', ...notes.replace(/\s+$/, '').split('\n').map((l) => (l === '' ? '' : `  ${l}`)));
  return `${out.join('\n')}\n`;
}

/** IDX-708: the release-notes line naming the Labs switches (same words as `LABS.copy.releaseNote`; this file imports nothing). */
export function switchLine(names: readonly string[]): string {
  return `Switch: Settings ▸ Labs ▸ ${names.join(', ')}`;
}

/** The problems with a changelog list (empty = fine): order, dates, empty entries, ticket numbers in the prose. */
export function changelogProblems(list: readonly ChangelogEntry[] = CHANGELOG, maxHeadlines = 2): string[] {
  const bad: string[] = [];
  const seen = new Set<string>();
  list.forEach((e, i) => {
    const tag = `entry ${e.version}`;
    if (!versionParts(e.version)) bad.push(`${tag}: not a plain major.minor.patch version`);
    if (seen.has(e.version)) bad.push(`${tag}: listed twice`);
    seen.add(e.version);
    if (i > 0 && compareVersions(list[i - 1]!.version, e.version) <= 0) bad.push(`${tag}: must come after ${list[i - 1]!.version} (newest first)`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) bad.push(`${tag}: date must be YYYY-MM-DD`);
    // A release a person can see needs one or two headlines. An internal-only release (behind lines, and nothing
    // under New, Improved, Fixed or removed) has no headline: there is nothing to know before updating.
    const see = (e.new?.length ?? 0) + (e.improved?.length ?? 0) + (e.fixed?.length ?? 0) + (e.removed?.length ?? 0);
    const behind = e.behind?.length ?? 0;
    const internalOnly = behind > 0 && see === 0;
    if (e.headlines.length > maxHeadlines || (e.headlines.length < 1 && !internalOnly)) bad.push(`${tag}: needs one or two headlines`);
    if ((e.new?.length ?? 0) + (e.improved?.length ?? 0) + (e.fixed?.length ?? 0) + behind === 0) bad.push(`${tag}: lists nothing under New, Improved or Fixed`);
    for (const line of [...e.headlines, ...(e.new ?? []), ...(e.improved ?? []), ...(e.fixed ?? []), ...(e.removed ?? []), ...(e.behind ?? [])]) {
      if (line.trim() === '' || line !== line.trim()) bad.push(`${tag}: a line is empty or has stray spaces`);
      if (TICKET_IN_PROSE.test(line)) bad.push(`${tag}: ticket number in "${line.slice(0, 40)}" (plain words only)`);
    }
    for (const name of e.switches ?? []) if (name.trim() === '' || name !== name.trim()) bad.push(`${tag}: a switch name is empty or has stray spaces`);
  });
  return bad;
}
