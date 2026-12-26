import { describe, expect, it } from '@jest/globals';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';

describe('Later words on the phone (ticket 1943)', () => {
  it('never call hide-until-it-replies Archive', () => {
    const w = PHONE_WORDS.later;
    expect([w.action, w.back, w.row(2), w.undo, w.failed].join(' ')).not.toMatch(/archiv|snooz|Wake/i);
  });
});
