import { act, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { LABS, NEW_LOOK, type LabState } from '#config';
import { FONT_FILES } from '@idx/tokens';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { useTheme } from '../theme/theme';
import { applyLook, ByLook, byLook, LookRoot, newLookOn, useLookStore } from './look';

/** ticket 670 P0: the New look switch, its root attributes and the component switch later phases use. */
const P = '11111111-1111-4111-8111-111111111111';
const Q = '22222222-2222-4222-8222-222222222222';
const state = { activeProjectId: P, projects: { [P]: makeProject({ id: P, name: 'site' }), [Q]: makeProject({ id: Q, name: 'other' }) } };
const row = LABS.features.find((f) => f.id === NEW_LOOK.labId)!;
const lab = (s: LabState, projects: string[] = []) => ({ features: [{ ...row, limited: { kind: 'projects' as const }, state: s, projects, cap: null }] });
const root = document.documentElement;

afterEach(() => {
  useLabsStore.setState({ snapshot: null, load: 'loading' });
  useLookStore.setState({ on: false });
  useTheme.setState({ preference: 'system' });
  applyLook(false, false);
});

describe('New look switch (ticket 670 P0)', () => {
  it('is registered once, ships Off, and its name is in the release switches', () => {
    expect(LABS.features.filter((f) => f.id === NEW_LOOK.labId)).toHaveLength(1);
    expect(row.ships).toBe('off');
    expect(row.name).toBe('New look');
  });

  it('Off (and before the host answers): no attribute on the root, the old look', () => {
    renderWithIdx(<LookRoot />, { client: createFakeHost({}), state });
    expect(root.dataset.look).toBeUndefined();
    expect(root.dataset.tone).toBeUndefined();
    expect(newLookOn()).toBe(false);
  });

  it('On sets data-look="v2" at once and Off takes it away again, with no reload', () => {
    useLabsStore.setState({ snapshot: lab('off'), load: 'ready' });
    renderWithIdx(<LookRoot />, { client: createFakeHost({}), state });
    expect(root.dataset.look).toBeUndefined();
    act(() => useLabsStore.setState({ snapshot: lab('on'), load: 'ready' }));
    expect(root.dataset.look).toBe('v2');
    expect(newLookOn()).toBe(true);
    act(() => useLabsStore.setState({ snapshot: lab('off'), load: 'ready' }));
    expect(root.dataset.look).toBeUndefined();
    expect(newLookOn()).toBe(false);
  });

  it('Limited: only while a chosen project is in front of this window', () => {
    useLabsStore.setState({ snapshot: lab('limited', [Q]), load: 'ready' });
    const { store } = renderWithIdx(<LookRoot />, { client: createFakeHost({}), state });
    expect(root.dataset.look).toBeUndefined();
    act(() => store.setState({ activeProjectId: Q }));
    expect(root.dataset.look).toBe('v2');
  });

  it('Balanced adds data-tone only with the new look on; Off draws it as Dark', () => {
    useTheme.setState({ preference: 'balanced' });
    useLabsStore.setState({ snapshot: lab('off'), load: 'ready' });
    renderWithIdx(<LookRoot />, { client: createFakeHost({}), state });
    expect(root.dataset.tone).toBeUndefined();
    act(() => useLabsStore.setState({ snapshot: lab('on'), load: 'ready' }));
    expect(root.dataset.tone).toBe('balanced');
  });

  it('ByLook / byLook pick the old branch while Off and the new one while On', () => {
    render(<ByLook phase="pa-sidebar" next={<p>new</p>}><p>old</p></ByLook>);
    expect(screen.getByText('old')).toBeTruthy();
    act(() => useLookStore.setState({ on: true }));
    expect(screen.getByText('new')).toBeTruthy();
    expect(byLook(false, 1, 2)).toBe(1);
    expect(byLook(true, 1, 2)).toBe(2);
  });
});

describe('bundled fonts (ticket 670 P0): local files only, licences beside them', () => {
  const src = join(dirname(fileURLToPath(import.meta.url)), '..');
  const css = readFileSync(join(src, 'styles.css'), 'utf8');
  const faces = [...css.matchAll(/@font-face\s*{[^}]*}/g)].map((m) => m[0]);
  it('declares the two private families, both styles each', () => {
    expect(faces).toHaveLength(4);
    for (const f of [FONT_FILES.sans, FONT_FILES.mono]) expect(faces.filter((x) => x.includes(`"${f.family}"`))).toHaveLength(2);
  });
  it('every src is a relative file in assets/fonts that exists and is woff2 (never a network URL)', () => {
    for (const face of faces) {
      const urls = [...face.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]!);
      expect(urls.length, face).toBeGreaterThan(0);
      for (const u of urls) {
        expect(u, 'local path').toMatch(/^\.\/assets\/fonts\//);
        const bytes = readFileSync(join(src, u));
        expect(bytes.subarray(0, 4).toString('latin1'), u).toBe('wOF2');
      }
    }
    expect(css).not.toMatch(/https?:\/\/[^\s)'"]*\.(woff2?|ttf|otf)/);
    expect(css).not.toMatch(/fonts\.googleapis|@import\s+url\(\s*["']?https?:/);
  });
  it('ships every file the tokens name, with the SIL OFL 1.1 text in each folder', () => {
    for (const [dir, f] of [['inter', FONT_FILES.sans], ['jetbrains-mono', FONT_FILES.mono]] as const) {
      const files = readdirSync(join(src, 'assets/fonts', dir));
      for (const name of f.files) expect(files, name).toContain(name);
      expect(readFileSync(join(src, 'assets/fonts', dir, 'LICENSE.txt'), 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1');
    }
  });
  it('the page CSP allows fonts from the app only (default-src self, no font-src)', () => {
    const html = readFileSync(join(src, '../index.html'), 'utf8');
    expect(html).toContain("default-src 'self'");
    expect(html).not.toContain('font-src');
  });
});

describe('Settings ▸ Appearance: Balanced (ticket 670 P0)', () => {
  it('offers Balanced only while the new look is on in this window', async () => {
    const { SettingsView } = await import('../settings/SettingsView');
    renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'appearance' } });
    const group = await screen.findByRole('radiogroup', { name: 'Color scheme' });
    expect(group.querySelectorAll('input[type=radio]')).toHaveLength(3);
    act(() => useLookStore.setState({ on: true }));
    expect(group.querySelectorAll('input[type=radio]')).toHaveLength(4);
    expect(screen.getByRole('radio', { name: NEW_LOOK.balancedLabel })).toBeTruthy();
  });
});
