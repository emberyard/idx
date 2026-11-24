import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import { describeCommand } from '@idx/protocol/command-steps';
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithIdx } from '../test/render';
import { CommandSteps } from './CommandSteps';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('command copy', () => {
  it('a second copy keeps Copied for a full copiedMs from that click', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.resolve() } });
    const command = 'echo hello';
    const { user } = renderWithIdx(<CommandSteps command={command} d={describeCommand(command)} />);
    const btn = screen.getByRole('button', { name: APPROVAL_CARD.copy.copyTitle });
    await user.click(btn);
    await waitFor(() => expect(btn.querySelector('.lucide-check')).not.toBeNull());
    await act(async () => { vi.advanceTimersByTime(APPROVAL_CARD.copiedMs - 200); });
    await user.click(btn);
    await act(async () => { vi.advanceTimersByTime(400); });
    expect(btn.querySelector('.lucide-check')).not.toBeNull();
    await act(async () => { vi.advanceTimersByTime(APPROVAL_CARD.copiedMs); });
    await waitFor(() => expect(btn.querySelector('.lucide-check')).toBeNull());
  });
});
