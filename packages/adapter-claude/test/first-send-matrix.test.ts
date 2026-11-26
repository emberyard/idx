import { describe, expect, it } from 'vitest';
import { unreadablePictures } from '@idx/protocol';
import { FakeTransport, until } from './fake-transport.js';
import { helloTurn } from './fixtures/scenarios.js';
import { makeDriver, startOpts } from './driver-harness.js';

/** IDX-1520: first-send matrix, Claude driver layer (fake SDK transport only). */
describe('IDX-1520 Claude driver: a long first message and a first message with context', () => {
  for (const n of [1, 3999, 4001, 20_000, 200_000]) {
    it(`${n} characters reach the SDK whole; the chat row shows only what was typed`, async () => {
      const t = new FakeTransport(helloTurn());
      const { driver, seen } = makeDriver(t);
      await driver.start(startOpts);
      const text = 'x'.repeat(n);
      await driver.send({ text, context: 'hidden rules' });
      await until(() => t.last.inputs.length > 0, 'input pushed');
      expect(t.last.inputs[0]!.message.content).toBe(`hidden rules\n\n${text}`);
      expect(seen.messages[0]!.parts).toEqual([{ type: 'text', text }]);
      await driver.stop();
    });
  }

  // FS-10 was: a picture that was gone by the time of the send (a temporary screenshot cleaned up, a Retry after a restart) made the whole
  // Claude send throw ENOENT, so the text was not sent and Retry failed the same way. Now it matches Gemini, Grok and Cursor: the text
  // goes, the picture is left out, and the message carries the same "could not read" notice.
  it('FS-10: a missing picture does not stop the text from being sent; the message says so', async () => {
    const t = new FakeTransport(helloTurn());
    const gone = Object.assign(new Error("ENOENT: no such file or directory, open '/tmp/gone.png'"), { code: 'ENOENT' });
    const { driver, seen } = makeDriver(t, { readFile: async () => { throw gone; } });
    await driver.start(startOpts);
    await driver.send({ text: 'look at this', imagePaths: ['/tmp/gone.png'] });
    await until(() => t.last.inputs.length > 0, 'input pushed');
    expect(t.last.inputs[0]!.message.content).toBe('look at this');
    const parts = seen.messages[0]!.parts;
    expect(parts).toContainEqual({ type: 'text', text: 'look at this' });
    expect(parts).toContainEqual(expect.objectContaining({ type: 'notice', title: unreadablePictures(['/tmp/gone.png']) }));
    await driver.stop();
  });

  it('FS-10: only a missing picture and no text: refused with the picture named, nothing empty is pushed', async () => {
    const t = new FakeTransport(helloTurn());
    const { driver } = makeDriver(t, { readFile: async () => { throw new Error('ENOENT'); } });
    await driver.start(startOpts);
    await expect(driver.send({ text: '', imagePaths: ['/tmp/gone.png'] })).rejects.toThrow(unreadablePictures(['/tmp/gone.png']));
    expect(t.last.inputs).toHaveLength(0);
    await driver.stop();
  });
});
