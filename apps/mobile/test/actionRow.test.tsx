import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { cleanup, fireEvent, render, within } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { Connection } from '@idx/phone-core';
import { labelMinPt, planActions } from '@idx/phone-core';
import type { ChatResult, PrCheck, PrInfo } from '@idx/protocol/schemas';
import { REVIEW } from '@idx/protocol/config-review';
import { ShipCard } from '../src/chat/ShipCard';
import { putPr, usePrs } from '../src/ship';
import { useApp } from '../src/store';

const frame = { frame: { x: 0, y: 0, width: 375, height: 667 }, insets: { top: 20, left: 0, right: 0, bottom: 0 } };
const result = (): ChatResult => ({
  sessionId: 's', projectId: 'p', replyId: 'r', summaryId: 'sum', spokenSummary: 'Added the helper.', finishedAt: 1, outcome: 'done',
  files: { count: 1, add: 2, del: 1, list: [{ path: 'src/sort.py', add: 2, del: 1 }], diff: true },
  workedMs: 1000, steps: 1,
});
const conn = { call: jest.fn(async (method: string) => (method === 'session.result' ? result() : method === 'pr.failureReport' ? { text: 'failed', failing: 1 } : {})) } as unknown as Connection;

afterEach(() => { cleanup(); usePrs.setState({ byChat: {}, fixSentAt: {} }); useApp.setState({ conn: 'online', route: { name: 'inbox' }, history: [] }); });

describe('action rows at 375 pt', () => {
  it('the failing pull request keeps every word, with the send on its own line', async () => {
    useApp.setState({ conn: 'online' });
    putPr('s', { pr: { number: 894, state: 'OPEN', checks: 'failing', draft: false, url: 'https://github.com/o/r/pull/894' } as PrInfo, checks: [{ name: 'build', workflow: 'CI', state: 'FAIL', bucket: 'fail', link: '', startedAt: null, completedAt: null }] as PrCheck[], loaded: true });
    const view = await render(<SafeAreaProvider initialMetrics={frame}><ShipCard id="s" conn={conn} working={false} /></SafeAreaProvider>);
    const row = await view.findByTestId('ship-actions');
    fireEvent(row, 'layout', { nativeEvent: { layout: { width: 375, height: 120, x: 0, y: 0 } } });
    const labels = ['Review', 'Re-run failed checks', 'Send failure to agent'];
    for (const label of labels) {
      const text = within(row).getByText(label);
      expect(text.props.numberOfLines).toBeUndefined();
      expect(label).not.toMatch(/…|\.\.\./);
    }
    const plan = planActions([
      { id: 'review', label: REVIEW.copy.review },
      { id: 'rerun', label: REVIEW.copy.card.rerunFailed },
      { id: 'send', label: REVIEW.copy.card.sendFailure, primary: true },
    ], 375);
    expect(plan.menu).toEqual([]);
    expect(plan.rows[0]).toEqual(['send']);
    for (const line of plan.rows) {
      const width = line.reduce((sum, id) => sum + labelMinPt([{ id: 'review', label: 'Review' }, { id: 'rerun', label: 'Re-run failed checks' }, { id: 'send', label: 'Send failure to agent' }].find((a) => a.id === id)!.label), 0);
      expect(width).toBeLessThanOrEqual(375);
    }
  });
});
