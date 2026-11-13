import { afterEach, describe, expect, it } from '@jest/globals';
import { cleanup, render, screen, within } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import { PERMISSION_MODES, PHONE_REMOTE, modeTone } from '@idx/protocol/config';
import { ModeBars, modeInk } from '../src/ModeMark';
import { PALETTES } from '../src/theme';
import { Chip, badgeColors } from '../src/kit';

/**
 * Ticket 1171 (colour lane M), iPhone app: the same mode scale as the desktop. Bypass, and only Bypass, paints with the danger roles; no
 * mode paints with an amber (`warning*`, `attn*`) or info role; every mode draws its bars, and the word is on the chip.
 * IDX-1193: Bypass is a quiet red chip (red word, red tint) and never a red outline.
 */
afterEach(cleanup);
const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;

describe('native: every mode in every place (ticket 1171)', () => {
  for (const theme of ['light', 'dark'] as const) {
    it(`${theme}: modeInk gives Bypass the danger roles and every other mode plain ink`, () => {
      const c = PALETTES[theme];
      for (const m of PERMISSION_MODES) {
        const ink = modeInk(c, m.id);
        if (m.id === 'bypass') expect(ink).toMatchObject({ fg: c['danger-text'], bg: c['danger-surface'], border: undefined, danger: true });
        else expect(ink).toEqual({ fg: c.foreground, bg: undefined, border: undefined, danger: false });
        for (const amber of [c['attn-surface'], c['attn-border'], c['attn-text'], c.attn])
          expect([ink.fg, ink.bg, ink.border]).not.toContain(amber); // never an amber or warning colour
      }
      expect(c['danger-text']).not.toBe(c['attn-text']);
      expect(modeInk(c, undefined).danger).toBe(false);
    });
  }

  it('Chip: the mode chips on the settings sheet and New chat draw the bars; Bypass is red picked or not, never amber', async () => {
    const c = PALETTES.light; // the test renderer follows the system scheme: light
    const label = (id: string) => PERMISSION_MODES.find((m) => m.id === id)!.label;
    await render(<View>{PHONE_REMOTE.modes.flatMap((id) => [false, true].map((on) => <Chip key={`${id}-${on}`} mode={id} label={label(id)} on={on} onPress={() => {}} testID={`c-${id}-${on}`} />))}</View>);
    for (const id of PHONE_REMOTE.modes) {
      const step = PERMISSION_MODES.find((m) => m.id === id)!.step;
      for (const on of [false, true]) {
        const chip = screen.getByTestId(`c-${id}-${on}`);
        expect(within(chip).queryAllByTestId('bar-on', { includeHiddenElements: true })).toHaveLength(step);
        expect(within(chip).queryAllByTestId('bar-off', { includeHiddenElements: true })).toHaveLength(4 - step);
        const word = within(chip).getByText(label(id));
        expect(flat(chip).borderColor).not.toBe(c['danger-text']);
        if (modeTone(id) === 'danger') {
          expect(flat(word).color).toBe(c['danger-text']);
          expect(flat(chip).backgroundColor).toBe(c['danger-surface']);
        } else {
          expect(flat(word).color).not.toBe(c['danger-text']);
          expect(flat(chip).backgroundColor).not.toBe(c['danger-surface']);
        }
      }
    }
  });

  it('ModeBars is decoration: hidden from screen readers, fills `step` of 4', async () => {
    await render(<View>{PERMISSION_MODES.map((m) => <ModeBars key={m.id} mode={m.id} color="#000" />)}</View>);
    for (const m of PERMISSION_MODES) {
      const bars = screen.getByTestId(`mode-bars-${m.id}`, { includeHiddenElements: true });
      expect(bars.props.accessibilityElementsHidden).toBe(true);
      expect(within(bars).queryAllByTestId('bar-on', { includeHiddenElements: true })).toHaveLength(m.step);
      expect(within(bars).queryAllByTestId('bar-off', { includeHiddenElements: true })).toHaveLength(4 - m.step);
    }
  });

  it('the danger tag tone paints the danger roles (it was the error roles)', () => {
    const c = PALETTES.light;
    expect(badgeColors('danger', c)).toEqual({ bg: c['danger-surface'], fg: c['danger-text'] });
  });
});
