import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { useRequestStop, useStopNow } from './useRequestStop';

/** IDX-1196: Esc sends a queue and does not stop; Stop stops. A chat that is not running is left alone. */

function Probe() {
  const esc = useRequestStop();
  const stop = useStopNow();
  return (
    <>
      <button type="button" onClick={() => esc('s1')}>esc-s1</button>
      <button type="button" onClick={() => esc('s2')}>esc-s2</button>
      <button type="button" onClick={() => esc('missing')}>esc-missing</button>
      <button type="button" onClick={() => stop('s1')}>stop-s1</button>
      <button type="button" onClick={() => { esc('s2'); esc('s1'); }}>esc-both</button>
    </>
  );
}

const queued = makeMessage({ id: 'q1', sessionId: 's1', role: 'user', queued: true, parts: [textPart('later')] });
const takes = (calls: { method: string; params: unknown }[]) => calls.filter((c) => c.method === 'session.takeQueued');

const base = {
  sessions: {
    s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' as const }),
    s2: makeSession({ id: 's2', projectId: 'p1', status: 'idle' as const }),
  },
  messages: { s1: [] as ReturnType<typeof makeMessage>[], s2: [] as ReturnType<typeof makeMessage>[] },
};

describe('useRequestStop', () => {
  it('does nothing for an idle chat, an error chat, or a chat that is not open', () => {
    const { client, store } = renderWithIdx(<Probe />, { state: base });
    fireEvent.click(screen.getByRole('button', { name: 'esc-s2' }));
    fireEvent.click(screen.getByRole('button', { name: 'esc-missing' }));
    fireEvent.click(screen.getByRole('button', { name: 'stop-s1' }));
    expect(takes(client.calls)).toHaveLength(1);
    client.calls.length = 0;
    act(() => store.setState({ sessions: { ...base.sessions, s1: makeSession({ id: 's1', status: 'error' }) } }));
    fireEvent.click(screen.getByRole('button', { name: 'stop-s1' }));
    fireEvent.click(screen.getByRole('button', { name: 'esc-s1' }));
    expect(takes(client.calls)).toHaveLength(0);
  });

  it('sends a queue now instead of stopping, even when a single Esc is set to stop', () => {
    const { client } = renderWithIdx(<Probe />, { state: { ...base, messages: { ...base.messages, s1: [queued] } } });
    act(() => { usePrefs.getState().update({ stopWithSingleEsc: true }); });
    const both = screen.getByRole('button', { name: 'esc-both' });
    act(() => {
      both.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(takes(client.calls).map((c) => c.params)).toEqual([{ sessionId: 's1', then: 'redirect' }]);
  });

  it('with nothing queued, Esc stops only when the setting is on, and Stop always stops', () => {
    const { client } = renderWithIdx(<Probe />, { state: base });
    fireEvent.click(screen.getByRole('button', { name: 'esc-s1' }));
    expect(takes(client.calls)).toHaveLength(0);
    act(() => { usePrefs.getState().update({ stopWithSingleEsc: true }); });
    fireEvent.click(screen.getByRole('button', { name: 'esc-s1' }));
    expect(takes(client.calls).map((c) => c.params)).toEqual([{ sessionId: 's1', then: 'stop' }]);
    fireEvent.click(screen.getByRole('button', { name: 'stop-s1' }));
    expect(takes(client.calls)).toHaveLength(2);
    expect(takes(client.calls)[1]?.params).toEqual({ sessionId: 's1', then: 'stop' });
  });
});
