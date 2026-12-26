import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Every renderer source the user can see: components, logic, styles and the HTML shell.
// CSS is read from disk: with Vitest's `css: false`, `?raw` CSS imports come back as "".
const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const cssFiles = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? cssFiles(p) : n.endsWith('.css') ? [p] : [];
});
const files = {
  ...import.meta.glob(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!../test/**'], {
    query: '?raw', import: 'default', eager: true,
  }),
  ...import.meta.glob('../../index.html', { query: '?raw', import: 'default', eager: true }),
  ...Object.fromEntries(cssFiles(SRC).map((p) => [`../${relative(SRC, p)}`, readFileSync(p, 'utf8')])),
} as Record<string, string>;

const RULES: [string, RegExp][] = [
  ['hex colour', /#[0-9a-fA-F]{3,8}\b(?![\w-])/],
  ['colour function', /\b(?:rgba?|hsla?|oklch|oklab)\(/],
  ['arbitrary px/rem value', /\[[0-9.]+(?:px|rem|em)\]/],
  ['default palette class', /\b(?:bg|text|border|ring|fill|stroke|from|to|via)-(?:zinc|neutral|gray|slate|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)\b/],
  ['foreign brand name (identity rule e)', /\bT3\b|Anthropic|\bHangar\b/],
  ['gold accent (not part of the IDX palette)', /\b(?:gold|amber)-/],
  ['raw px length (use a size token)', /(?<![\w-])\d+(?:\.\d+)?px\b/],
  ['literal product name (use PRODUCT_NAME)', /\bIDX\b/],
  ['per-theme colour override (both themes live in @idx/tokens)', /\bdark:(?:[\w-]+:)*(?:bg|text|border|ring|fill|stroke|outline|shadow|decoration|caret|accent|from|to|via|divide)-/],
  ['inline style size/colour', /style=\{\{[^}]*(?:px|#[0-9a-f]{3})/i],
];

describe('token guard', () => {
  it('scans components, logic, styles and index.html', () => {
    const paths = Object.keys(files);
    expect(paths.some((p) => p.endsWith('.tsx'))).toBe(true);
    expect(paths.some((p) => p.endsWith('.ts'))).toBe(true);
    expect(paths.some((p) => p.endsWith('styles.css'))).toBe(true);
    expect(paths.some((p) => p.endsWith('index.html'))).toBe(true);
    for (const [path, src] of Object.entries(files)) expect(src.length, `${path} read as empty`).toBeGreaterThan(0);
  });
  it('catches a literal colour in CSS (scratch copy of styles.css)', () => {
    const styles = files['../styles.css'] ?? '';
    expect(styles).toContain('@utility');
    const scratch = `${styles}\n.scratch { color: #ff0000; }\n`;
    const hits = RULES.filter(([, re]) => re.test(scratch)).map(([name]) => name);
    expect(hits).toContain('hex colour');
    expect(RULES.filter(([, re]) => re.test(styles))).toEqual([]);
  });
  it('catches per-theme overrides, including stacked variants (scratch copy of a component)', () => {
    const rule = RULES.find(([n]) => n.startsWith('per-theme'))![1];
    const src = files['../chat/NoAnswerCard.tsx'] ?? '';
    expect(rule.test(src)).toBe(false);
    for (const cls of ['dark:bg-card', 'dark:hover:bg-card', 'dark:placeholder:text-subtle-foreground', 'dark:shadow-menu', 'dark:group-hover:focus-visible:ring-ring']) {
      expect(rule.test(src.replace('transcript-card', `transcript-card ${cls}`)), cls).toBe(true);
    }
  });
  for (const [path, src] of Object.entries(files)) {
    it(`${path} uses tokens only`, () => {
      for (const [name, re] of RULES) expect(re.test(src), `${name} in ${path}`).toBe(false);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------------------------------
// IDX-1170 meaning-map guard (colour lane T). Spec: COLOUR-TYPE-SPEC.md §3.5 test 2; the table is docs/design/design-language.md §0.
//
// The old status classes below are ALIASES or deprecated hues (packages/tokens ROLE_ALIASES / DEPRECATED_ROLES). Components still paint with
// them; each lane (M modes, S status, Y type) moves its files off them. So this guard is a RATCHET: a file may use a deprecated class only
// if it is listed in DEPRECATED_BASELINE with that family; a file not listed may use none; a listed file may drop a class (the stale entry
// shows in the test name so the next lane deletes it) but never gain one. Delete the entry when the file is clean.
// ---------------------------------------------------------------------------------------------------------------------------------
const DEPRECATED = [
  'warning', 'warning-foreground', 'warning-surface', 'warning-border', 'info', 'info-foreground', 'info-surface',
  'status-working', 'status-input', 'status-plan', 'tab-active', 'attn-needs', 'attn-needs-foreground',
] as const;
const COLOUR_PREFIX = 'bg|text|border|ring|outline|fill|stroke|decoration|divide|caret|accent|from|via|to|placeholder|shadow';
const DEP_ALT = [...DEPRECATED].sort((a, b) => b.length - a.length).join('|');
const DEP_CLASS = new RegExp(`(?:^|[\\s'"\`:!\\[])(?:${COLOUR_PREFIX})-(${DEP_ALT})(?![\\w-])`, 'g');
const DEP_VAR = new RegExp(`var\\(--(?:idx|color)-(${DEP_ALT})\\)`, 'g');
/** The deprecated colour families a source paints, sorted. */
export function deprecatedFamilies(src: string): string[] {
  const found = new Set<string>();
  for (const m of src.matchAll(DEP_CLASS)) found.add(m[1]!);
  for (const m of src.matchAll(DEP_VAR)) found.add(m[1]!);
  return [...found].sort();
}

/** Renderer sources (relative to apps/renderer/src) that still paint a deprecated family. Shrink only. */
const DEPRECATED_BASELINE: Record<string, string> = {
  // Ticket 1172 (lane S) moved every file it owns; lanes M and A, wave 2 and the polish lanes moved theirs. What is left is `tab-active`, an alias of the
  // selected overlay (polish lane P3).
  'panel/BrowserTabPicker.tsx': 'tab-active',
};
/** Phone web (apps/phone/src, CSS var names). */
const PHONE_BASELINE: Record<string, string> = {};
/** Native (apps/mobile/src, role names `c['…']`, plus the ROLES list in theme.ts). */
const NATIVE_BASELINE: Record<string, string> = {
  // Ticket 1172: wave 2 E (chat/Approval, chat/NextWaiting), wave 2 B (screens/InboxV2) and the legacy role names theme.ts keeps for them.
  'chat/Approval.tsx': 'attn-needs attn-needs-foreground',
  'chat/NextWaiting.tsx': 'attn-needs-foreground warning-border',
  'screens/InboxV2.tsx': 'attn-needs warning-foreground warning-surface',
  'theme.ts': 'attn-needs attn-needs-foreground warning-border warning-foreground warning-surface',
};

const ROOT = join(SRC, '..', '..');
const sourceFiles = (dir: string, ext: RegExp): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? (n === 'node_modules' ? [] : sourceFiles(p, ext)) : ext.test(n) && !/\.test\./.test(n) ? [p] : [];
});

describe('meaning-map guard: deprecated status classes only where a lane still has to move them', () => {
  it('detects classes, variants, opacity and CSS variables (self-test)', () => {
    expect(deprecatedFamilies('<p className="text-warning-foreground hover:bg-warning-surface/40 [&_svg]:text-info">')).toEqual(['info', 'warning-foreground', 'warning-surface']);
    expect(deprecatedFamilies('.x { color: var(--idx-attn-needs-foreground); } .y { background: var(--color-status-working); }')).toEqual(['attn-needs-foreground', 'status-working']);
    expect(deprecatedFamilies('<p className="text-ok-text bg-danger-surface text-attn border-focus text-information">')).toEqual([]);
  });
  it('the baseline only names files that exist', () => {
    for (const rel of Object.keys(DEPRECATED_BASELINE)) expect(Object.keys(files).some((p) => p === `../${rel}`), rel).toBe(true);
  });
  for (const [path, src] of Object.entries(files)) {
    const rel = path.replace(/^\.\.\//, '');
    const allowed = (DEPRECATED_BASELINE[rel] ?? '').split(' ').filter(Boolean);
    const found = deprecatedFamilies(src);
    const stale = allowed.filter((a) => !found.includes(a));
    it(`${rel} paints no deprecated status class beyond its baseline${stale.length ? ` (BASELINE IS STALE: drop ${stale.join(', ')})` : ''}`, () => {
      expect(found.filter((f) => !allowed.includes(f)), `${rel} gained a deprecated class: use the meaning token (see ROLE_ALIASES in packages/tokens/src/tokens.ts)`).toEqual([]);
    });
  }
  it('phone web styles use no deprecated var beyond the baseline', () => {
    const dir = join(ROOT, 'phone', 'src');
    for (const p of sourceFiles(dir, /\.(css|tsx?)$/)) {
      const rel = p.slice(dir.length + 1);
      const allowed = (PHONE_BASELINE[rel] ?? '').split(' ').filter(Boolean);
      expect(deprecatedFamilies(readFileSync(p, 'utf8')).filter((f) => !allowed.includes(f)), `phone ${rel}`).toEqual([]);
    }
  });
  it('native uses no deprecated role beyond the baseline', () => {
    const dir = join(ROOT, 'mobile', 'src');
    const alt = DEPRECATED.filter((d) => d !== 'info' && d !== 'tab-active').sort((a, b) => b.length - a.length).join('|');
    const re = new RegExp(`c\\[['"](${alt})['"]\\]`, 'g');
    for (const p of sourceFiles(dir, /\.tsx?$/)) {
      const rel = p.slice(dir.length + 1);
      const src = readFileSync(p, 'utf8');
      const found = new Set([...src.matchAll(re)].map((m) => m[1]!));
      if (rel === 'theme.ts') for (const m of src.matchAll(new RegExp(`'(${alt}|info)'`, 'g'))) found.add(m[1]!);
      const allowed = (NATIVE_BASELINE[rel] ?? '').split(' ').filter(Boolean);
      expect([...found].filter((f) => !allowed.includes(f)), `native ${rel}`).toEqual([]);
    }
  });
});

describe('meaning-map guard: amber means Needs you, red means stop and read', () => {
  /** Files whose job is "this waits on you" (or a meter that reaches its warn line). `attn*` classes may appear only here. Add a file, with a reason in the PR, if it does too. */
  const ATTN_FILES = [
    // IDX-1570: the header panel group's Needs you mark: an amber dot before Details while the chat waits on you.
    /^shell\/PanelToggles\.tsx$/,
    // ticket 1587: the master's digest card: its border is amber only while it holds a Needs you update (the row says "Needs you").
    /^master\/MasterDigest\.tsx$/,
    // ticket 1969: "this agent is not installed": it blocks the chat until the person acts, like the other setup notices.
    /^composer\/OtherSetupNotice\.tsx$/,
    // The usage icon's dot: an account near its plan limit (it will soon wait on you).
    /^usage\/lowLimit\.tsx$/,
    // ticket 1259 round 2: the New chat page's Needs you area; its dot is amber because chats there wait on you.
      // Settings ▸ Phone: a pairing not seen for weeks waits on you to keep or remove it (its key can still connect).
    /^settings\/Devices\.tsx$/,
    // Settings covers the window: its header's "N need you" is amber because chats wait on you.
    /^settings\/SettingsView\.tsx$/,
    // ticket 1265: the Details column's tool-server dot is amber only for a server that needs the person to sign in (it waits on them).
    /^info\/(?:ChatInfoView|ToolsTab)\.tsx$/,
    // Ticket 1264: a folded sidebar group's roll-up dots; the amber one says a chat inside waits on you.
    /^sidebar\/RollupMark\.tsx$/,
    // ticket 1563: the dot on a folded sidebar section header; amber says a chat inside waits on you.
    /^sidebar\/SectionFold\.tsx$/,
    // Ticket 1264: All chats colours the line of a chat that waits on you (what it asks) amber.
    /^browse\/AllChatsPage\.tsx$/,
    // ticket 2043: the search box says "Needs you" on the row of a chat that waits on you.
    /^palette\/CommandPalette\.tsx$/,
    /^ui\/(StatusGlyph|attentionVisual|Badge|Toast|Tabs)\.tsx?$/,
    // Ticket 1164 (wave 3 kit): the generic parts that draw the Needs-you meaning when they are told to: a Card's `alert` rail, a Chip's `attn` tone (the status and risk chips),
    // a Meter at its near-limit line, a Notice that waits on the person.
    /^ui\/(Card|Chip|Meter|Notice)\.tsx$/, /^chat\/(ChatStatusPill|PermissionCard|risk|SessionHeader|ChatStatus|BackgroundWork|ContextMapView|TerminalAttention|QuestionCard|PlanCard)\.tsx?$/,
    /^approval\//, /^inbox\//, /^newchat\/NewChatDeck\.tsx$/ /* ticket 1259: the New chat page lists what waits on you */, /^ship\/ShipSheet\.tsx$/ /* ticket 1183: the "No ticket key" warning waits on you (amber with a triangle) */, /^home\//, /^cockpit\//, /^accounts\//, /^sidebar\/(Sidebar|NeedsYouRail|SidebarRail|WatchList|marks|rowDetail)\.tsx?$/, /^app\/ApprovalsRail\.tsx$/,
    /^shell\/(TopBar|TilesView)\.tsx$/, /^composer\/(ContextRing|ChatSettings)\.tsx$/, /^details\/ItemViews\.tsx$/, /^activity\/(TimeRegion|LimitsRegion|InboxLimitsLine)\.tsx$/, // ticket 1165: the time-waiting lane; a limit meter at the warn line and its "Near limit" word (colour spec 3.1: Limits and meters)
    // Ticket 1172: a CLI setup notice that blocks the CLI until you act, a row or count that waits on you, a held command, a start that failed and needs a retry,
    // and the CLI mark's own surface inside an amber card.
    /^(?:claude\/ClaudeSetupNotice|cursor\/CursorSetupNotice|gemini\/GeminiPreflight|gemini\/GeminiSetupNotice|grok\/GrokSetupNotice|startfailure\/StartFailureView)\.tsx$/,
    /^(?:browse\/Browser|orchestration\/ChildrenBoard|orchestration\/LeadStrip|chat\/ChildResultRow|compare\/CompareDialog|schedules\/ScheduledPage|shell\/ProjectStrip|chat\/CommandSteps|ui\/CliMark)\.tsx$/,
    // A run that waits on the person: the amber dot, the amber line, and the reason box.
    /^agentruns\/(?:RunDot|ReasonBox)\.tsx$/, // ticket 1600: RunView's reason box became ReasonBox (the Work list draws it in a row's detail)
    /^agentruns\/AgentsRoster\.tsx$/, // ticket 1574: the roster's Needs you row state word and the amber part of its count line (the agent waits on you)
    /^compare\/TryPage\.tsx$/, // ticket 1330: the dot on a try lane's tab shows only while that lane waits on you (status needs_you)
    /^composer\/WorkersLine\.tsx$/, // ticket 1330: the amber part of the workers line is the count of workers that need you
    /^settings\/pages\/capabilities\.tsx$/, // ticket 1330: the amber state word is "needs setup": the feature waits on the person to set it up
    /^settings\/Toolbox\.tsx$/, // ticket 1330: an item that needs your trust, or an agent asking for a secret, waits on you. Its other amber notes (registry, unpinned, not shared) are cautions and are being recoloured in ticket 1327
    /^composer\/switcher\/ModelSwitcher\.tsx$/, // ticket 1266: an account's limit dot at the warn line, always beside its "Near limit" words (colour spec 3.1: Limits)
    /^projects\/ProjectsTable\.tsx$/, // ticket 1259 (pages): the Status cell's "2 need you" (with its dot) is the Needs you count of that project
    /^styles\.css$/, // the terminal in front pulses its edge once when its chat starts needing you
  ];
  const ATTN = new RegExp(`(?:^|[\\s'"\`:!\\[])(?:${COLOUR_PREFIX})-attn(?:-text|-surface|-border)?(?![\\w-])|var\\(--(?:idx|color)-attn(?:-text|-surface|-border)?\\)`);
  const DANGER = new RegExp(`(?:^|[\\s'"\`:!\\[])(?:${COLOUR_PREFIX})-danger(?:-text|-surface|-solid)?(?![\\w-])|var\\(--(?:idx|color)-danger(?:-text|-surface|-solid)?\\)`);
  /** A file that paints red must say why: a stop or failure glyph, or a word of the danger meaning. */
  const DANGER_CUE = /\b(?:FailedLine|ErrorIcon|RiskIcon|ShieldAlert|OctagonAlert|CircleAlert|XCircle|TriangleAlert|Trash2?|X)\b|\b(?:Bypass|High risk|Failed|Error|Delete|Remove|Discard|Stop|Archive|Destructive|Limit reached)\b/;
  /** Exceptions (path -> reason). Empty on purpose; a file added here needs a one-line reason. */
  const DANGER_EXCEPTIONS: Record<string, string> = {
    'accounts/ExistingFolder.tsx': 'each check line starts with its own mark character (check, !, cross) and the check text names the problem',
    'antigravity/AntigravityChat.tsx': 'the red line is the sentence that says why it stopped (plainStop)',
    'chat/ResultBlock.tsx': 'the red run is a failed check in words (ok === false)',
    'settings/JiraCard.tsx': 'the red word is the Remove button (JIRA copy.remove) and its confirm',
    'shell/CloneDialog.tsx': 'the red line is an alert that says what failed (errorMessage)',
    'shell/HostsDialog.tsx': 'the red line is an alert that says what failed (errorMessage)',
    'inbox/ReviewGroup.tsx': 'the red line is a failed check in words ("<name> failed", from the verdict)',
    'chat/WorkRow.tsx': 'the red run is the words "N failed" (WORK_ROW.failed)',
    'composer/switcher/ModelSwitcher.tsx': 'the red dot of a limited account always sits beside its words "Limited until <time>"',
    'ui/CliMark.tsx': 'the error surface is a CLI mark inside an error card; the card carries the glyph and the word',
    'ui/attentionVisual.ts': 'maps the error reason to the X glyph of StatusGlyph and red text beside it',
    // Ticket 1164 (wave 3 kit): generic parts. Each paints red only when told to (a variant, a state or an error prop) and its caller supplies the word or glyph.
    'ui/Button.tsx': 'the danger variant is the destructive action; its label (Delete, Remove, Stop) is the word',
    'ui/Card.tsx': 'the alert variant with the danger tone is a failure card; its title and body say what failed',
    'ui/Field.tsx': 'the error line is the words; the control beside it is marked aria-invalid',
    'ui/Input.tsx': 'the invalid edge only shows beside the Field error text',
    'ui/Meter.tsx': 'the reached tone (a rejected window, passed in by the caller) is read out in aria-valuetext and shown beside the meter as its words',
    'ui/Select.tsx': 'the invalid edge only shows beside the Field error text',
    'ui/Textarea.tsx': 'the invalid edge only shows beside the Field error text',
    'ui/DateTime.tsx': 'the error sentence is the words (unreadable or out of range) and the field is marked aria-invalid',
    'agentruns/RunDot.tsx': 'the red dot is a run that stopped or failed; the word beside the dot says the same',
    'agentruns/ReasonBox.tsx': 'the red box is a run that failed, was stopped, hit a limit, or was blocked; the sentence in the box says which',
    'schedules/ScheduledPage.tsx': 'a failed run is red beside the word Failed from the schedule copy; Delete is the danger button',
  };
  it('detects the new classes (self-test)', () => {
    expect(ATTN.test('<p className="text-attn-text">')).toBe(true);
    expect(ATTN.test('<p className="text-attention-x">')).toBe(false);
    expect(DANGER.test('<p className="bg-danger-surface">')).toBe(true);
    expect(DANGER.test('<p className="text-danger-text/80">')).toBe(true);
    expect(DANGER.test('<p className="text-dangerous">')).toBe(false);
  });
  it('the allow-list names real paths', () => {
    const rels = Object.keys(files).map((p) => p.replace(/^\.\.\//, ''));
    for (const re of ATTN_FILES.slice(0, 2)) expect(rels.some((r) => re.test(r)), String(re)).toBe(true);
  });
  for (const [path, src] of Object.entries(files)) {
    const rel = path.replace(/^\.\.\//, '');
    if (!/\.(tsx?|css)$/.test(rel)) continue;
    if (ATTN.test(src)) {
      it(`${rel} paints amber only because it means Needs you`, () => {
        expect(ATTN_FILES.some((re) => re.test(rel)), `${rel}: amber (attn*) means "waits on you"; add the file to ATTN_FILES with a reason if it does`).toBe(true);
      });
    }
    if (DANGER.test(src)) {
      it(`${rel} paints red only with a stop cue (glyph or word)`, () => {
        expect(DANGER_EXCEPTIONS[rel] !== undefined || DANGER_CUE.test(src.replace(/danger/gi, '')), `${rel}: red (danger*) needs a ShieldAlert/OctagonAlert/CircleAlert/X glyph or a stop word (Bypass, High risk, Failed, Error, Delete...)`).toBe(true);
      });
    }
  }
});

describe('surface guard: a floating surface is lifted by a border and a shadow, not only by its fill', () => {
  // A light popover is the same white as a card (told apart only by its border and the `menu` shadow); in dark the step is 1.13. Inline hints that never float are exempt.
  const INLINE = new Set(['panel/LineWhy.tsx', 'newchat/ChatSuggestions.tsx', 'shell/UpdatePill.tsx', 'ui/Card.tsx' /* ticket 1164: a raised card is a card on a card, told apart by fill and hairline; it never floats */]);
  for (const [path, src] of Object.entries(files)) {
    const rel = path.replace(/^\.\.\//, '');
    if (!/\.tsx$/.test(rel) || !/(?:^|[\s'"`:])bg-popover(?![\w-])/.test(src) || INLINE.has(rel)) continue;
    it(`${rel} gives its popover surface a border and a shadow`, () => {
      expect(/\bshadow-[a-z]/.test(src), `${rel}: bg-popover without a shadow-* class`).toBe(true);
      expect(/\bborder(?:-[a-z]+)?\b/.test(src), `${rel}: bg-popover without a border`).toBe(true);
    });
  }
});
