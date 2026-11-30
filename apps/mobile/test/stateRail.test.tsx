import { limitBar } from '@idx/protocol/limit-view';
import { describe, expect, it } from '@jest/globals';
import { render, screen } from '@testing-library/react-native';
import { Row } from '../src/kit';

const hidden = { includeHiddenElements: true } as const;

// IDX-1113 look pass: chat list rows have no side rail (the dot, the ring, the glyph and the words carry the state). Rails stay on the other row kinds.
describe('Row state at a glance', () => {
  it('needs you: no rail on a list row; the dot and the words carry it', async () => {
    await render(<Row testID="r" title="Fix it" detail="Needs you" detailTone="needs" onPress={() => undefined} />);
    expect(screen.queryByTestId('state-rail', hidden)).toBeNull();
  });
  it('failed: no rail, an exclamation glyph, not a dot; a near-limit chat shows a gauge with its figure (share left)', async () => {
    await render(<Row testID="r" title="Fix it" detail="Failed" detailTone="error" gauge={limitBar({ percent: 85 })} onPress={() => undefined} />);
    expect(screen.queryByTestId('state-rail', hidden)).toBeNull();
    expect(screen.getByTestId('icon-failed', hidden)).toBeTruthy();
    expect(screen.getByTestId('r-gauge')).toHaveTextContent('15% left');
  });
  it('idle and done draw no rail and no gauge', async () => {
    await render(<Row testID="r" title="Done thing" detail="Done" onPress={() => undefined} />);
    expect(screen.queryByTestId('state-rail', hidden)).toBeNull();
    expect(screen.queryByTestId('r-gauge')).toBeNull();
  });
  it('working: no rail on a list row (the spinner and the word stay)', async () => {
    await render(<Row testID="r" title="Fix it" detail="Working" detailTone="running" onPress={() => undefined} />);
    expect(screen.queryByTestId('state-rail', hidden)).toBeNull();
  });
});
