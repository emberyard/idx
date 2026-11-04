import { describe, expect, it } from '@jest/globals';
import { keepStreaming } from '../src/store';

// IDX-942: half-streamed text never outlives its reply.
describe('keepStreaming', () => {
  it('keeps text still being written while the chat works', () => {
    expect(keepStreaming({ m1: 'Hal' }, [{ id: 'm0' }], 'working')).toEqual({ m1: 'Hal' });
  });
  it('drops text whose message has arrived (the reply finished while the phone was away)', () => {
    expect(keepStreaming({ m1: 'Hal', m2: 'Wor' }, [{ id: 'm1' }], 'working')).toEqual({ m2: 'Wor' });
  });
  it('drops everything once the chat stopped working', () => {
    expect(keepStreaming({ m1: 'Hal' }, [], 'idle')).toEqual({});
    expect(keepStreaming({ m1: 'Hal' }, [], undefined)).toEqual({});
  });
});
