import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { LABS } from '../src/config.js';
import { SETTINGS_LOOK, SETTINGS_PAGES, TRUST_LABEL, lookLabelOf, settingsPageLabel, settingsPath } from '../src/config-settings-look.js';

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
    expect(lookLabelOf('diagnostics')).toBe('About and updates');
    expect(settingsPath('diagnostics')).toBe('Settings > About and updates > Diagnostics');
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

describe('Trust and permissions has its own row (IDX-1439)', () => {
  it('sits near the top, and Data and privacy no longer draws it', () => {
    const order = SETTINGS_LOOK.items.map((item) => item.id);
    expect(order.indexOf('trust')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('trust')).toBeLessThanOrEqual(2);
    const privacy = SETTINGS_LOOK.items.find((item) => item.id === 'privacy')!;
    expect('also' in privacy ? privacy.also : []).not.toContain('permissions');
    expect(SETTINGS_PAGES.permissions.look).toBe('trust');
  });
});
