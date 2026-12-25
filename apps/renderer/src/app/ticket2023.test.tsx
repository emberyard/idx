import { waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { engineBack, useEngine } from './engine';

/** ticket 2023: what waits for a silent background service is released once, and only when it answers. */
describe('waiting for the background service', () => {
  it('resolves at once when it answers', async () => {
    useEngine.setState({ down: null });
    await engineBack();
  });
  it('holds while silent or reconnecting, then releases once', async () => {
    useEngine.setState({ down: 'silent' });
    const sent = vi.fn();
    void engineBack().then(sent);
    useEngine.setState({ down: 'closed' });
    await Promise.resolve();
    expect(sent).not.toHaveBeenCalled();
    useEngine.setState({ down: null });
    useEngine.setState({ down: 'silent' });
    useEngine.setState({ down: null });
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    expect(sent).toHaveBeenCalledTimes(1);
  });
});
