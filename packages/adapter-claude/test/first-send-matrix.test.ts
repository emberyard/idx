import { describe, expect, it } from 'vitest';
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

  // FS-10: a picture that is gone by the time of the send (a temporary screenshot cleaned up, a Retry after a restart) makes the whole
  // Claude send throw ENOENT (images.ts readFile), so the text is not sent either and Retry fails the same way. Gemini, Grok and Cursor
  // send the text and add an "unreadable picture" notice instead (acp-driver.ts #promptBlocks).
  it.fails('FS-10: a missing picture does not stop the text from being sent', async () => {
    const t = new FakeTransport(helloTurn());
    const gone = Object.assign(new Error("ENOENT: no such file or directory, open '/tmp/gone.png'"), { code: 'ENOENT' });
    const { driver } = makeDriver(t, { readFile: async () => { throw gone; } });
    await driver.start(startOpts);
    await driver.send({ text: 'look at this', imagePaths: ['/tmp/gone.png'] });
    await driver.stop();
  });
});
