import { expect, it } from 'vitest';
import { makeMessage, textPart } from '../test/fixtures';
import { queuedCount } from './stopState';

it('counts queued messages from the end and stops at the transcript', () => {
  const older = makeMessage({ role: 'user', parts: [textPart('old')] });
  const q1 = makeMessage({ role: 'user', parts: [textPart('a')], queued: true });
  const q2 = makeMessage({ role: 'user', parts: [textPart('b')], queued: true });
  expect(queuedCount([older, q1, q2], 'claude')).toBe(2);
  expect(queuedCount([q1, older], 'claude')).toBe(1);
  expect(queuedCount([], 'claude')).toBe(0);
});
