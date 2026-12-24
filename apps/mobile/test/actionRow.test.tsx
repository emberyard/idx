import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, fireEvent, render, within } from '@testing-library/react-native';
import { PixelRatio } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { labelMinPt, planActions } from '@idx/phone-core';
import type { ChatResult, PrCheck, PrInfo } from '@idx/protocol/schemas';
import { REVIEW } from '@idx/protocol/config-review';
import { ActionRow } from '../src/kit';
import { putPr, usePrs } from '../src/ship';
import { useApp } from '../src/store';
import { MAX_SCALE } from '../src/theme';

const frame = { frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } };
afterEach(() => { cleanup(); usePrs.setState({ byChat: {}, fixSentAt: {} }); useApp.setState({ conn: 'online', route: { name: 'inbox' }, history: [] }); });

describe('action rows at 375 pt', () => {
  it('More opens with a plain tap and runs the action', async () => {
    const onPress = jest.fn();
    const view = await render(<ActionRow testID="row" actions={[
      { id: 'a', label: 'x'.repeat(90), onPress, testID: 'a' },
      { id: 'send', label: 'Send', onPress: () => undefined, testID: 'send', primary: true },
    ]} />);
    fireEvent(view.getByTestId('row'), 'layout', { nativeEvent: { layout: { width: 311, height: 100, x: 0, y: 0 } } });
    expect(view.queryByTestId('menu-a')).toBeNull();
    fireEvent.press(view.getByTestId('row-more-label'));
    fireEvent.press(await view.findByTestId('menu-a'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(view.getByTestId('row-more-label').props.accessibilityHint).toBe(REVIEW.copy.card.moreActionsHint);
    expect(view.getByTestId('row-more-label').props.accessibilityRole).toBe('button');
  });
});
