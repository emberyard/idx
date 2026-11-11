import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Permission } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { PermissionCard } from './parts/PermissionCard';
import { NO_SAFETY, usePhone } from './store';

/** IDX-1163: fixed answer slots: Deny sits left of Allow (or Review for a high-risk request), rightmost, in the chat card and the Inbox card. */
const conn = { call: vi.fn(async () => ({})), retryNow: vi.fn() } as unknown as Connection;
const perm = (level: 'safe' | 'caution' | 'serious'): Permission =>
  ({ id: 'r1', sessionId: 's1', tool: 'Bash', ts: 1, input: { command: 'git status' }, risk: { level, reason: 'x' } } as unknown as Permission);

afterEach(() => { cleanup(); usePhone.setState({ conn: 'connecting', safety: NO_SAFETY }); });

describe('answer slots on the phone web app', () => {
  for (const [level, right] of [['safe', 'allow'], ['caution', 'allow'], ['serious', 'review']] as const) {
    it(`${level}: Deny comes before ${right} and ${right} is the last button`, () => {
      usePhone.setState({ conn: 'online' });
      render(<ConnContext.Provider value={conn}><PermissionCard sessionId="s1" p={perm(level)} /></ConnContext.Provider>);
      const deny = screen.getByTestId('deny');
      const last = screen.getByTestId(right);
      expect(deny.compareDocumentPosition(last) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const row = deny.parentElement!;
      const buttons = [...row.querySelectorAll('button:not([data-testid="always"])')];
      expect(buttons[buttons.length - 1]).toBe(last);
      expect(buttons[buttons.length - 2]).toBe(deny);
      expect(screen.queryByTestId(right === 'allow' ? 'review' : 'allow')).toBeNull();
    });
  }
});
