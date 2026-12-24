import { describe, expect, it } from 'vitest';
import { contrast, oklchToSrgb, parseColor, srgbToOklch, toHex } from '../src/color.ts';
import { paint, resolveToken } from '../src/contrast.ts';
import { cie76 } from './cie76.ts';
import { ansi, ANSI_NAMES, CLI_MARK_HUES, COLOR_ROLES, CONTEXT_HUES, colors, ease, FOCUS_HUE, motion, NO_PURPLE, PROJECT_ACCENT_HUES, radius, size, text, titles, TYPE_ALIASES, typeRoles, windowBackground } from '../src/tokens.ts';

describe('colour conversion', () => {
  it('reproduces the reference primary hex (validates the math)', () => {
    expect(toHex(oklchToSrgb(0.488, 0.217, 264))).toBe('#1b4ed8');
    expect(toHex(oklchToSrgb(0.571, 0.21, 264))).toBe('#346bf1');
  });
});

describe('context bar colours (IDX-1541): a kind of content never looks like a warning', () => {
  const roles = ['context-messages', 'context-memory', 'context-servers', 'context-tools'] as const;
  const hueOf = (v: string) => srgbToOklch(parseColor(v)).h;
  it('no kind sits in the red or amber band, in either theme, and the kinds stay apart', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const r of roles) {
        const h = hueOf(colors[theme][r]);
        expect(h < 8 || h > 100, `${theme} ${r} hue ${h.toFixed(0)}`).toBe(true);
      }
    }
    const hues = Object.values(CONTEXT_HUES).sort((a, b) => a - b);
    for (let i = 1; i < hues.length; i++) expect(hues[i]! - hues[i - 1]!).toBeGreaterThanOrEqual(30);
  });
});

describe('accent (IDX-54: calm, ink-on-paper, no purple)', () => {
  const lch = (v: string) => srgbToOklch(parseColor(v));
  it('primary is neutral ink: warm off-white in dark, graphite in light (no chromatic accent)', () => {
    expect(lch(colors.dark.primary).c).toBeLessThan(0.02);
    expect(lch(colors.light.primary).c).toBeLessThan(0.02);
    expect(lch(colors.dark.primary).l).toBeGreaterThan(0.85);
    expect(lch(colors.light.primary).l).toBeLessThan(0.35);
    expect(colors.dark.primary).toMatch(/ 85\)$/);
  });
  it('focus (ring, selection) is a muted steel blue, never louder than chroma .08', () => {
    for (const t of ['light', 'dark'] as const) {
      for (const role of ['ring', 'selection'] as const) {
        const c = lch(colors[t][role]);
        expect(Math.abs(c.h - FOCUS_HUE), `${t}.${role}`).toBeLessThan(8);
        expect(c.c, `${t}.${role}`).toBeLessThanOrEqual(0.08);
      }
    }
  });
  it('never uses the reference brand hue', () => {
    expect(JSON.stringify(colors)).not.toMatch(/ 264\)/);
  });
});

describe('no purple (IDX-54)', () => {
  const purple = (v: string) => {
    const c = srgbToOklch(parseColor(v));
    return c.c > NO_PURPLE.maxChroma && c.h >= NO_PURPLE.from && c.h <= NO_PURPLE.to;
  };
  it('the checker itself catches the old indigo accent and violet, and passes neutrals', () => {
    expect(purple('oklch(0.57 0.16 277)')).toBe(true);
    expect(purple('#7f22fe')).toBe(true);
    expect(purple('oklch(0.76 0.1 305)')).toBe(true);
    expect(purple('oklch(0.92 0.01 85)')).toBe(false);
    expect(purple('oklch(0.72 0.07 240)')).toBe(false);
  });
  for (const t of ['light', 'dark'] as const) {
    it(`no ${t} colour role sits at hue 270–320 with chroma > 0.05`, () => {
      for (const role of COLOR_ROLES) {
        const v = resolveToken(t, role);
        const c = srgbToOklch(v);
        expect(c.c > NO_PURPLE.maxChroma && c.h >= NO_PURPLE.from && c.h <= NO_PURPLE.to, `${t}.${role} = ${colors[t][role]} (h ${c.h.toFixed(0)}, c ${c.c.toFixed(3)})`).toBe(false);
      }
    });
  }
  it('no ANSI entry is purple except magenta / brightMagenta (the terminal standard, exempt by name)', () => {
    const exempt = new Set<string>(['magenta', 'brightMagenta']);
    for (const t of ['light', 'dark'] as const) {
      for (const name of ANSI_NAMES) {
        if (exempt.has(name)) continue;
        expect(purple(ansi[t][name]), `ansi.${t}.${name} = ${ansi[t][name]}`).toBe(false);
      }
    }
  });
  it('the terminal theme is the only place magenta is painted (not a UI role)', () => {
    for (const t of ['light', 'dark'] as const) {
      for (const role of COLOR_ROLES) expect(colors[t][role], `${t}.${role}`).not.toBe(ansi[t].magenta);
    }
  });
});

describe('themes', () => {
  it('defines every role in both themes, and nothing else', () => {
    for (const t of ['light', 'dark'] as const) {
      expect(Object.keys(colors[t]).sort(), t).toEqual([...COLOR_ROLES].sort());
      for (const role of COLOR_ROLES) expect(colors[t][role], `${t}.${role}`).toBeTruthy();
    }
  });
  it('dark is near-neutral charcoal, stepped (design v5, ticket 1899): sidebar (desk) < background (sheet) < card < well = popover < message', () => {
    const L = (role: keyof typeof colors.dark) => Number(/^oklch\(([\d.]+)/.exec(colors.dark[role])![1]);
    const ladder = (['sidebar', 'background', 'card', 'well', 'popover', 'message'] as const).map(L);
    expect(ladder).toEqual([...ladder].sort((a, b) => a - b));
    // Ticket 1899: the code well is a raised surface above the sheet, never a black hole.
    expect(L('well')).toBeGreaterThan(L('background'));
    // Design v5: the mock's greys carry a hair of cool chroma (under .006), so the family is neutral charcoal, no longer hue 85.
    expect(colors.dark.background).toMatch(/^oklch\(0\.\d+ 0\.00[0-5]\d* \d+\)$/);
  });
  it('IDX-1191 gap B: the composer placeholder is the faintest ink that still clears 4.5 on the message slab', () => {
    expect(colors.dark['composer-placeholder']).toBe('oklch(0.69 0.0015 85)');
    expect(colors.light['composer-placeholder']).toBe('oklch(0.49 0.012 85)');
  });
  it('light is ivory (warm hue 85), not neutral zinc', () => {
    expect(colors.light.background).toMatch(/^oklch\(0\.9\d+ 0\.00\d+ 85\)$/);
  });
  it('code wells follow the theme: a raised light surface on the page, charcoal in dark (IDX-58, ticket 1899)', () => {
    expect(contrast(parseColor(colors.dark.well), parseColor('#000000'))).toBeLessThan(1.6);
    // Light well is a step above the ivory page (white, like the message box), still a light surface (not a grey or dark slab).
    const wellOnBlack = contrast(parseColor(colors.light.well), parseColor('#000000'));
    const pageOnBlack = contrast(parseColor(colors.light.background), parseColor('#000000'));
    expect(wellOnBlack).toBeGreaterThan(pageOnBlack);
    expect(contrast(parseColor(colors.light.well), parseColor('#ffffff'))).toBeLessThan(1.2);
    expect(wellOnBlack).toBeGreaterThan(15);
  });
  it('has no gold anywhere (hues 80–100 only for near-neutrals)', () => {
    for (const t of ['light', 'dark'] as const) {
      for (const [role, v] of Object.entries(colors[t])) {
        const m = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)/.exec(v);
        if (m && Number(m[3]) >= 80 && Number(m[3]) <= 100) expect(Number(m[2]), `${t}.${role} ${v}`).toBeLessThan(0.03);
      }
    }
  });
});

describe('scales', () => {
  it('IDX-1259: the title ladder is page 28/600, section 20/600, card 17/600, all from the type roles', () => {
    expect(titles.page).toEqual({ text: 'title-page', weight: '600' });
    expect(titles.section).toEqual({ text: 'title-section', weight: '600' });
    expect(titles.card).toEqual({ text: 'title-card', weight: '600' }); // IDX-1259 (DESIGN-V3): card titles 17/600
    expect(text[titles.page.text]).toEqual(['28px', '34px']);
    expect(text[titles.section.text]).toEqual(['20px', '28px']);
    expect(text[titles.card.text]).toEqual(['17px', '24px']); // IDX-1259: card titles lead at 17/600
    expect(text[titles.page.text][0]).not.toBe(text.sm[0]);
  });
  it('IDX-1170: the old text keys are aliases of the roles that replace them (same size and line where the role did not move)', () => {
    for (const [old, now] of Object.entries(TYPE_ALIASES)) {
      expect(Object.keys(text), old).toContain(old);
      expect(Object.keys(text), now).toContain(now);
    }
    expect(text['3xs']).toEqual(text.caption);
    expect(text['2xs']).toEqual(text.caption);
    expect(text.xs).toEqual(text.meta);
    expect(text.sm).toEqual(text.ui);
    expect(text.prose).toEqual(text.read);
    expect(text.prompt).toEqual(text.read);
  });
  it('IDX-1170: every type role is built from a text step, with a weight from {400, 500, 600} and tabular numerals on captions, metas, code and the big number', () => {
    for (const [name, r] of Object.entries(typeRoles)) {
      expect(Object.keys(text), name).toContain(r.text);
      expect(['400', '500', '600'], name).toContain(r.weight);
    }
    for (const k of ['caption', 'meta', 'ui', 'code', 'stat'] as const) expect(typeRoles[k].numerals, k).toBe('tabular');
    for (const k of ['read', 'title-page', 'title-section', 'title-card'] as const) expect(typeRoles[k].numerals, k).toBe('proportional');
  });
  it('IDX-1173 / IDX-1259: answer headings step down 22 > 19 > 17 > 16 under a 28 page title (ticket 1899), h1 to h4 share one weight, and the phone roles name real iOS steps', () => {
    const px = (k: keyof typeof text) => Number.parseFloat(text[k][0]);
    expect([px('title-page'), px('md-h1'), px('md-h2'), px('md-h3'), px('read')]).toEqual([28, 22, 19, 17, 16]);
    expect([typeRoles['md-h1'].weight, typeRoles['md-h2'].weight, typeRoles['md-h3'].weight, typeRoles['md-h4'].weight]).toEqual(['600', '600', '600', '600']);
    expect([typeRoles['md-h2'].text, typeRoles['md-h3'].text, typeRoles['md-h4'].text]).toEqual(['md-h2', 'md-h3', 'read']);
    expect(typeRoles.button).toMatchObject({ text: 'ui', weight: '500' });
    expect(typeRoles.header).toMatchObject({ text: 'meta', weight: '500' });
  });
  it('IDX-926: no text step under 12 px, and only captions at 12', () => {
    for (const [k, [fs]] of Object.entries(text)) expect(Number.parseFloat(fs), k).toBeGreaterThanOrEqual(12);
    expect(Object.entries(text).filter(([, [fs]]) => fs === '12px').map(([k]) => k).sort()).toEqual(['2xs', '3xs', 'caption']);
  });
  it('has the chrome type, control height and radius from spec §10', () => {
    expect(text.sm).toEqual(['14px', '20px']);
    // IDX-926: meta text (the most used size) is 13 px, the macOS body size; it was 12 (desktop critique: 57-76% of chrome text at 12).
    expect(text.xs).toEqual(['13px', '18px']);
    expect(size.control).toBe('32px');
    expect(radius.md).toBe('8px');
    expect(size.topbar).toBe('44px');
    expect(size.sidebar).toBe('268px');
    expect(size.toast).toBe('320px');
    expect(size['model-menu']).toBe('200px');
    expect(size['model-menu-max']).toBe('720px');
    expect(size['page-gutter']).toBe('clamp(20px, 2.2cqw, 48px)');
    expect(size['page-wide']).toBe('100%');
    expect(size['page-side']).toBe('480px');
  });
});

describe('desktop contract', () => {
  it('exports windowBackground matching the page background (no flash on window open)', () => {
    for (const t of ['light', 'dark'] as const) {
      expect(windowBackground[t], t).toMatch(/^#[0-9a-f]{6}$/);
      expect(windowBackground[t]).toBe(toHex(Object.values(parseColor(colors[t].background)).slice(0, 3)));
    }
  });
});

describe('motion (IDX-61: calm and quick, never bouncy)', () => {
  const ms = (v: string) => Number.parseFloat(v);
  it('durations step fast < base < slow, exits are no slower than fast, nothing is long', () => {
    expect(ms(motion.fast)).toBeLessThan(ms(motion.base));
    expect(ms(motion.base)).toBeLessThan(ms(motion.slow));
    expect(ms(motion.exit)).toBeLessThanOrEqual(ms(motion.fast));
    for (const k of ['fast', 'base', 'slow', 'exit', 'panel', 'stream-fade'] as const) expect(ms(motion[k]), k).toBeLessThanOrEqual(300);
  });
  it('instant is a cut, quick sits in 100–150 and matches fast, base stays 180 and slow stays 240', () => {
    expect(motion.instant).toBe('0ms');
    expect(ms(motion.quick)).toBeGreaterThanOrEqual(100);
    expect(ms(motion.quick)).toBeLessThanOrEqual(150);
    expect(motion.quick).toBe(motion.fast);
    // design direction v3 §1.9
    expect(motion.base).toBe('160ms');
    expect(motion.list).toBe('180ms');
    expect(motion.slow).toBe('220ms');
    expect(motion.panel).toBe('220ms');
    expect(ease.enter).toBe('cubic-bezier(0.2, 0.8, 0.2, 1)');
    expect(ms(motion.attention)).toBe(1200);
  });
  it('enter is the arrive curve and exit is the leave curve', () => {
    expect(ease.enter).toBe(ease.out);
    expect(ease.exit).toBe(ease.in);
    expect(ease.enter).not.toBe(ease.exit);
  });
  it('no curve overshoots (every y control point in 0..1)', () => {
    for (const [name, curve] of Object.entries(ease)) {
      const pts = /cubic-bezier\(([^)]+)\)/.exec(curve)![1]!.split(',').map(Number);
      expect(pts[1]! >= 0 && pts[1]! <= 1 && pts[3]! >= 0 && pts[3]! <= 1, name).toBe(true);
    }
  });
});

describe('one calm folder colour and quiet layer cues (IDX-424)', () => {
  const lch = (v: string) => srgbToOklch(parseColor(v));
  for (const t of ['light', 'dark'] as const) {
    it(`${t}: the shared folder colour is a warm neutral (no hue that pops), the guide and the tab in front are neutral too`, () => {
      for (const role of ['project-icon', 'sidebar-guide', 'tab-active'] as const) expect(lch(colors[t][role]).c, `${t} ${role}`).toBeLessThanOrEqual(0.03);
    });
    it(`${t}: the folder icon is quieter than a project name but still a clear icon (3:1)`, () => {
      const side = paint(t, ['sidebar', 'grain']);
      const icon = contrast(paint(t, ['project-icon']), side);
      expect(icon).toBeGreaterThanOrEqual(3);
      expect(icon).toBeLessThan(contrast(paint(t, ['foreground-strong']), side));
    });
  }
});

describe('project accents (IDX-379: clearly colours, not grey)', () => {
  const lch = (v: string) => srgbToOklch(parseColor(v));
  for (const t of ['light', 'dark'] as const) {
    it(`${t}: every slot has real chroma after gamut mapping, 3:1 on the window and the sidebar, and its own hue`, () => {
      const hues: number[] = [];
      for (let i = 1; i <= PROJECT_ACCENT_HUES.length; i++) {
        const role = `project-${i}` as (typeof COLOR_ROLES)[number];
        const c = lch(colors[t][role]);
        // teal (hue 192) cannot go above ~.1 inside sRGB at light L .55: still a clear colour, the rest are .12-.16
        expect(c.c, `${t} ${role} chroma`).toBeGreaterThanOrEqual(0.095);
        for (const bg of [paint(t, ['background']), paint(t, ['sidebar', 'grain'])]) {
          expect(contrast(paint(t, [role]), bg), `${t} ${role} contrast`).toBeGreaterThanOrEqual(3);
        }
        hues.push(c.h);
      }
      const sorted = [...hues].sort((a, b) => a - b);
      for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!, `${t} hue gap`).toBeGreaterThanOrEqual(20);
    });
    it(`${t}: no slot sits in the red or amber band: every slot is clearly apart from error, warning and the approval status (IDX-414)`, () => {
      const lab = (v: string) => { const c = lch(v); const h = (c.h * Math.PI) / 180; return [c.l, c.c * Math.cos(h), c.c * Math.sin(h)] as const; };
      const dist = (a: string, b: string) => { const x = lab(a), y = lab(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
      for (let i = 1; i <= PROJECT_ACCENT_HUES.length; i++) {
        const slot = colors[t][`project-${i}` as (typeof COLOR_ROLES)[number]];
        // red is only for danger: the slot hue stays out of 330..60 around the error (22) and warning (62) hues except the pink at 336, which is checked by distance
        const h = lch(slot).h;
        expect(h >= 90 && h <= 270 || h >= 330 && h < 345, `${t} project-${i} hue ${h.toFixed(0)}`).toBe(true);
        for (const role of ['danger', 'danger-text', 'attn', 'attn-text'] as const) {
          expect(dist(slot, colors[t][role]), `${t} project-${i} vs ${role}`).toBeGreaterThanOrEqual(0.1);
        }
      }
    });
  }
});

describe('CLI mark colours (IDX-712: optional, calm, never amber, red or purple)', () => {
  const lch = (v: string) => srgbToOklch(parseColor(v));
  const lab = (v: string) => { const c = lch(v); const h = (c.h * Math.PI) / 180; return [c.l, c.c * Math.cos(h), c.c * Math.sin(h)] as const; };
  const dist = (a: string, b: string) => { const x = lab(a), y = lab(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
  const roles = Object.keys(CLI_MARK_HUES).map((k) => `cli-${k}` as (typeof COLOR_ROLES)[number]);
  it('one role per CLI, the five and Kimi (IDX-972: the Activity chart)', () => {
    expect([...roles].sort()).toEqual(['cli-antigravity', 'cli-claude', 'cli-cursor', 'cli-gemini', 'cli-grok', 'cli-kimi']);
    for (const r of roles) expect(COLOR_ROLES).toContain(r);
  });
  it('Codex, OpenCode and DeepSeek have their own roles (ink, ink, DeepSeek blue), none a copy of another CLI', () => {
    for (const t of ['light', 'dark'] as const) {
      const own = ['cli-codex', 'cli-opencode', 'cli-dsh'] as const;
      for (const r of own) expect(COLOR_ROLES).toContain(r);
      for (const r of own) for (const other of roles) expect(colors[t][r], `${t} ${r} vs ${other}`).not.toBe(colors[t][other]);
      const blue = lch(colors[t]['cli-dsh']);
      expect(blue.h).toBeGreaterThan(255);
      expect(blue.h).toBeLessThan(270);
    }
  });
  for (const t of ['light', 'dark'] as const) {
    it(`${t}: each is a real colour at 3:1 on the window and the sidebar, its own hue, and clear of error, warning and Needs you`, () => {
      const hues: number[] = [];
      for (const role of roles) {
        const v = colors[t][role];
        const c = lch(v);
        expect(c.c, `${t} ${role} chroma`).toBeGreaterThanOrEqual(0.09);
        for (const bg of [paint(t, ['background']), paint(t, ['sidebar', 'grain'])]) expect(contrast(paint(t, [role]), bg), `${t} ${role} contrast`).toBeGreaterThanOrEqual(3);
        // ticket 1259: Claude is read as its warm coral (the burst it draws), so its mark and chart hue sit at 30-48, between error (22) and warning (62),
        // and must still keep the 0.1 distance from both below. Every other CLI stays in the cool band.
        const coral = role === 'cli-claude' && c.h >= 30 && c.h <= 48;
        expect(coral || (c.h >= 90 && c.h <= 270) || (c.h >= 330 && c.h < 345), `${t} ${role} hue ${c.h.toFixed(0)}`).toBe(true);
        for (const other of ['error', 'error-foreground', 'warning', 'warning-foreground', 'status-approval', 'attn-needs', 'attn-needs-foreground', 'attn-error'] as const) {
          // Claude's coral sits between error and warning by design: it never marks a status (only the CLI mark and its chart series), so its floor is 0.045 (lightness, the burst beside it and the CLI name tell it apart).
          expect(dist(v, colors[t][other]), `${t} ${role} vs ${other}`).toBeGreaterThanOrEqual(coral ? 0.045 : 0.1);
        }
        hues.push(c.h);
      }
      const sorted = [...hues].sort((a, b) => a - b);
      for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!, `${t} hue gap`).toBeGreaterThanOrEqual(18);
    });
  }
});

/**
 * IDX-585 (kept, narrowed by IDX-1170): the meaning-colour distance rules now live in meaning.test.ts (OKLab >= .10 between status hues, >= .12
 * from the focus blue, never hue alone). What stays here is the CIE76 helper's own check.
 */
describe('status colour distance (IDX-585, CIE76)', () => {
  for (const t of ['light', 'dark'] as const) {
    it(`${t}: the four meaning colours are at least 11 apart in CIE76 (danger, attn, ok, focus)`, () => {
      const SET = ['danger', 'attn', 'ok', 'focus'] as const;
      for (let i = 0; i < SET.length; i++) for (let j = i + 1; j < SET.length; j++) {
        expect(cie76(colors[t][SET[i]!], colors[t][SET[j]!]), `${t} ${SET[i]} vs ${SET[j]}`).toBeGreaterThanOrEqual(11);
      }
    });
  }
  it('the measure itself: identical colours are 0 apart, black and white about 100', () => {
    expect(cie76('oklch(0.6 0.15 58)', 'oklch(0.6 0.15 58)')).toBe(0);
    expect(cie76('oklch(0 0 0)', 'oklch(1 0 0)')).toBeGreaterThan(95);
  });
});
