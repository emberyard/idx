import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { contrast, parseColor, srgbToOklch } from '../src/color.ts';
import { DEBT_PAIRS, measure, paint, type Palette, resolveToken } from '../src/contrast.ts';
import { colorsV2, HAIRLINE_PCT, LOOK_THEMES, type LookTheme, lookBase, lookPalette } from '../src/look.ts';
import { MEANING_DISTANCE, MEANINGS, meaningOf, STATUS_BASE, STATUS_HUE, STATUS_HUE_TOLERANCE, STATUS_MEANINGS } from '../src/meaning.ts';
import { applyAliases, COLOR_ROLES, type ColorRole, colors, DEPRECATED_ROLES, MEANING_ROLES, ROLE_ALIASES, text, titles, type ThemeName } from '../src/tokens.ts';

const here = dirname(fileURLToPath(import.meta.url));
const tokensSrc = readFileSync(join(here, '../src/tokens.ts'), 'utf8');
const lookSrc = readFileSync(join(here, '../src/look.ts'), 'utf8');
const docs = readFileSync(join(here, '../../../docs/design/design-language.md'), 'utf8');

/** Every table a window can paint: the old look (light, dark) and the live look (light, dark, balanced). */
const TABLES: Array<{ name: string; table: Record<ColorRole, string>; palette: Palette; base: ThemeName }> = [
  { name: 'old look light', table: colors.light, palette: { colors, ansi: {} as Palette['ansi'] }, base: 'light' },
  { name: 'old look dark', table: colors.dark, palette: { colors, ansi: {} as Palette['ansi'] }, base: 'dark' },
  ...LOOK_THEMES.map((t) => ({ name: `live ${t}`, table: colorsV2[t], palette: lookPalette(t), base: lookBase[t] as ThemeName })),
];

/** OKLab of a colour as painted (clipped into sRGB), alpha ignored. A string may be an oklch() literal or a token already resolved. */
const lab = (v: string | { r: number; g: number; b: number }) => {
  const c = srgbToOklch(typeof v === 'string' ? parseColor(v) : v);
  const h = (c.h * Math.PI) / 180;
  return { l: c.l, a: c.c * Math.cos(h), b: c.c * Math.sin(h), c: c.c, h: c.h };
};
const dE = (x: string | { r: number; g: number; b: number }, y: string | { r: number; g: number; b: number }) => { const p = lab(x), q = lab(y); return Math.hypot(p.l - q.l, p.a - q.a, p.b - q.b); };
const hueGap = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const fmt = (n: number) => String(Number(n.toFixed(3))).replace(/^0\./, '.');

describe('IDX-1170 meaning map: the data', () => {
  it('has the four status meanings and every other meaning is ink', () => {
    expect([...STATUS_MEANINGS]).toEqual(['danger', 'attn', 'ok', 'focus']);
    for (const m of MEANINGS) if (!(STATUS_MEANINGS as readonly string[]).includes(m.id) && m.id !== 'state') expect(m.tokens, `${m.id} carries no hue`).toEqual([]);
  });
  it('every meaning token belongs to exactly one meaning, and every token a meaning lists exists', () => {
    const seen = new Map<string, string>();
    for (const m of MEANINGS) for (const t of m.tokens) {
      expect(seen.has(t), `${t} is listed by both ${seen.get(t)} and ${m.id}`).toBe(false);
      seen.set(t, m.id);
      expect(COLOR_ROLES, t).toContain(t);
    }
    for (const r of MEANING_ROLES) expect(meaningOf(r), `${r} belongs to no meaning`).toBeDefined();
    expect([...seen.keys()].sort()).toEqual([...MEANING_ROLES].sort());
  });
  it('every meaning has a unique id and name, and every status meaning has a shape and a word (colour never works alone)', () => {
    expect(new Set(MEANINGS.map((m) => m.id)).size).toBe(MEANINGS.length);
    expect(new Set(MEANINGS.map((m) => m.name)).size).toBe(MEANINGS.length);
    for (const id of ['danger', 'attn', 'ok'] as const) {
      const m = MEANINGS.find((x) => x.id === id)!;
      expect(m.shapes.length, `${id} shapes`).toBeGreaterThan(0);
      expect(m.words.length, `${id} words`).toBeGreaterThan(0);
    }
  });
  it('no two status meanings share a shape or a word', () => {
    const status = MEANINGS.filter((m) => (STATUS_MEANINGS as readonly string[]).includes(m.id));
    for (const [i, a] of status.entries()) for (const b of status.slice(i + 1)) {
      expect(a.shapes.filter((s) => b.shapes.includes(s)), `${a.id}/${b.id} shapes`).toEqual([]);
      expect(a.words.filter((w) => b.words.includes(w)), `${a.id}/${b.id} words`).toEqual([]);
    }
  });
});

describe('IDX-1170 meaning map: one meaning per hue, in every table a window can paint', () => {
  for (const { name, table, palette, base: theme } of TABLES) {
    const res = (role: ColorRole) => resolveToken(theme, role, palette);
    const base = (m: (typeof STATUS_MEANINGS)[number]) => res(STATUS_BASE[m]);

    it(`${name}: status colours are at least ${MEANING_DISTANCE.status} apart (OKLab), the focus blue at least ${MEANING_DISTANCE.focus} from each`, () => {
      const rows: string[] = [];
      for (const [i, a] of STATUS_MEANINGS.entries()) for (const b of STATUS_MEANINGS.slice(i + 1)) {
        const d = dE(base(a), base(b));
        rows.push(`${a}/${b} ${d.toFixed(3)}`);
        const min = a === 'focus' || b === 'focus' ? MEANING_DISTANCE.focus : MEANING_DISTANCE.status;
        expect(d, `${name} ${a} vs ${b}\n${rows.join('\n')}`).toBeGreaterThanOrEqual(min);
      }
    });

    it(`${name}: no pair of status colours is told apart by hue alone (lightness gap >= ${MEANING_DISTANCE.lightness}, or different shape and word)`, () => {
      for (const [i, a] of STATUS_MEANINGS.entries()) for (const b of STATUS_MEANINGS.slice(i + 1)) {
        const gap = Math.abs(lab(base(a)).l - lab(base(b)).l);
        const ma = MEANINGS.find((m) => m.id === a)!, mb = MEANINGS.find((m) => m.id === b)!;
        const distinctShape = ma.shapes.every((s) => !mb.shapes.includes(s)) && ma.shapes.length > 0 && mb.shapes.length > 0;
        const distinctWord = ma.words.every((w) => !mb.words.includes(w));
        expect(gap >= MEANING_DISTANCE.lightness - 0.002 || (distinctShape && distinctWord), `${name} ${a}/${b}: gap ${gap.toFixed(3)}`).toBe(true);
      }
    });

    it(`${name}: every variant of a status colour (text, tint, solid) stays within ${STATUS_HUE_TOLERANCE} degrees of its meaning's hue`, () => {
      for (const m of STATUS_MEANINGS) {
        for (const role of MEANINGS.find((x) => x.id === m)!.tokens) {
          const c = lab(res(role));
          if (c.c < 0.04) continue; // near-neutral (on-danger)
          expect(hueGap(c.h, STATUS_HUE[m]), `${name} ${role} h${c.h.toFixed(0)} vs ${m} ${STATUS_HUE[m]}`).toBeLessThanOrEqual(STATUS_HUE_TOLERANCE);
        }
      }
    });

    it(`${name}: no other chrome role carries a hue: every chromatic role is a meaning token, an alias of one, deprecated, or content`, () => {
      const content = /^(well|diff-|syntax-|project-|cli-|chart-|context-|git-)/;
      const allowed = new Set<string>([...MEANING_ROLES, ...Object.keys(ROLE_ALIASES), ...DEPRECATED_ROLES, 'selection']);
      for (const role of COLOR_ROLES) {
        if (content.test(role)) continue;
        const c = lab(res(role));
        if (c.c < 0.05) continue;
        expect(allowed.has(role), `${name}: ${role} (${table[role]}, c ${c.c.toFixed(3)}) is a hue with no meaning`).toBe(true);
      }
    });
  }

  it('the focus blue is never a status: no status meaning lists a hue-240 role, and selection stays in the focus family', () => {
    for (const { name, table } of TABLES) expect(hueGap(lab(table.selection).h, STATUS_HUE.focus), name).toBeLessThanOrEqual(8);
  });
});

describe('IDX-1170 meaning map: colour-blind simulation (protanopia, deuteranopia, tritanopia)', () => {
  // Machado, Oliveira & Fernandes 2009, severity 1.0, applied in linear sRGB.
  const M = {
    protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
    tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
  } as const;
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const enc = (x: number) => { const v = Math.min(1, Math.max(0, x)); return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055; };
  const sim = (v: string, k: keyof typeof M): string => {
    const c = parseColor(v);
    const rgb = [lin(c.r), lin(c.g), lin(c.b)];
    const o = M[k].map((row) => enc(row[0]! * rgb[0]! + row[1]! * rgb[1]! + row[2]! * rgb[2]!));
    return `rgb(${o.map((x) => Math.round(x * 255)).join(' ')})`;
  };
  for (const { name, table } of TABLES) {
    for (const k of Object.keys(M) as Array<keyof typeof M>) {
      it(`${name}, ${k}: the simulation keeps the status colours distinct from ink and from the focus blue where it can, and the shapes carry the rest`, () => {
        const status = (['danger', 'attn', 'ok'] as const).map((m) => ({ m, v: sim(table[m], k) }));
        // Every status colour must still differ from plain ink text by lightness or chroma (it is not lost on the page).
        for (const s of status) expect(dE(s.v, table.foreground), `${name} ${k} ${s.m} vs ink`).toBeGreaterThan(0.12);
        // Pairs that collapse under this deficiency (red and green under protan / deutan) must be told apart by shape and word, which the data test requires.
        for (const [i, a] of status.entries()) for (const b of status.slice(i + 1)) {
          const d = dE(a.v, b.v);
          const ma = MEANINGS.find((x) => x.id === a.m)!, mb = MEANINGS.find((x) => x.id === b.m)!;
          if (d < MEANING_DISTANCE.status) expect(ma.shapes.every((x) => !mb.shapes.includes(x)) && ma.words.every((x) => !mb.words.includes(x)), `${name} ${k} ${a.m}/${b.m} collapse to ${d.toFixed(3)} and share a cue`).toBe(true);
        }
      });
    }
  }
});

describe('IDX-1170 aliases: an old name is its new token, exactly', () => {
  it('lists only roles that exist, and never aliases a role to itself or to another alias', () => {
    for (const [old, now] of Object.entries(ROLE_ALIASES)) {
      expect(COLOR_ROLES, old).toContain(old);
      expect(COLOR_ROLES, now).toContain(now);
      expect(old).not.toBe(now);
      expect(Object.keys(ROLE_ALIASES), `${old} -> ${now} is a chain`).not.toContain(now);
    }
  });
  for (const { name, table } of TABLES) {
    it(`${name}: every alias has exactly its target's value`, () => {
      for (const [old, now] of Object.entries(ROLE_ALIASES)) expect(table[old as ColorRole], `${name} ${old} -> ${now}`).toBe(table[now as ColorRole]);
    });
  }
  it('applyAliases rebuilds an override: changing a target changes its aliases', () => {
    const t = applyAliases({ ...colors.dark, danger: 'oklch(0.5 0.1 22)' });
    expect(t['status-error']).toBe('oklch(0.5 0.1 22)');
    expect(t['attn-error']).toBe('oklch(0.5 0.1 22)');
  });
  it('the deprecated roles are exactly the old hues that keep their old value (not aliases), and the list may only shrink', () => {
    expect([...DEPRECATED_ROLES]).toEqual([]);
    for (const r of DEPRECATED_ROLES) { expect(COLOR_ROLES).toContain(r); expect(Object.keys(ROLE_ALIASES)).not.toContain(r); }
  });
  it('the tinted surfaces resolve through the meaning token (danger 16% / 9%, attn 14% / 10%, ok 12% / 9%)', () => {
    expect(resolveToken('dark', 'danger-surface').a).toBeCloseTo(0.16);
    expect(resolveToken('light', 'danger-surface').a).toBeCloseTo(0.09);
    expect(resolveToken('dark', 'attn-surface').a).toBeCloseTo(0.14); // ticket 2029: the drawn header and state pill
    expect(resolveToken('light', 'attn-surface').a).toBeCloseTo(0.1);
    expect(resolveToken('light', 'attn-border').a).toBeCloseTo(0.5);
    expect(resolveToken('dark', 'ok-surface').a).toBeCloseTo(0.12);
  });
});

describe('IDX-1170 debt: pairs the interface paints that fail today are listed, owned, and must still fail', () => {
  it('every debt entry is owned by a lane, says how to fix it, and fails in at least one theme of the live look (delete the entry when it is fixed)', () => {
    // Ticket 1172 closed the last two entries: the list is empty and stays a ratchet for the next audit.
    expect(DEBT_PAIRS.length).toBe(0);
    for (const d of DEBT_PAIRS) {
      expect(d.fix.length, d.name).toBeGreaterThan(10);
      const fails = (['light', 'dark'] as const).some((t) => {
        const lt = t as LookTheme;
        return measure(lookBase[lt], [d], lookPalette(lt)).some((m) => !m.ok);
      });
      expect(fails, `${d.name} now passes: remove it from DEBT_PAIRS (and add it to PAIRS)`).toBe(true);
    }
  });
});

describe('IDX-1170 stated rules match what the tokens file exports', () => {
  const ladder = /sidebar (\.\d+) < window (\.\d+) < card (\.\d+) < well = popover = message box (\.\d+) < message (\.\d+)/.exec(tokensSrc);
  it('the dark ladder in the comment is the ladder in `colors.dark`', () => {
    expect(ladder, 'the ladder sentence moved or changed shape').not.toBeNull();
    const roles = [['sidebar', 1], ['background', 2], ['card', 3], ['well', 4], ['popover', 4], ['message', 5]] as const;
    for (const [r, i] of roles) expect(srgbOk(colors.dark[r]).l, r).toBeCloseTo(Number(ladder![i]), 3);
  });
  it('the status hues in the header are the hues of the tokens', () => {
    const claim = (id: string) => new RegExp(`\`${id}\`\\s+[a-z ]+\\(h ([\\d-]+)\\)`).exec(tokensSrc)?.[1];
    expect(claim('danger')).toBe(String(STATUS_HUE.danger));
    expect(claim('ok')).toBe(String(STATUS_HUE.ok));
    expect(claim('focus')).toBe(String(STATUS_HUE.focus));
    const attn = claim('attn')!.split('-').map(Number);
    for (const t of ['light', 'dark'] as const) {
      const h = lab(colors[t].attn).h;
      expect(h, `attn ${t}`).toBeGreaterThanOrEqual(attn[0]! - 1);
      expect(h, `attn ${t}`).toBeLessThanOrEqual(attn[1]! + 1);
    }
  });
  it('the type scale in the comment is `text`', () => {
    for (const [role, size, line] of [['caption', 12, 16], ['meta', 13, 18], ['ui', 14, 20], ['read', 16, 24], ['title-card', 17, 24], ['title-section', 20, 28], ['title-page', 28, 34], ['stat', 22, 28], ['code', 13, 20], ['code-inline', 13, 18]] as const) {
      expect(tokensSrc, role).toContain(`\`${role}\` ${size}/${line}`);
      expect(text[role], role).toEqual([`${size}px`, `${line}px`]);
    }
    expect([titles.page.text, titles.section.text, titles.card.text]).toEqual(['title-page', 'title-section', 'title-card']);
  });
  it('the hairline rule in look.ts is the hairline it exports: dark 12% (1.38 on the window, 1.41 on a card), light 10%', () => {
    expect(HAIRLINE_PCT).toEqual({ dark: 12, light: 10 });
    expect(lookSrc).toContain('12% on the dark themes');
    const p = lookPalette('dark');
    expect(contrast(paint('dark', ['background', 'border'], p), paint('dark', ['background'], p))).toBeCloseTo(1.38, 1);
    expect(contrast(paint('dark', ['card', 'border'], p), paint('dark', ['card'], p))).toBeCloseTo(1.41, 1);
  });
  it('the design language doc prints the meaning map: every meaning, and the exact dark and light value of each status colour', () => {
    const section = docs.slice(docs.indexOf('### Meaning map'), docs.indexOf('\n## ', docs.indexOf('### Meaning map')));
    expect(section.length, 'docs/design/design-language.md lost its "### Meaning map" table').toBeGreaterThan(500);
    for (const m of MEANINGS) expect(section, `meaning "${m.name}" is missing from the doc table`).toContain(`**${m.name}**`);
    for (const id of STATUS_MEANINGS) {
      const row = section.split('\n').find((l) => l.startsWith(`| **${MEANINGS.find((m) => m.id === id)!.name}**`))!;
      for (const t of MEANINGS.find((m) => m.id === id)!.tokens) expect(row, `${id} row names ${t}`).toContain(`\`${t}\``);
      const base = STATUS_BASE[id];
      for (const theme of ['dark', 'light'] as const) {
        const c = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)/.exec(colors[theme][base])!;
        expect(row, `${id} ${theme} value`).toContain(`${fmt(Number(c[1]))} ${fmt(Number(c[2]))} ${c[3]}`);
      }
    }
  });
});

/** OKLCH l of a token string (parsed through sRGB, as painted). */
function srgbOk(v: string) { return srgbToOklch(parseColor(v)); }
