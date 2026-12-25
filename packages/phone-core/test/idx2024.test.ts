import { describe, expect, it } from 'vitest';
import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import { allowWordFor, outcomeTitle, saysScope } from '../src/request-words.ts';
import { fitColumns } from '../src/table-fit.ts';

const T = APPROVAL_CARD.copy.titles;

describe('ticket 2024: what a request says it will do', () => {
  it('names every step when there are few and all are known', () => {
    const title = outcomeTitle('git reset --hard origin/main && rm -rf ./build ./dist && git clean -fdx', null, null);
    expect(title).not.toContain('more step');
    expect(title.toLowerCase()).toContain('throw away changes');
    expect(title.toLowerCase()).toContain('delete build folders');
    expect(title.toLowerCase()).toContain('delete untracked files');
  });
  it('keeps the Mac’s words when a step is unknown or there are too many', () => {
    expect(outcomeTitle('git push && frobnicate --all', null, null)).toContain('more step');
    expect(outcomeTitle('git add . && git commit -m x && git push && pnpm publish', null, null)).toContain('more step');
  });
  it('words Allow by the outcome only for one known thing', () => {
    expect(allowWordFor(T.gitPush)).toBe('Allow push');
    expect(allowWordFor(T.inPlace(T.tests, 'site'), 'site')).toBe('Allow tests');
    expect(allowWordFor(T.andMore(T.gitPush, 1))).toBe('Allow');
    expect(allowWordFor('Something of the agent’s own')).toBe('Allow');
  });
  it('says how long "Always allow" lasts once', () => {
    const chat = APPROVAL_CARD.copy.alwaysHintChat;
    expect(saysScope({ label: APPROVAL_CARD.copy.alwaysExact, hint: chat })).toBe(true);
    expect(saysScope({ label: 'Always allow git push', hint: chat })).toBe(false);
  });
});

describe('ticket 2024: a table is never cut', () => {
  const col = (longest: number, word: number) => ({ longest, word });
  it('wraps to the room, else stacks', () => {
    const w = fitColumns([col(10, 8), col(60, 9), col(8, 8)], 360, 24)!;
    expect(w.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(360);
    expect(fitColumns(Array.from({ length: 8 }, () => col(9, 5)), 360, 24)).toBeNull();
  });
});
