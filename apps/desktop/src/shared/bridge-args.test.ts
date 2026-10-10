import { describe, expect, it } from 'vitest';
import { encodeBridgeArgs, parseBridgeArgs } from './bridge-args';

describe('bridge args', () => {
  it('round-trips through argv and carries no host secrets', () => {
    const encoded = encodeBridgeArgs({ windowId: 'w-1' });
    expect(encoded).toEqual(['--idx-window-id=w-1']);
    expect(parseBridgeArgs(['/electron', '--type=renderer', ...encoded])).toEqual({ windowId: 'w-1' });
  });
  it.each([[[]], [['--idx-window-id=']], [['--other=1']]])('rejects %j', (argv) => {
    expect(parseBridgeArgs(argv)).toBeNull();
  });
});
