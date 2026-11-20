import { afterEach, describe, expect, it } from '@jest/globals';
import { act, cleanup, renderHook } from '@testing-library/react-native';
import { useNeedsFacts } from '../src/attention';
import { phoneOutbox } from '../src/outbox';

afterEach(() => { cleanup(); for (const id of phoneOutbox.failed()) phoneOutbox.clearFailed(id); });

describe('the iPhone Inbox facts follow the outbox', () => {
  it('a failed send reaches the facts without any other change, and clears again', async () => {
    const { result } = await renderHook(() => useNeedsFacts());
    expect(result.current.failedSends!.size).toBe(0);
    await act(async () => { phoneOutbox.markFailed('s1'); });
    expect([...result.current.failedSends!]).toEqual(['s1']);
    await act(async () => { phoneOutbox.clearFailed('s1'); });
    expect(result.current.failedSends!.size).toBe(0);
  });

  it('the queue and the failed list are stored apart', () => {
    phoneOutbox.enqueue('c1', 'hold this');
    phoneOutbox.markFailed('c2');
    expect(phoneOutbox.replay('c1')).toEqual(['hold this']);
    expect(phoneOutbox.failed()).toEqual(['c2']);
    phoneOutbox.shift('c1');
  });
});
