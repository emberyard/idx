import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Cdp } from './lib.mjs';

class FakeWS extends EventTarget {
  constructor() {
    super();
    this.sent = [];
    this.closed = false;
  }
  send(data) { this.sent.push(String(data)); }
  close() { this.closed = true; }
  frame(data) {
    const ev = new Event('message');
    ev.data = data;
    this.dispatchEvent(ev);
  }
}

test('cdp waits do not leak, ignore a bad frame, and fail when the socket never opens', async (t) => {
  await t.test('a timeout drops the waiter so a late frame cannot settle it', async () => {
    const ws = new FakeWS();
    const cdp = new Cdp(ws);
    cdp.timeoutMs = 20;
    const pending = cdp.send('Runtime.evaluate').then(() => 'ok', (err) => err);
    const err = await pending;
    assert.match(err.message, /timeout Runtime\.evaluate/);
    assert.equal(cdp.wait.size, 0);
    ws.frame(JSON.stringify({ id: 1, result: { value: 1 } }));
    assert.match(err.message, /timeout/);
  });

  await t.test('a malformed frame does not throw out of the listener', () => {
    const ws = new FakeWS();
    const cdp = new Cdp(ws);
    assert.doesNotThrow(() => ws.frame('{'));
    assert.equal(cdp.wait.size, 0);
  });

  await t.test('close rejects a send that is still waiting', async () => {
    const ws = new FakeWS();
    const cdp = new Cdp(ws);
    const pending = cdp.send('Page.captureScreenshot');
    cdp.close();
    await assert.rejects(pending, /cdp closed/);
    assert.equal(cdp.wait.size, 0);
    assert.equal(ws.closed, true);
  });

  await t.test('open fails when the socket never opens', async () => {
    const err = await Cdp.open('ws://127.0.0.1:9/devtools', { timeoutMs: 30, WebSocketImpl: FakeWS }).then(() => 'ok', (e) => e);
    assert.equal(err.fatal, true);
    assert.match(err.message, /cdp open timed out/);
  });
});
