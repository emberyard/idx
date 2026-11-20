#!/usr/bin/env node
// IDX-1164 K5: serves ONE scene id to the fixture-only shots build (EXPO_PUBLIC_PHONE_SHOTS=1) on 127.0.0.1:8765, so a Maestro flow can drive that scene by testID.
//   node apps/mobile/scripts/maestro/scene-server.mjs chat-medium &   then   maestro test apps/mobile/scripts/maestro/k5-kit.yaml
// Scene ids are the keys of SCENES in src/shots.tsx. Stop it (kill the process) when the flow is done.
import { createServer } from 'node:http';

let id = process.argv[2] ?? 'inbox';
let n = 1;
const port = Number(process.env.EXPO_PUBLIC_SHOT_PORT ?? 8765);
let acked = null;
// Text the app measured as cut on the current scene (reported by the shots build; see src/truncation.ts).
let truncated = [];
createServer((req, res) => {
  const u = new URL(req.url ?? '/', 'http://x');
  if (u.pathname === '/scene' && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try { id = JSON.parse(Buffer.concat(chunks).toString() || '{}').id || id; } catch { /* keep the current scene */ }
      n += 1;
      acked = null;
      truncated = [];
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ id, n }));
    });
    return;
  }
  if (u.pathname === '/scene') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ id, n })); return; }
  if (u.pathname === '/ack') { acked = u.searchParams.get('id'); res.end('ok'); return; }
  if (u.pathname === '/truncated') { const text = u.searchParams.get('text') ?? ''; if (text && !truncated.includes(text)) truncated.push(text); res.end('ok'); return; }
  if (u.pathname === '/status') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ id, n, acked, truncated })); return; }
  res.statusCode = 404; res.end();
}).listen(port, '127.0.0.1', () => console.log(`scene ${id} on 127.0.0.1:${port}`));
