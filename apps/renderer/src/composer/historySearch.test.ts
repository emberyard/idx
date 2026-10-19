import { expect, it } from 'vitest';
import { promptLabel, searchPrompts } from './historySearch';

const prompts = ['refactor the loader', 'run the tests\nand show failures', 'write the docs for the parser', 'check the build', 'Run the build again'];
it('ticket 352: hits come newest first; every word must match; case does not matter; an empty query lists the newest', () => {
  expect(searchPrompts(prompts, 'build').map((h) => h.text)).toEqual(['Run the build again', 'check the build']);
  expect(searchPrompts(prompts, 'RUN build').map((h) => h.index)).toEqual([4]);
  expect(searchPrompts(prompts, '').map((h) => h.index)).toEqual([4, 3, 2, 1, 0]);
  expect(searchPrompts(prompts, '', 2).map((h) => h.index)).toEqual([4, 3]);
  expect(searchPrompts(prompts, 'zzz')).toEqual([]);
});
it('a multi-line prompt shows its first line and how many more', () => {
  expect(promptLabel('run the tests\nand show failures')).toEqual({ label: 'run the tests', more: 1 });
  expect(promptLabel('one line')).toEqual({ label: 'one line', more: 0 });
});
