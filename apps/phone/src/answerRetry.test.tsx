import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Permission } from '@idx/protocol/schemas';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { ConnContext } from './app';
import { PermissionCard } from './parts/PermissionCard';
import { answerUnsent, resetPendingAllows } from './parts/Approve';
import { usePhone } from './store';

const perm = { id: 'perm1', sessionId: 's1', tool: 'Bash', title: 'Run the resize', input: { command: 'node scripts/resize.mjs' }, ts: 1, risk: { level: 'caution', reason: 'Runs a script' } } as Permission;

beforeEach(() => {
  resetPendingAllows();
  usePhone.setState({ conn: 'online' });
});

describe('a rejected answer stays on the card', () => {
  it('keeps the card, names the answer, and clears it once the retry is accepted', async () => {
    const call = vi.fn(async (): Promise<unknown> => { throw new Error('connection reset'); });
    render(<ConnContext.Provider value={{ call } as never}><PermissionCard p={perm} sessionId="s1" /></ConnContext.Provider>);
    fireEvent.click(screen.getByTestId('allow'));
    fireEvent.click(screen.getByTestId('allow-confirm-send'));
    expect(await screen.findByTestId('answer-retry')).toBeTruthy();
    expect(screen.getByTestId('permission')).toBeTruthy();
    expect(screen.getByTestId('answer-unsent').textContent).toContain(PHONE_WEB.copy.approval.unsentFor(PHONE_WORDS.buttons.allow));
    expect(screen.queryByTestId('allow')).toBeNull();
    expect(screen.queryByTestId('deny')).toBeNull();
    expect(answerUnsent('perm1')).toBe('allow');
    expect(window.localStorage.getItem(PHONE_WEB.unsentKey)).toContain('perm1');
    call.mockImplementationOnce(async () => ({}));
    fireEvent.click(screen.getByTestId('answer-retry'));
    await screen.findByTestId('allow');
    expect(screen.queryByTestId('answer-retry')).toBeNull();
    expect(answerUnsent('perm1')).toBeUndefined();
  });
});
