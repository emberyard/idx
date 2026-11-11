import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useIdxStore } from '../store/context';
import { toast, ToastViewport } from '../ui/Toast';

describe('IDX-1183 R3-12: a chat toast stays with its chat', () => {
  it('Couldn\'t retry for chat A is gone after a click switches to chat B', async () => {
    function Switch() {
      const store = useIdxStore();
      return (
        <>
          <button type="button" onClick={() => store.setState({ activeSessionByProject: { p1: 'b' } })}>Open B</button>
          <ToastViewport />
        </>
      );
    }
    const { user } = renderWithIdx(<Switch />, {
      state: {
        activeProjectId: 'p1',
        activeSessionByProject: { p1: 'a' },
        sessions: {
          a: makeSession({ id: 'a', projectId: 'p1', title: 'A' }),
          b: makeSession({ id: 'b', projectId: 'p1', title: 'B' }),
        },
      },
    });
    act(() => { toast({ title: "Couldn't retry", sessionId: 'a', tone: 'error' }); });
    expect(screen.getByText("Couldn't retry")).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Open B' }));
    expect(screen.queryByText("Couldn't retry")).toBeNull();
  });
});
