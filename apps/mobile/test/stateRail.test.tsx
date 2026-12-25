import { limitBar } from '@idx/protocol/limit-view';
import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { QUIET_RAIL, STATE_MARK } from '@idx/tokens';
import { Row } from '../src/kit';
import { PALETTES } from '../src/theme';

const hidden = { includeHiddenElements: true } as const;

// Ticket 2028: every row of a list on the page has the rail; its colour is the chat's state (`STATE_MARK`), quiet when there is nothing to say.
const rail = () => StyleSheet.flatten(screen.getByTestId('state-rail', hidden).props.style).backgroundColor;
describe('Row state at a glance', () => {
  it('needs you: the amber rail and the words', async () => {
    await render(<Row testID="r" title="Fix it" detail="Needs you" detailTone="needs" onPress={() => undefined} />);
    expect(rail()).toBe(PALETTES.light[STATE_MARK.needs.rail]);
  });
  it('failed: a red rail, an exclamation glyph, not a dot; a near-limit chat shows a gauge with its figure (share left)', async () => {
    await render(<Row testID="r" title="Fix it" detail="Failed" detailTone="error" gauge={limitBar({ percent: 85 })} onPress={() => undefined} />);
    expect(rail()).toBe(PALETTES.light[STATE_MARK.failed.rail]);
    expect(screen.getByTestId('icon-failed', hidden)).toBeTruthy();
    expect(screen.getByTestId('r-gauge')).toHaveTextContent('15% left');
  });
  it('idle and done draw the quiet rail and no gauge', async () => {
    await render(<Row testID="r" title="Done thing" detail="Done" onPress={() => undefined} />);
    expect(rail()).toBe(PALETTES.light[QUIET_RAIL]);
    expect(screen.queryByTestId('r-gauge')).toBeNull();
  });
  it('a grouped settings row has no rail', async () => {
    await render(<Row testID="r" variant="setting" title="Look" />);
    expect(screen.queryByTestId('state-rail', hidden)).toBeNull();
  });
});
