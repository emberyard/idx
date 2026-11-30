import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, fireEvent, render, within } from '@testing-library/react-native';
import { PixelRatio } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { labelMinPt, planActions } from '@idx/phone-core';
import type { ChatResult, PrCheck, PrInfo } from '@idx/protocol/schemas';
import { REVIEW } from '@idx/protocol/config-review';
import { ShipCard } from '../src/chat/ShipCard';
import { ActionRow } from '../src/kit';
import { putPr, usePrs } from '../src/ship';
import { useApp } from '../src/store';
import { MAX_SCALE } from '../src/theme';

const frame = { frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } };
const result = (): ChatResult => ({
  sessionId: 's', projectId: 'p', replyId: 'r', summaryId: 'sum', spokenSummary: 'Added the helper.', finishedAt: 1, outcome: 'done',
  files: { count: 1, add: 2, del: 1, list: [{ path: 'src/sort.py', add: 2, del: 1 }], diff: true },
  workedMs: 1000, steps: 1,
});
const conn = { call: jest.fn(async (method: string) => (method === 'session.result' ? result() : method === 'pr.failureReport' ? { text: 'failed', failing: 1 } : {})) } as unknown as Connection;

afterEach(() => { cleanup(); usePrs.setState({ byChat: {}, fixSentAt: {} }); useApp.setState({ conn: 'online', route: { name: 'inbox' }, history: [] }); });

const putFailing = () => putPr('s', { pr: { number: 894, state: 'OPEN', checks: 'failing', draft: false, url: 'https://github.com/o/r/pull/894' } as PrInfo, checks: [{ name: 'build', workflow: 'CI', state: 'FAIL', bucket: 'fail', link: '', startedAt: null, completedAt: null }] as PrCheck[], loaded: true });
const labelsOf = [REVIEW.copy.review, REVIEW.copy.card.rerunFailed, REVIEW.copy.card.sendFailure];
/** IDX-1529: what the card draws: no Re-run failed checks (`pr.rerunFailed` is on the phone's never-call list, the Mac refused every tap). */
const drawn = [REVIEW.copy.review, REVIEW.copy.card.sendFailure];

describe('action rows at 375 pt', () => {
  it('the failing pull request draws every label in full, with the send last on its own line', async () => {
    useApp.setState({ conn: 'online' });
    putFailing();
    const view = await render(<SafeAreaProvider initialMetrics={frame}><ShipCard id="s" conn={conn} working={false} /></SafeAreaProvider>);
    const row = await view.findByTestId('ship-actions');
    fireEvent(row, 'layout', { nativeEvent: { layout: { width: 375, height: 120, x: 0, y: 0 } } });
    // The rendered Text is never clamped to one line, so a long label wraps inside its button.
    for (const label of drawn) expect(within(row).getByText(label).props.numberOfLines).toBeUndefined();
    expect(within(row).queryByText(REVIEW.copy.card.rerunFailed)).toBeNull();
    const plan = planActions([
      { id: 'review', label: REVIEW.copy.review },
      { id: 'rerun', label: REVIEW.copy.card.rerunFailed },
      { id: 'send', label: REVIEW.copy.card.sendFailure, primary: true },
    ], 375);
    expect(plan.menu).toEqual([]);
    expect(plan.rows.at(-1)).toEqual(['send']);
    const byId: Record<string, string> = { review: labelsOf[0]!, rerun: labelsOf[1]!, send: labelsOf[2]! };
    for (const line of plan.rows) {
      const width = line.reduce((sum, id) => sum + labelMinPt(byId[id]!), 0) + 12 * (line.length - 1);
      expect(width).toBeLessThanOrEqual(375);
    }
  });

  it('at a large Dynamic Type size the plan is made with the real (capped) font scale', async () => {
    const spy = jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(3.4);
    try {
      useApp.setState({ conn: 'online' });
      putFailing();
      const view = await render(<SafeAreaProvider initialMetrics={frame}><ShipCard id="s" conn={conn} working={false} /></SafeAreaProvider>);
      const row = await view.findByTestId('ship-actions');
      fireEvent(row, 'layout', { nativeEvent: { layout: { width: 311, height: 120, x: 0, y: 0 } } });
      // The text is capped at MAX_SCALE, so the plan is too: at that size no two labels share a line, and nothing is cut or hidden.
      const capped = planActions([
        { id: 'review', label: REVIEW.copy.review }, { id: 'rerun', label: REVIEW.copy.card.rerunFailed },
        { id: 'send', label: REVIEW.copy.card.sendFailure, primary: true },
      ], 311, MAX_SCALE);
      expect(capped.rows).toEqual([['review'], ['rerun'], ['send']]);
      for (const label of drawn) expect(within(row).getByText(label)).toBeTruthy();
      expect(within(row).queryByText(REVIEW.copy.card.moreActions)).toBeNull();
    } finally { spy.mockRestore(); }
  });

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
