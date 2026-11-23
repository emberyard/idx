import { describe, expect, it } from '@jest/globals';
import { checkLayout, gap, pathLike, type Frame, type Probed } from '../src/layoutRules';
import { emptyWords } from '../src/kit/Surfaces';
import { slopFor } from '../src/kit/Press';

/** IDX-1354: the shared rules behind the phone sweep. */
const frame: Frame = { width: 375, height: 667, insets: { top: 20, bottom: 0, left: 0, right: 0 }, keyboard: 0 };
const t = (id: string, x: number, y: number, w: number, h: number, extra: Partial<Probed> = {}): Probed => ({ kind: 'target', id, label: id, slop: { x: 0, y: 0 }, x, y, w, h, ...extra });

describe('layout rules (pictures build)', () => {
  it('a target under 44 pt is a finding; hit slop counts', () => {
    expect(checkLayout([t('a', 10, 100, 28, 28)], frame).map((f) => f.kind)).toEqual(['small-target']);
    expect(checkLayout([t('a', 10, 100, 28, 28, { slop: { x: 8, y: 8 } })], frame)).toEqual([]);
  });
  it('two buttons side by side under 8 pt apart are a finding, and say when one is destructive', () => {
    const out = checkLayout([t('deny', 10, 100, 100, 44, { danger: true }), t('allow', 114, 100, 100, 44)], frame);
    expect(out).toHaveLength(1);
    expect(out[0]!.text).toContain('destructive next to safe');
    expect(gap(t('a', 0, 0, 10, 10), t('b', 20, 0, 10, 10))).toBe(10);
  });
  it('list rows stacked edge to edge are not a finding', () => {
    expect(checkLayout([t('r1', 0, 100, 375, 48), t('r2', 0, 148, 375, 48)], frame)).toEqual([]);
  });
  it('a bar control under the status bar is a finding; content clipped by its list is not', () => {
    const bar: Probed = { kind: 'chrome', id: 'bar', label: 'bar', slop: { x: 0, y: 0 }, x: 0, y: 0, w: 375, h: 60 };
    expect(checkLayout([bar, t('back', 8, 4, 44, 44)], frame).map((f) => f.kind)).toEqual(['under-bars']);
    const list: Probed = { kind: 'viewport', id: 'list', label: 'list', slop: { x: 0, y: 0 }, x: 0, y: 60, w: 375, h: 500 };
    expect(checkLayout([list, t('half', 10, 540, 20, 40)], frame)).toEqual([]);
  });
  it('while a sheet is up only what is in it counts', () => {
    const sheet: Probed = { kind: 'chrome', id: 'sheet', label: 'sheet', slop: { x: 0, y: 0 }, modal: true, x: 0, y: 300, w: 375, h: 367 };
    expect(checkLayout([sheet, t('behind', 10, 100, 20, 20), t('under', 10, 600, 20, 20), t('in', 10, 400, 200, 44, { layer: 'sheet' })], frame)).toEqual([]);
  });
  it('a strict dock owns only what is drawn in it, not the rows scrolled behind it', () => {
    const dock: Probed = { kind: 'chrome', id: 'dock', label: 'dock', slop: { x: 0, y: 0 }, strict: true, x: 0, y: 560, w: 375, h: 107 };
    expect(checkLayout([dock, t('behind', 0, 600, 375, 62, { row: true })], frame)).toEqual([]);
    expect(checkLayout([dock, t('own', 10, 600, 40, 40, { layer: 'dock' })], frame).map((f) => f.kind)).toEqual(['small-target']);
  });
  it('a target drawn in a list that says so counts only when wholly inside it', () => {
    const v: Probed = { kind: 'viewport', id: 'hero', label: 'hero', slop: { x: 0, y: 0 }, x: 0, y: 76, w: 375, h: 139 };
    expect(checkLayout([v, t('below', 27, 217, 160, 44, { layer: 'hero' }), t('chip', 16, 215, 122, 44)], frame)).toEqual([]);
  });
  it('paths, file names and branches are path-like; sentences are not', () => {
    expect(pathLike('src/components/hero/Hero.tsx')).toBe(true);
    expect(pathLike('Hero.tsx')).toBe(true);
    expect(pathLike('feature/NW-4821-upload')).toBe(true);
    expect(pathLike('Fix the crop.')).toBe(false);
  });
});

describe('shared fixes', () => {
  it('empty state: one short title with no full stop, the rest as the hint, words unchanged', () => {
    expect(emptyWords('No projects yet.')).toEqual({ title: 'No projects yet' });
    expect(emptyWords('Usage on the phone is off. On your Mac, turn it on.')).toEqual({ title: 'Usage on the phone is off', hint: 'On your Mac, turn it on.' });
    expect(emptyWords('No chats yet', 'Start one here or on your Mac.')).toEqual({ title: 'No chats yet', hint: 'Start one here or on your Mac.' });
  });
  it('a press target drawn under 44 pt answers touches over 44 pt; a big one keeps the caller slop', () => {
    expect(slopFor({ w: 28, h: 28 }, 4)).toEqual({ top: 8, bottom: 8, left: 8, right: 8 });
    expect(slopFor({ w: 256, h: 40 }, 0)).toEqual({ top: 2, bottom: 2, left: 0, right: 0 });
    expect(slopFor({ w: 100, h: 50 }, 4)).toEqual({ top: 4, bottom: 4, left: 4, right: 4 });
    expect(slopFor(null, { top: 6 })).toEqual({ top: 6, bottom: 0, left: 0, right: 0 });
  });
});
