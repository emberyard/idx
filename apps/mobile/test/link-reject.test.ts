import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { Linking } from 'react-native';
import { subscribeLinks } from '../src/links';

describe('launch links', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  it('a rejected initial URL is not an unhandled rejection', async () => {
    const rejected: unknown[] = [];
    const onReject = (reason: unknown) => { rejected.push(reason); };
    process.on('unhandledRejection', onReject);
    jest.spyOn(Linking, 'getInitialURL').mockRejectedValueOnce(new Error('no launch url'));
    jest.spyOn(Linking, 'addEventListener').mockReturnValue({ remove: jest.fn() } as unknown as ReturnType<typeof Linking.addEventListener>);
    const off = subscribeLinks(() => undefined);
    await new Promise<void>((r) => setTimeout(r, 20));
    off();
    process.off('unhandledRejection', onReject);
    expect(rejected).toEqual([]);
  });
});
