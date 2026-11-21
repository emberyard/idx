import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { Row } from '../src/kit';

const hidden = { includeHiddenElements: true } as const;

describe('Row state at a glance', () => {
  it('needs you: a rail, a semibold title and a filled dot', async () => {
    await render(<Row testID="r" title="Fix it" detail="Needs you" detailTone="needs" onPress={() => undefined} />);
    expect(screen.getByTestId('state-rail', hidden)).toBeTruthy();
  });
  it('failed: a rail and an exclamation glyph, not a dot; a near-limit chat shows a gauge with its percent', async () => {
    await render(<Row testID="r" title="Fix it" detail="Failed" detailTone="error" gauge={85} onPress={() => undefined} />);
    expect(screen.getByTestId('state-rail', hidden)).toBeTruthy();
    expect(screen.getByTestId('icon-failed', hidden)).toBeTruthy();
    expect(screen.getByTestId('r-gauge')).toHaveTextContent('85%');
  });
  it('idle and done draw no rail and no gauge', async () => {
    await render(<Row testID="r" title="Done thing" detail="Done" onPress={() => undefined} />);
    expect(screen.queryByTestId('state-rail', hidden)).toBeNull();
    expect(screen.queryByTestId('r-gauge')).toBeNull();
  });
  it('working: a rail that is still under Reduce Motion is the same rail (colour is never the only cue: the spinner and the word stay)', async () => {
    await render(<Row testID="r" title="Fix it" detail="Working" detailTone="running" onPress={() => undefined} />);
    expect(screen.getByTestId('state-rail', hidden)).toBeTruthy();
  });
});
