import { describe, expect, it } from 'vitest';
import { TERMINAL_START } from '@idx/protocol/config';
import { waitForNewCursorChat } from '../src/terminal/fresh-terminal-store.js';

describe('waitForNewCursorChat', () => {
  it('sleeps once when the poll and the deadline are the same length', async () => {
    let sleeps = 0;
    const id = await waitForNewCursorChat('/nowhere', [], {
      stillWanted: () => true, pollMs: 100, giveUpMs: 100,
      sleep: async () => { sleeps += 1; },
      env: { [TERMINAL_START.cursorHomeEnv]: '/no/such-cursor-home' },
    });
    expect(id).toBeUndefined();
    expect(sleeps).toBe(1);
  });

  it('does not sleep when the deadline is already zero', async () => {
    let sleeps = 0;
    const id = await waitForNewCursorChat('/nowhere', [], {
      stillWanted: () => true, pollMs: 100, giveUpMs: 0,
      sleep: async () => { sleeps += 1; },
    });
    expect(id).toBeUndefined();
    expect(sleeps).toBe(0);
  });
});
