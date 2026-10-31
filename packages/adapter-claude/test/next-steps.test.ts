import { describe, expect, it } from 'vitest';
import { TranscriptMapper } from '../src/mapper.js';
import { buildQueryOptions } from '../src/options.js';
import { FakeTransport, until, type Fixture } from './fake-transport.js';
import { assistant, emit, init, promptSuggestion, replay, result } from './fixtures/builders.js';
import { makeDriver, startOpts } from './driver-harness.js';

/** IDX-401 / IDX-241: the SDK's `prompt_suggestion` becomes a driver `suggestions` event, only when the chat asked for it. */
const turn = (suggestion: string): Fixture => ({ name: 'suggestion-turn', sdkVersion: '0.3.302', steps: [
  { kind: 'awaitInput' }, emit(init()), emit(replay('hi')),
  emit(assistant('msg_1', { type: 'text', text: 'Done.' })), emit(result()), emit(promptSuggestion(suggestion)), { kind: 'awaitInput' },
] });

describe('next-step chips: Claude adapter', () => {
  it('the mapper turns a prompt_suggestion into one trimmed suggestion event, and ignores an empty one', () => {
    const m = new TranscriptMapper('idx-s1', () => 1);
    expect(m.handle(promptSuggestion('  run the tests  '))).toEqual([{ kind: 'suggestion', text: 'run the tests' }]);
    expect(m.handle(promptSuggestion('   '))).toEqual([]);
  });

  it('the option is set only when asked for (default: absent, so the CLI makes no extra call)', () => {
    const base = { cwd: '/tmp', claudeExecutable: 'claude', baseEnv: {}, profileEnv: {}, mode: 'ask' as const, canUseTool: async () => ({ behavior: 'deny' as const, message: '' }) };
    expect(buildQueryOptions({ ...base, promptSuggestions: true }).promptSuggestions).toBe(true);
    expect('promptSuggestions' in buildQueryOptions({ ...base, promptSuggestions: false })).toBe(false);
    expect('promptSuggestions' in buildQueryOptions(base)).toBe(false);
  });

  it('with the switch on at chat start the suggestion after the result reaches the host as a driver event', async () => {
    const t = new FakeTransport(turn('add a test for the edge case'));
    const { driver, seen } = makeDriver(t, { promptSuggestions: () => true });
    await driver.start(startOpts);
    expect(t.last.options.promptSuggestions).toBe(true);
    await driver.send({ text: 'hi' });
    await until(() => seen.suggestions.length > 0, 'suggestion');
    expect(seen.suggestions).toEqual([['add a test for the edge case']]);
    await driver.stop();
  });

  it('with the switch off nothing is asked for and nothing arrives (the fake CLI, like the real one, sends none)', async () => {
    const t = new FakeTransport(turn('never shown'));
    const { driver, seen } = makeDriver(t, { promptSuggestions: () => false });
    await driver.start(startOpts);
    expect('promptSuggestions' in t.last.options).toBe(false);
    await driver.send({ text: 'hi' });
    await until(() => seen.statuses.some((s) => s.status === 'done'), 'turn done');
    expect(seen.suggestions).toEqual([]);
    await driver.stop();
  });
});
