/**
 * Local end-to-end check against `wrangler dev` (Miniflare).
 * No Cloudflare account. CLOUDFLARE_CF_FETCH_ENABLED=0 stops the cf.json fetch.
 * Docs: https://developers.cloudflare.com/workers/local-development/
 *       https://developers.cloudflare.com/workers/testing/miniflare/
 */

import { spawn } from 'node:child_process';
import net from 'node:net';
import { randomBytes } from 'node:crypto';

const PORT = 8799;
const MAC = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const TOKEN = 'phone-token-local-e2e-32bytes';

function b64e(bytes) {
  return Buffer.from(bytes).toString('base64').replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function b64d(s) {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return new Uint8Array(Buffer.from(s.replaceAll('-', '+').replaceAll('_', '/') + pad, 'base64'));
}

async function sha256Hex(text) {
  const dig = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(dig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sign(priv, bytes) {
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'Ed25519' }, priv, bytes));
  return b64e(sig);
}

function macAuthMessage(nonce, macId) {
  const id = new TextEncoder().encode(macId);
  const out = new Uint8Array(nonce.length + id.length);
  out.set(nonce, 0);
  out.set(id, nonce.length);
  return out;
}

function controlMessage(input) {
  const text = ['idx-relay-control-v1', input.op, input.deviceId, input.tokenHash, input.macId, String(input.ts), input.nonce].join('\n');
  return new TextEncoder().encode(text);
}

function browserSocket(url) {
  const ws = new WebSocket(url);
  const queue = [];
  const waiters = [];
  const push = (text) => {
    const waiter = waiters.shift();
    if (waiter) waiter(text);
    else queue.push(text);
  };
  ws.addEventListener('message', (ev) => push(String(ev.data)));
  ws.addEventListener('close', () => push(JSON.stringify({ closed: true })));
  return new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve({
      refused: false,
      send(text) { ws.send(text); },
      next() {
        if (queue.length) return Promise.resolve(queue.shift());
        return new Promise((done) => waiters.push(done));
      },
      close() { ws.close(); },
    }), { once: true });
    ws.addEventListener('error', () => reject(new Error(`socket error ${url}`)), { once: true });
  });
}

function connectWs(path, headers = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(PORT, '127.0.0.1');
    const key = randomBytes(16).toString('base64');
    let buf = Buffer.alloc(0);
    let up = false;
    const queue = [];
    const waiters = [];
    const push = (text) => {
      const waiter = waiters.shift();
      if (waiter) waiter(text);
      else queue.push(text);
    };
    const fail = (err) => reject(err);
    socket.on('error', fail);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!up) {
        const split = buf.indexOf('\r\n\r\n');
        if (split < 0) return;
        const head = buf.subarray(0, split).toString('utf8');
        buf = buf.subarray(split + 4);
        up = true;
        if (!head.startsWith('HTTP/1.1 101')) {
          socket.end();
          resolve({ refused: true, status: head.split('\r\n')[0], next: async () => null, send() {}, close() {} });
          return;
        }
      }
      while (buf.length >= 2) {
        const len0 = buf[1] & 0x7f;
        let offset = 2;
        let len = len0;
        if (len0 === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len0 === 127) return;
        if (buf.length < offset + len) return;
        const payload = buf.subarray(offset, offset + len);
        buf = buf.subarray(offset + len);
        const opcode = buf.length >= 0 ? (chunk[0] ?? 0) : 0;
        void opcode;
        const op = (payload.length >= 0) && ((buf && false));
        void op;
        const frameOp = payload; // replaced below
        void frameOp;
        push(payload.toString('utf8'));
      }
    });
    // The opcode lives on the first header byte, which the loop above drops.
    // Re-parse properly by replacing the data handler after a correct implementation.
    socket.removeAllListeners('data');
    buf = Buffer.alloc(0);
    up = false;
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!up) {
        const split = buf.indexOf('\r\n\r\n');
        if (split < 0) return;
        const head = buf.subarray(0, split).toString('utf8');
        buf = buf.subarray(split + 4);
        up = true;
        if (!head.startsWith('HTTP/1.1 101')) {
          socket.end();
          resolve({ refused: true, status: head.split('\r\n')[0], next: async () => null, send() {}, close() { socket.end(); } });
          return;
        }
        resolve(api);
      }
      while (buf.length >= 2) {
        const op = buf[0] & 0x0f;
        const len0 = buf[1] & 0x7f;
        let offset = 2;
        let len = len0;
        if (len0 === 126) {
          if (buf.length < 4) return;
          len = buf.readUInt16BE(2);
          offset = 4;
        } else if (len0 === 127) {
          fail(new Error('frame too large'));
          return;
        }
        if (buf.length < offset + len) return;
        const payload = buf.subarray(offset, offset + len);
        buf = buf.subarray(offset + len);
        if (op === 0x1) push(payload.toString('utf8'));
        if (op === 0x8) push(JSON.stringify({ closed: true }));
      }
    });
    const extra = Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n');
    const req = [
      `GET ${path} HTTP/1.1`,
      `Host: 127.0.0.1:${PORT}`,
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Key: ${key}`,
      'Sec-WebSocket-Version: 13',
      extra,
      '',
      '',
    ].filter((line) => line !== undefined).join('\r\n');
    socket.write(req);
    const api = {
      refused: false,
      status: '101',
      send(text) {
        const data = Buffer.from(text);
        const mask = randomBytes(4);
        let header;
        if (data.length < 126) header = Buffer.from([0x81, 0x80 | data.length]);
        else {
          header = Buffer.alloc(4);
          header[0] = 0x81;
          header[1] = 0x80 | 126;
          header.writeUInt16BE(data.length, 2);
        }
        const masked = Buffer.alloc(data.length);
        for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
        socket.write(Buffer.concat([header, mask, masked]));
      },
      next() {
        if (queue.length) return Promise.resolve(queue.shift());
        return new Promise((resolveNext) => waiters.push(resolveNext));
      },
      close() { socket.end(); },
    };
  });
}

async function main() {
  const child = spawn('pnpm', ['exec', 'wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--local'], {
    cwd: new URL('..', import.meta.url).pathname,
    env: { ...process.env, CLOUDFLARE_CF_FETCH_ENABLED: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  let log = '';
  const kill = () => {
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ }
  };
  child.stdout.on('data', (c) => { log += c; });
  child.stderr.on('data', (c) => { log += c; });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`wrangler dev did not listen\n${log}`)), 90_000);
      const watch = () => {
        if (log.includes('Ready on')) {
          clearTimeout(timer);
          resolve();
        }
      };
      child.stdout.on('data', watch);
      child.stderr.on('data', watch);
      child.on('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`wrangler dev exited ${code}\n${log}`));
      });
    });

    const health = await fetch(`http://127.0.0.1:${PORT}/health`);
    if (health.status !== 200) throw new Error(`health ${health.status}`);

    const pending = await browserSocket(`ws://127.0.0.1:${PORT}/v1/dev/${MAC}`);
    pending.send(JSON.stringify({ type: 'frame', to: 'mac', body: 'before-auth' }));
    const early = JSON.parse(await pending.next());
    if (early.reason !== 'auth-shape') throw new Error(`unauthed frame ${JSON.stringify(early)}`);
    pending.close();

    const kp = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    const pub = b64e(raw);
    const mac = await browserSocket(`ws://127.0.0.1:${PORT}/v1/mac/${MAC}`);
    const challenge = JSON.parse(await mac.next());
    if (challenge.type !== 'challenge') throw new Error(`no challenge ${challenge.type}`);
    const sig = await sign(kp.privateKey, macAuthMessage(b64d(challenge.nonce), MAC));
    mac.send(JSON.stringify({ type: 'auth', pub, sig }));
    const authed = JSON.parse(await mac.next());
    if (authed.type !== 'authed') throw new Error(`mac auth ${JSON.stringify(authed)} after ${JSON.stringify(challenge)}\n${log.slice(-2000)}`);

    const tokenHash = await sha256Hex(TOKEN);
    const ts = Date.now();
    const nonce = b64e(randomBytes(16));
    const controlSig = await sign(kp.privateKey, controlMessage({
      op: 'add', deviceId: 'phone', tokenHash, macId: MAC, ts, nonce,
    }));
    mac.send(JSON.stringify({ type: 'control', op: 'add', deviceId: 'phone', tokenHash, ts, nonce, sig: controlSig }));
    const added = JSON.parse(await mac.next());
    if (added.type !== 'ok') throw new Error(`add ${added.type} ${added.reason ?? ''}`);

    const phone = await connectWs(`/v1/dev/${MAC}`, { Authorization: `Bearer ${TOKEN}` });
    if (phone.refused) throw new Error(`phone refused ${phone.status}`);
    const hello = JSON.parse(await phone.next());
    if (hello.type !== 'authed') throw new Error(`phone ${hello.type}`);

    const browser = await browserSocket(`ws://127.0.0.1:${PORT}/v1/dev/${MAC}`);
    const browserNonce = b64e(randomBytes(16));
    browser.send(JSON.stringify({ type: 'auth', token: TOKEN, nonce: browserNonce }));
    const browserHello = JSON.parse(await browser.next());
    if (browserHello.type !== 'authed') throw new Error(`browser auth ${JSON.stringify(browserHello)}`);
    const replay = await browserSocket(`ws://127.0.0.1:${PORT}/v1/dev/${MAC}`);
    replay.send(JSON.stringify({ type: 'auth', token: TOKEN, nonce: browserNonce }));
    const replayed = JSON.parse(await replay.next());
    if (replayed.reason !== 'auth-replay' && replayed.closed !== true) throw new Error(`replay ${JSON.stringify(replayed)}`);
    replay.close();
    phone.send(JSON.stringify({ type: 'frame', to: 'mac', body: 'b3BhcXVlLWZyYW1l' }));
    const frame = JSON.parse(await mac.next());
    if (frame.body !== 'b3BhcXVlLWZyYW1l' || frame.to !== undefined && frame.from !== 'phone') {
      if (frame.body !== 'b3BhcXVlLWZyYW1l') throw new Error(`frame ${JSON.stringify(frame)}`);
    }
    console.log('local e2e: mac and phone exchanged one frame through wrangler dev');
    mac.close();
    phone.close();
    browser.close();
  } finally {
    kill();
    await new Promise((resolve) => {
      if (child.exitCode !== null) resolve();
      else child.on('exit', resolve);
    });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
