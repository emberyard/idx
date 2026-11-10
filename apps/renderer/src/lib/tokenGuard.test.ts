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
    const src = files['../chat/FilesChangedCard.tsx'] ?? '';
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
  'accounts/AccountFolder.tsx': 'warning-foreground',
  'accounts/AddAccountWizard.tsx': 'warning-foreground',
  'accounts/ExistingFolder.tsx': 'warning-foreground',
  'accounts/LimitReached.tsx': 'warning-border warning-foreground warning-surface',
  'accounts/SpendBanner.tsx': 'warning-foreground',
  'accounts/UsageWarning.tsx': 'warning-foreground',
  'accounts/parts.tsx': 'warning-foreground',
  'antigravity/AntigravityChat.tsx': 'warning-foreground',
  'app/App.tsx': 'warning-foreground warning-surface',
  'app/ApprovalsRail.tsx': 'warning-border warning-foreground warning-surface',
  'browse/Browser.tsx': 'tab-active warning-foreground',
  'chat/AgentActivity.tsx': 'warning-foreground',
  'chat/BackgroundWork.tsx': 'status-working warning-foreground',
  'chat/ChatStatus.tsx': 'status-working',
  'chat/ChatStatusPill.tsx': 'attn-needs-foreground status-working warning-surface',
  'chat/CommandSteps.tsx': 'attn-needs attn-needs-foreground',
  'chat/ContextMapView.tsx': 'status-working warning-foreground',
  'chat/ElicitationCard.tsx': 'warning-foreground',
  'chat/PermissionCard.tsx': 'attn-needs attn-needs-foreground',
  'chat/SessionHeader.tsx': 'warning-foreground',
  'chat/TranscriptRow.tsx': 'warning-foreground',
  'chat/TurnTag.tsx': 'warning-foreground',
  'chat/WorkRow.tsx': 'warning-foreground',
  'chat/risk.ts': 'warning-foreground',
  'claude/ClaudeSetupNotice.tsx': 'warning-border warning-foreground warning-surface',
  'cockpit/CockpitPage.tsx': 'attn-needs status-working',
  'composer/ChatSettings.tsx': 'status-working warning-foreground warning-surface',
  'composer/ContextRing.tsx': 'warning-foreground',
  'composer/Pickers.tsx': 'warning-foreground',
  'cursor/CursorSetupNotice.tsx': 'warning-foreground',
  'details/CliLoadedView.tsx': 'warning-foreground',
  'details/DetailsView.tsx': 'status-working',
  'details/FilePreviews.tsx': 'warning-foreground',
  'details/ItemViews.tsx': 'status-working',
  'details/LayersView.tsx': 'warning-foreground',
  'details/MemoryView.tsx': 'warning-foreground',
  'gemini/GeminiPreflight.tsx': 'warning-foreground',
  'gemini/GeminiSetupNotice.tsx': 'warning-foreground',
  'grok/GrokSetupNotice.tsx': 'warning-foreground',
  'orchestration/ChildrenBoard.tsx': 'warning-foreground',
  'panel/BrowserReports.tsx': 'info',
  'panel/BrowserSideTabs.tsx': 'tab-active',
  'panel/BrowserTabPicker.tsx': 'tab-active',
  'panel/BrowserView.tsx': 'warning-foreground warning-surface',
  'panel/BrowserViewConsole.tsx': 'warning-foreground warning-surface',
  'panel/BrowserViewStart.tsx': 'warning-foreground',
  'panel/FileTree.tsx': 'tab-active',
  'panel/FilesView.tsx': 'tab-active warning-foreground',
  'projects/FoundFolders.tsx': 'warning-foreground',
  'projects/ProjectsPage.tsx': 'tab-active',
  'settings/Accounts.tsx': 'warning-foreground',
  'settings/ClaudeCodePath.tsx': 'warning-foreground',
  'settings/CliBridge.tsx': 'warning-foreground',
  'settings/CliPathField.tsx': 'warning-foreground',
  'settings/GeminiSignIn.tsx': 'warning-foreground',
  'settings/LabsSettings.tsx': 'warning-foreground',
  'settings/Permissions.tsx': 'warning-foreground warning-surface',
  'settings/PhoneSettings.tsx': 'warning-foreground',
  'settings/SharedInstructions.tsx': 'warning-foreground',
  'settings/SupervisorCard.tsx': 'warning-foreground',
  'settings/TimeView.tsx': 'attn-needs status-working',
  'shell/ProjectStrip.tsx': 'attn-needs-foreground tab-active',
  'shell/TilesView.tsx': 'warning-foreground',
  'sidebar/NeedsYouRail.tsx': 'warning-foreground',
  'sidebar/ObserverMark.tsx': 'warning-foreground',
  'sidebar/WatchList.tsx': 'warning-foreground',
  'sidebar/marks.tsx': 'attn-needs-foreground',
  'startfailure/StartFailureView.tsx': 'warning-foreground',
  'styles.css': 'attn-needs warning',
  'ui/Badge.tsx': 'info-foreground info-surface warning-foreground warning-surface',
  'ui/CliMark.tsx': 'warning-border warning-foreground',
  'ui/DropdownMenu.tsx': 'tab-active warning-foreground',
  'ui/StatusGlyph.tsx': 'status-input status-plan status-working',
  'ui/Tabs.tsx': 'warning-foreground warning-surface',
  'ui/Toast.tsx': 'warning-foreground',
  'ui/attentionVisual.ts': 'attn-needs attn-needs-foreground',
};
/** Phone web (apps/phone/src, CSS var names). */
const PHONE_BASELINE: Record<string, string> = { 'styles.css': 'attn-needs attn-needs-foreground warning-surface' };
/** Native (apps/mobile/src, role names `c['…']`, plus the ROLES list in theme.ts). */
const NATIVE_BASELINE: Record<string, string> = {
  'chat/Approval.tsx': 'attn-needs attn-needs-foreground',
  'chat/NextWaiting.tsx': 'attn-needs-foreground warning-border',
  'safeAllow.tsx': 'warning-border',
  'screens/InboxV2.tsx': 'attn-needs warning-foreground warning-surface',
  'screens/Pair.tsx': 'warning-surface',
  'screens/Settings.tsx': 'attn-needs',
  'screens/Usage.tsx': 'attn-needs attn-needs-foreground',
  'theme.ts': 'attn-needs attn-needs-foreground info info-foreground info-surface warning-border warning-foreground warning-surface',
  'ui.tsx': 'attn-needs attn-needs-foreground warning-foreground warning-surface',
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
    /^ui\/(StatusGlyph|attentionVisual|Badge|Toast|Tabs)\.tsx?$/, /^chat\/(ChatStatusPill|PermissionCard|risk|SessionHeader|ChatStatus|BackgroundWork|ContextMapView|TerminalAttention|QuestionCard|PlanCard)\.tsx?$/,
    /^approval\//, /^inbox\//, /^home\//, /^cockpit\//, /^accounts\//, /^sidebar\/(Sidebar|NeedsYouRail|WatchList|marks|rowDetail)\.tsx?$/, /^app\/ApprovalsRail\.tsx$/,
    /^shell\/(TopBar|TilesView)\.tsx$/, /^composer\/(ContextRing|ChatSettings)\.tsx$/, /^details\/ItemViews\.tsx$/, /^settings\/TimeView\.tsx$/,
  ];
  const ATTN = new RegExp(`(?:^|[\\s'"\`:!\\[])(?:${COLOUR_PREFIX})-attn(?:-text|-surface|-border)?(?![\\w-])|var\\(--(?:idx|color)-attn(?:-text|-surface|-border)?\\)`);
  const DANGER = new RegExp(`(?:^|[\\s'"\`:!\\[])(?:${COLOUR_PREFIX})-danger(?:-text|-surface|-solid)?(?![\\w-])|var\\(--(?:idx|color)-danger(?:-text|-surface|-solid)?\\)`);
  /** A file that paints red must say why: a stop or failure glyph, or a word of the danger meaning. */
  const DANGER_CUE = /\b(?:ShieldAlert|OctagonAlert|CircleAlert|XCircle|TriangleAlert|Trash2?|X)\b|\b(?:Bypass|High risk|Failed|Error|Delete|Remove|Discard|Stop|Archive|Destructive|Limit reached)\b/;
  /** Exceptions (path -> reason). Empty on purpose; a file added here needs a one-line reason. */
  const DANGER_EXCEPTIONS: Record<string, string> = {};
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
  const INLINE = new Set(['panel/LineWhy.tsx', 'newchat/ChatSuggestions.tsx', 'shell/UpdatePill.tsx']);
  for (const [path, src] of Object.entries(files)) {
    const rel = path.replace(/^\.\.\//, '');
    if (!/\.tsx$/.test(rel) || !/(?:^|[\s'"`:])bg-popover(?![\w-])/.test(src) || INLINE.has(rel)) continue;
    it(`${rel} gives its popover surface a border and a shadow`, () => {
      expect(/\bshadow-[a-z]/.test(src), `${rel}: bg-popover without a shadow-* class`).toBe(true);
      expect(/\bborder(?:-[a-z]+)?\b/.test(src), `${rel}: bg-popover without a border`).toBe(true);
    });
  }
});
