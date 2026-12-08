import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LABS } from '../src/config.js';
import { SETTINGS_LOOK, SETTINGS_PAGES, TRUST_LABEL, lookLabelOf, settingsPageLabel, settingsPath } from '../src/config-settings-look.js';
import { SETTING_HOMES } from '../src/config-settings-homes.js';
import { SIMPLER } from '../src/config.js';

/**
 * IDX-1441: one Settings list. Every stored page belongs to a row of `SETTINGS_LOOK`, and every "Settings > X" a person reads names a row that
 * is on screen. IDX-1439: Trust and permissions is its own row, near the top, and Data and privacy no longer holds it.
 */
const LABELS = SETTINGS_LOOK.items.map((item) => item.label);
/** Other apps' Settings that copy names on purpose (the iPhone's Privacy & Security, the phone app's own Settings tabs). */
const NOT_OURS = ['Privacy & Security'] as const;

function strings(value: unknown, out: string[], seen = new Set<unknown>()): string[] {
  if (typeof value === 'string') out.push(value);
  else if (value && typeof value === 'object' && !seen.has(value)) {
    seen.add(value);
    for (const v of Object.values(value)) strings(v, out, seen);
  }
  return out;
}

/** Each place a string says "Settings > …", and the words after it. */
function settingsPhrases(text: string): string[] {
  const out: string[] = [];
  const re = /\bSettings ?(?:>|▸|›) ?/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (/(System|iPhone|Phone's|phone's)\s$/.test(text.slice(Math.max(0, m.index - 8), m.index))) continue;
    out.push(text.slice(m.index + m[0].length));
  }
  return out;
}

describe('one Settings list (IDX-1441)', () => {
  it('every stored page opens a row of the list, and every row opens a stored page', () => {
    const ids = new Set(SETTINGS_LOOK.items.map((item) => item.id));
    for (const [page, spec] of Object.entries(SETTINGS_PAGES)) {
      expect(ids.has(spec.look), page).toBe(true);
      const row = SETTINGS_LOOK.items.find((item) => item.id === spec.look)!;
      const also: readonly string[] = 'also' in row ? row.also : [];
      expect(row.section === page || also.includes(page), `${page} is drawn by ${row.id}`).toBe(true);
    }
    for (const item of SETTINGS_LOOK.items) expect(Object.keys(SETTINGS_PAGES)).toContain(item.section);
  });

  it('a stored page is named by its row, or by its own name inside that row', () => {
    expect(settingsPageLabel('permissions')).toBe(TRUST_LABEL);
    expect(settingsPageLabel('general')).toBe('Chats');
    expect(settingsPageLabel('diagnostics')).toBe('Diagnostics');
    expect(lookLabelOf('about')).toBe('Data and about');
    expect(settingsPath('about')).toBe('Settings > Data and about > About and updates');
    expect(settingsPath('labs')).toBe('Settings > Chats > Beta features');
  });

  it('Labs links name pages that are on screen, spelled as the list spells them', () => {
    for (const link of LABS.links) expect(link.phrase).toBe(settingsPath(link.section));
  });

  it('every "Settings > X" in the app\'s words names a row that is on screen', async () => {
    const dir = fileURLToPath(new URL('../src/', import.meta.url));
    const files = readdirSync(dir).filter((f) => /^config.*\.ts$/.test(f) && !f.endsWith(".test.ts"));
    const bad: string[] = [];
    for (const f of files) {
      const mod = (await import(`../src/${f.replace(/\.ts$/, '.js')}`)) as Record<string, unknown>;
      for (const text of strings(mod, [])) {
        for (const after of settingsPhrases(text)) {
          if (LABELS.some((label) => after.startsWith(label)) || NOT_OURS.some((w) => after.startsWith(w))) continue;
          bad.push(`${f}: …Settings > ${after.slice(0, 50)}`);
        }
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  });
});

/** Source files of the apps and agent packages, tests, stories and build output left out. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === 'out' || name === 'test' || name === 'lab') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sourceFiles(p, out);
    else if (/\.(ts|tsx|mjs)$/.test(name) && !/\.(test|stories)\./.test(name) && name !== 'changelog.ts') out.push(p); // shipped release notes are history
  }
  return out;
}

describe('one Settings list in the apps (IDX-1441)', () => {
  it('every "Settings > X" in a string the apps show names a row that is on screen', () => {
    const root = fileURLToPath(new URL('../../../', import.meta.url));
    const dirs = ['apps/renderer/src', 'apps/host/src', 'apps/desktop/src', 'apps/phone/src', 'packages/phone-core/src', 'packages/protocol/src',
      ...readdirSync(join(root, 'packages')).filter((d) => d.startsWith('adapter-')).map((d) => `packages/${d}/src`)];
    const bad: string[] = [];
    for (const dir of dirs) {
      let files: string[] = [];
      try { files = sourceFiles(join(root, dir)); } catch { continue; }
      for (const file of files) {
        readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
          if (/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(line)) return; // a comment
          const at = line.search(/['"`][^'"`]*\bSettings ?(?:>|\u25B8|\u203A)/);
          if (at < 0) return;
          for (const after of settingsPhrases(line.slice(at))) {
            if (after.startsWith('${') || LABELS.some((label) => after.startsWith(label)) || NOT_OURS.some((w) => after.startsWith(w))) continue;
            bad.push(`${file.slice(root.length)}:${i + 1}: Settings > ${after.slice(0, 40)}`);
          }
        });
      }
    }
    expect(bad).toEqual([]);
  });
});

describe('Settings in 8 sections (IDX-1680)', () => {
  const listed = SETTINGS_LOOK.items.filter((item) => !('listed' in item && item.listed === false));
  it('the list has exactly 8 sections, named as the audit named them, and says so in its copy', () => {
    expect(listed.map((item) => item.label)).toEqual(['Agents', 'Safety', 'Chats', 'Notifications', 'Appearance', 'Tools and memory', 'Phone', 'Data and about']);
    expect(SIMPLER.copy.wayBackBody).toContain('Settings in 8 sections');
  });
  it('Safety sits near the top; Diagnostics, Labs and What it can do are not sections of the list', () => {
    const order = listed.map((item) => item.id);
    expect(order.indexOf('safety')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('safety')).toBeLessThanOrEqual(2);
    expect(SETTING_HOMES).toBeDefined();
    expect(listed.map((item) => item.id)).not.toContain('diagnostics');
    expect(SETTINGS_PAGES.diagnostics.look).toBe('diagnostics');
    expect(SETTINGS_PAGES.labs.look).toBe('chats');
    expect(Object.keys(SETTINGS_PAGES)).not.toContain('capabilities');
  });
  it('every stored setting home lands on a stored page that a listed section (or Diagnostics) draws', () => {
    const drawn = new Set<string>();
    for (const item of SETTINGS_LOOK.items) { drawn.add(item.section); for (const p of 'also' in item ? item.also : []) drawn.add(p); }
    const lost: string[] = [];
    for (const [key, home] of Object.entries(SETTING_HOMES)) {
      if (home.kind !== 'setting') continue;
      if (!Object.hasOwn(SETTINGS_PAGES, home.entry) || !drawn.has(home.entry)) lost.push(`${key} -> ${home.entry}`);
    }
    expect(lost).toEqual([]);
  });
});
