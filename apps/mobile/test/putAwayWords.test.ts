import { describe, expect, it } from '@jest/globals';
import { PUT_AWAY } from '@idx/protocol/config';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';

describe('put-away words on the phone (IDX-1828 N10)', () => {
  it('are the desktop PUT_AWAY words, with no Later / snoozed / Wake', () => {
    expect(PHONE_WORDS.putAway.action).toBe(PUT_AWAY.copy.menu);
    expect(PHONE_WORDS.putAway.back).toBe(PUT_AWAY.copy.back);
    expect(PHONE_WORDS.putAway.row(3)).toBe(PUT_AWAY.copy.row(3));
    const all = [PHONE_WORDS.putAway.action, PHONE_WORDS.putAway.back, PHONE_WORDS.putAway.row(2), PHONE_WORDS.putAway.state, PHONE_WORDS.putAway.undo, PHONE_WORDS.putAway.failed].join(' ');
    expect(all).not.toMatch(/Later|snooz|Wake/i);
  });
});
