import { CHAT_LIST, CHAT_WIDTH, DETAIL_LEVEL, DISPLAY, FILE_OPEN, KEEP_AWAKE, LABS, OPEN_LINKS, OPEN_MODE, PHONE_REMOTE, SETTING_HOMES, SETTINGS_NAV, SETTINGS_SEARCH, SIDEBAR_ITEMS, SMART_TITLES, type DisplaySizeId } from '#config';
import { CAPABILITIES_PAGE, labAlreadyDrawn, labHeld, labHome, labStaysInLabs } from '@idx/protocol/config-default-on';
import { CONTROL_SETTINGS } from '@idx/protocol/config-control';
import { SETTINGS_LOOK, type LookId } from '@idx/protocol/config-settings-look';
import { DICTATION, VOICE_NOTES } from '@idx/protocol/config-voice';
import { PHONE_FIND, findPairingOn } from '@idx/protocol/config-phone-find';
import { PHONE_RELAY } from '@idx/protocol/config-phone-relay';
import type { Home } from '@idx/protocol/config-settings-homes';
import type { HostSettings } from '../host/rpc';
import { matchScore } from '../palette/palette';
import type { SettingsSection } from '../store/store';
import type { Prefs } from '../theme/prefs';
import type { ThemePreference } from '../theme/theme';
import { lookById, lookForHome } from './look';
import { slotOf } from './row/homeValue';
import type { SettingsRoute } from './routes';

/**
 * ticket 935, ticket 1165: every Settings entry and every setting, findable by name and by plainer words, from ⌘K and from the search box in Settings. The rows are
 * BUILT from `SETTING_HOMES` (one record per stored key), so a new setting is findable the moment it has a home; Labs rows come from the live Labs
 * list (`labEntries`). Places that left Settings (Activity, Projects) are results too: they open their place.
 */
export interface SettingEntry {
  id: string;
  page: SettingsSection;
  /** What the result says. */
  title: string;
  /** The home key: the row is found by `data-setting-key`. */
  key?: string;
  /** The titled section it sits in (`data-settings-section`). */
  section?: string;
  /** A row of a page not yet converted to the row components is found by this label instead. */
  row?: string;
  /** A titled block, found by its heading. */
  block?: string;
  /** The whole page. */
  isPage?: true;
  /** In the page's Advanced fold: opened when the row is chosen. */
  fold?: boolean | string;
  /** Other names a person might type, space separated (never shown). */
  words?: string;
  /** The current value, in the words the control shows. */
  value?: (c: SettingValues) => string | null;
  /** The row shows only in some states: the page test does not require it. */
  sometimes?: true;
  /** A Labs feature row (`data-lab`). */
  lab?: string;
  /** A place: choosing it opens Activity or Projects, not a Settings page. */
  place?: { route: SettingsRoute; name: string };
  /** The list row to show when this result is chosen. */
  lens?: LookId;
}

/** What a value is read from: this window's preferences, the colour scheme and the host's settings (null until they load). */
export interface SettingValues { prefs: Prefs; theme: ThemePreference; host: HostSettings | null; windowId: string }

const C = SETTINGS_SEARCH.copy;
const THEME_LABELS: Record<string, string> = { system: 'System', light: 'Light', dark: 'Dark' };
/** Stored `null` means On for these. */
const NULL_IS_ON = new Set(['rowLine', 'showRowModel', 'chatHeaderLabels']);
/** Value words for the keys whose value is a choice, by home key. */
const CHOICE_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  chatWidth: CHAT_WIDTH.labels, detailLevel: DETAIL_LEVEL.labels, chatSurface: OPEN_MODE.labels, linkMode: OPEN_LINKS.labels, fileOpen: FILE_OPEN.labels,
  theme: THEME_LABELS, keepAwake: KEEP_AWAKE.copy.modeLabels, smartTitles: { off: SMART_TITLES.copy.off, local: SMART_TITLES.copy.local, gemini: SMART_TITLES.copy.gemini },
  chatOrder: CHAT_LIST.copy.orderChoices, shortcutHintMode: { normal: 'Once', relentless: 'Every time' },
};

/** The current value of a key in words, or null while the host's settings have not arrived. */
function valueOf(key: string, c: SettingValues): string | null {
  if (key === 'displaySize') {
    const own = c.prefs.displaySizeByWindow[c.windowId] as DisplaySizeId | undefined;
    return own && own !== 'auto' ? `${DISPLAY.labels[own]} (${DISPLAY.copy.thisWindow.toLowerCase()})` : DISPLAY.labels[c.prefs.displaySize];
  }
  if (key === 'newChatCli') return c.prefs.newChatCli === 'last' ? 'Last used' : String(c.prefs.newChatCli);
  if (key === 'cliMarkColour') return c.prefs.cliMarkColour === false ? 'Monochrome' : 'Colour';
  const slot = slotOf(key);
  let raw: unknown;
  if (slot.store === 'theme') raw = c.theme;
  else if (slot.store === 'prefs') {
    const p = c.prefs as unknown as Record<string, unknown>;
    raw = slot.child === null ? p[slot.parent] : ((p[slot.parent] as Record<string, unknown> | null) ?? {})[slot.child];
    if (slot.parent === 'sidebarItems' && slot.child) raw = raw === undefined ? SIDEBAR_ITEMS.find((i) => i.id === slot.child)?.default : raw;
  } else {
    if (!c.host) return null;
    const h = c.host as unknown as Record<string, unknown>;
    raw = slot.child === null ? h[slot.parent] : ((h[slot.parent] as Record<string, unknown> | undefined) ?? {})[slot.child];
    raw ??= CONTROL_SETTINGS[key]?.default ?? slot.defaultRaw;
  }
  if (NULL_IS_ON.has(key)) return raw === false ? C.off : C.on;
  if (typeof raw === 'boolean') return raw ? C.on : C.off;
  if (typeof raw === 'number') return raw.toLocaleString('en-US');
  if (typeof raw === 'string') return raw === '' ? null : CHOICE_LABELS[key]?.[raw] ?? raw;
  if (raw === null || raw === undefined) return null;
  return null;
}

/** Other names a person might type, by home key (the title and the entry name are matched too). */
const WORDS: Readonly<Record<string, string>> = {
  displaySize: 'zoom scale text size font size bigger smaller larger ui size density 4k this window',
  theme: 'theme dark mode light mode colour scheme color scheme appearance night',
  chatWidth: 'reading width narrow wide column', detailLevel: 'verbosity steps tool calls summary everything',
  notifyAttention: 'notifications alerts approval banner', notifyFinished: 'notifications alerts done complete', notifySound: 'audio chime beep noise',
  keepAwake: 'sleep power caffeinate battery', editor: 'editor vscode cursor zed xcode', linkMode: 'browser safari chrome built-in urls',
  newChatCli: 'default cli agent claude gemini grok cursor antigravity kimi opencode deepseek',
  rememberModeChoice: 'permission mode default bypass run without asking ask accept edits plan trust', approvalBypassHeld: 'bypass run without asking hold ask money secrets force push delete',
  approvalTimeoutSec: 'timeout approvals away', approvalAwayMinutes: 'auto approve approvals away', approvalCautionWhenAway: 'auto approve approvals away',
  bypassNoticeEmail: 'report digest mail', agentsControlMacApps: 'automation osascript mac permissions', smartTitles: 'summary description tags topics gemini local model',
  rowLine: 'sidebar subtitle preview second line', recapOn: 'summary catch up idle', composerVim: 'vi modal editing composer', shellMode: 'bang shell terminal',
  stopWithSingleEsc: 'interrupt escape cancel', usageTracking: 'usage ledger tokens cost time record', recallIndex: 'recall history other clis past chats',
  recallTools: 'recall history memory', sandboxCleanupDays: 'cleanup tidy sandboxes archive', tidyEmptyChats: 'blank cleanup archive',
  mcpReadTools: 'mcp server bridge tools control', jira: 'atlassian tickets', workingRulesEnabled: 'rules pack instructions', intelFilesEnabled: 'claude.md agents.md intel',
  'action:backupNow': 'backup copy safety', 'action:removeAllData': 'uninstall delete everything', 'action:rebuildIndexes': 'search index rebuild',
  'action:forgetCliMemory': 'forget last model mode effort account remembered cli', 'action:detectAll': 'find clis path binary',
};
const PAGE_WORDS: Partial<Record<SettingsSection, string>> = {
  general: 'new chats links files restart terminals browser',
  notifications: 'alerts sound banner email spend watch phone',
  appearance: 'look theme colours colors dark light display size zoom font',
  shortcuts: 'keys keyboard hotkeys keybindings shortcuts hints',
  profiles: 'accounts logins sign in clis claude gemini grok cursor kimi codex',
  connections: 'jira integrations mcp tools',
  phone: 'mobile iphone remote pair',
  rules: 'memory instructions claude.md agents.md context lessons',
  permissions: 'approvals bypass run without asking allow deny ask safety permission',
  data: 'storage backups disk delete uninstall privacy archive',
  labs: 'experiments beta features',
  diagnostics: 'health logs errors debug versions',
  about: 'version updates licence notices',
  capabilities: 'features on off what it can do switches tools',
};

/** The capability list, then the 10 entries, then the 3 of Advanced. */
export const PAGE_LIST: readonly { id: SettingsSection; label: string; icon: string; advanced: boolean }[] = [
  { id: 'capabilities', label: CAPABILITIES_PAGE.label, icon: CAPABILITIES_PAGE.icon, advanced: false },
  ...SETTINGS_NAV.entries.map((e) => ({ id: e.id as SettingsSection, label: e.label, icon: e.icon, advanced: false })),
  ...SETTINGS_NAV.advanced.map((e) => ({ id: e.id as SettingsSection, label: e.label, icon: e.icon, advanced: true })),
];
/** The label of a Settings page. */
export const pageLabel = (id: SettingsSection): string => PAGE_LIST.find((p) => p.id === id)?.label ?? id;

function pageEntries(): SettingEntry[] {
  const stored = PAGE_LIST.map((p) => ({ id: `page:${p.id}`, page: p.id, title: p.label, isPage: true as const, ...(PAGE_WORDS[p.id] ? { words: PAGE_WORDS[p.id]! } : {}) }));
  const renamed = SETTINGS_LOOK.items.filter((item) => item.label !== pageLabel(item.section)).map((item) => ({
    id: `look:${item.id}`, page: item.section, title: item.label, isPage: true as const, lens: item.id, words: item.words,
  }));
  return [...stored, ...renamed];
}

/** Places that left Settings: a result that opens Activity or Projects. */
function placeEntries(): SettingEntry[] {
  const P = (id: string, title: string, words: string, route: SettingsRoute, name: string): SettingEntry => ({ id: `place:${id}`, page: 'general', title, words, place: { route, name } });
  return [
    P('activity', 'Activity', 'usage limits quota plan cost spend tokens scheduled', { view: 'activity' }, 'Activity'),
    P('activity-time', 'Time', 'time ledger where did my time go worklog hours week focus', { view: 'activity', region: 'time' }, 'Activity'),
    P('archived', 'Archived', 'archive archived restore delete projects chats sandboxes', { view: 'projects', tab: 'archived' }, 'Projects › Archived'),
    P('past', 'Past chats', 'archive past chats found folders other clis history resume', { view: 'projects', tab: 'past' }, 'Projects › Past chats'),
    // ticket 1268: the voice card (desktop dictation and phone voice notes) has no home key of its own: found by its section on both pages.
    { id: 'section:dictation', page: 'general', title: DICTATION.copy.settings.title, section: DICTATION.copy.settings.name, words: DICTATION.copy.searchWords, sometimes: true },
    { id: 'section:voice-notes', page: 'phone', title: VOICE_NOTES.copy.settings.title, section: 'Voice notes', words: DICTATION.copy.searchWords, sometimes: true },
    // ticket 1356: Settings ▸ Phone rows (no home keys; found by their section). Shown only while phone access is on; the last three in Advanced.
    // ticket 1362: finding follows phone access; its off-switch is in Advanced ▸ Home Wi-Fi.
    { id: 'section:phone-find', page: 'phone', title: PHONE_FIND.copy.findSwitch, section: PHONE_FIND.copy.homeTitle, fold: true, words: 'find bonjour wi-fi wifi discover nearby same network reconnect address changed visible local network', sometimes: true },
    { id: 'section:phone-access', page: 'phone', title: PHONE_REMOTE.copy.onEncrypted, section: 'Phone access', words: 'phone iphone pair qr code turn off encrypted listening port use idx from your iphone', sometimes: true },
    { id: 'section:phone-bypass', page: 'phone', title: PHONE_REMOTE.copy.bypassFromPhone, section: 'Run without asking', words: 'bypass phone permission approve', sometimes: true },
    // Round 6: pairing by finding does not ship, so nothing can turn a phone away: no Turned away list to find.
    ...(findPairingOn() ? [{ id: 'section:phone-turned-away', page: 'phone' as const, title: PHONE_FIND.copy.ignoredTitle, section: 'Turned away', words: 'ignored refused blocked phones find wi-fi', sometimes: true as const }] : []),
    { id: 'section:phone-unencrypted', page: 'phone', title: PHONE_FIND.copy.unencrypted, section: PHONE_FIND.copy.homeTitle, fold: true, words: 'plain unencrypted unsealed home wifi wi-fi lan older web phone', sometimes: true },
    { id: 'section:phone-away', page: 'phone', title: PHONE_REMOTE.copy.awayTitle, section: PHONE_FIND.copy.awayTitle, fold: true, words: 'away address outside remote', sometimes: true },
    { id: 'section:phone-relay', page: 'phone', title: PHONE_RELAY.copy.title, section: PHONE_FIND.copy.awayTitle, fold: true, words: 'relay server room qr', sometimes: true },
  ];
}

/** One entry per home of kind `setting`: the whole index of single settings. */
function homeEntries(): SettingEntry[] {
  const out: SettingEntry[] = [];
  for (const [key, home] of Object.entries(SETTING_HOMES) as [string, Home][]) {
    if (home.kind !== 'setting') continue;
    out.push({
      id: `key:${key}`, page: home.entry as SettingsSection, title: home.label, key, section: home.section, ...(home.advanced ? { fold: true } : {}),
      ...(WORDS[key] || home.words ? { words: `${WORDS[key] ?? ''} ${home.words ?? ''}`.trim() } : {}),
      value: (c) => valueOf(key, c),
    });
  }
  return out;
}

/** The Labs features (their rows are listed live, so each is found by its own name). */
export function labEntries(features: ReadonlyArray<{ id: string; name: string; state: string; retired?: boolean | undefined }>): SettingEntry[] {
  return features.filter((f) => !f.retired && !labAlreadyDrawn(f.id) && !labHeld(f.id)).map((f) => ({
    id: `lab:${f.id}`, page: labHome(f.id), title: f.name, lab: f.id, words: labStaysInLabs(f.id) ? 'labs experiment' : 'feature',
    value: () => LABS.copy.stateLabels[f.state as keyof typeof LABS.copy.stateLabels] ?? null,
  }));
}

/** Every page, place and setting (built on first use). */
let all: readonly SettingEntry[] | null = null;
export const settingEntries = (): readonly SettingEntry[] => (all ??= [...pageEntries(), ...placeEntries(), ...homeEntries()]);

/** The icon name of the entry's Settings page (as in the Settings nav). */
export const iconNameOf = (e: SettingEntry): string => (e.place ? 'ArrowUpRight' : PAGE_LIST.find((p) => p.id === e.page)?.icon ?? 'SlidersHorizontal');

/** The breadcrumb of an entry: the entry, then the section, then Advanced when it is folded away. A place says where it opens. */
export function whereOf(e: SettingEntry): string {
  if (e.place) return SETTINGS_NAV.copy.placeResult(e.place.name);
  const id = e.lens ?? (e.isPage ? null : lookForHome(e.page, e.section));
  const page = id ? lookById(id).label : pageLabel(e.page);
  if (e.isPage) return '';
  const parts = [page, ...(e.section && e.section !== page ? [e.section] : []), ...(e.fold ? [SETTINGS_NAV.copy.advanced] : [])];
  return parts.join(' › ');
}

/**
 * The entries that match `query`, best first, each with its score on ⌘K's scale. The title counts most; the other names, the page name and the section
 * count as a hint (so "zoom" finds Display size and "theme" finds Colour scheme). A place ranks above the settings that merely mention its word.
 */
export function searchSettings(entries: readonly SettingEntry[], query: string, limit: number): { entry: SettingEntry; score: number }[] {
  if (!query.trim()) return [];
  return entries
    .map((entry) => {
      const s = matchScore(query, entry.title, `${entry.words ?? ''} ${whereOf(entry)} ${entry.row ?? ''}`);
      // A page ranks just above its own rows when both match equally; a place ranks above a setting that only mentions its word.
      return s === null ? null : { entry, score: s + (entry.isPage ? 1 : 0) + (entry.place ? SETTINGS_SEARCH.placeBoost : 0) };
    })
    .filter((x): x is { entry: SettingEntry; score: number } => x !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
