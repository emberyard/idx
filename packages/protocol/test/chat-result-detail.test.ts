import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '../src/config.js';
import { ChatResultDetail } from '../src/schemas/recap.js';

const detail = (item: string) => ({ happened: [item], why: [], notDone: [], question: null, checks: [] });

describe('chat result detail length', () => {
  it('accepts an item at the stated cap and refuses one character past it', () => {
    const n = PHONE_REMOTE.results.detail.itemChars;
    expect(ChatResultDetail.safeParse(detail('a'.repeat(n))).success).toBe(true);
    expect(ChatResultDetail.safeParse(detail('a'.repeat(n + 1))).success).toBe(false);
  });
});
