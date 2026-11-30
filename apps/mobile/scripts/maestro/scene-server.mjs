#!/usr/bin/env node
// Serves the scene id to the fixture-only shots build (EXPO_PUBLIC_PHONE_SHOTS=1) on 127.0.0.1, so a Maestro flow or the shots script can drive a scene.
//   node apps/mobile/scripts/maestro/scene-server.mjs chat-medium &   then   maestro test apps/mobile/scripts/maestro/k5-kit.yaml
// Scene ids are the keys of SCENES in src/shots.tsx. Stop it (kill the process) when the flow is done.
// The port is EXPO_PUBLIC_SHOT_PORT (default 8765). Port 0 picks a free one and prints it as `port <n>`.
// GET /set?id=<scene> switches scene (n goes up, the app redraws), GET /ack?id=<scene:n> is the app saying the scene has been drawn,
// GET /fail?id=<scene:n>&why=<text> is the app refusing a scene, GET /status shows where it stands.
import { createServer } from 'node:http';

let id = process.argv[2] ?? 'inbox';
let n = 1;
let acked = null;
let failed = null;
// Text the app measured as cut on the current scene (shots build only; see src/truncation.ts).
let truncated = [];
// IDX-1343: layout numbers the app measured on the current scene (points), by name.
let measures = {};
let perf = [];
// IDX-1354: the app's measured layout (boxes, safe-area insets, rule findings) for the current scene, asked for with /layout-req.
let layoutReq = 0;
let layout = null;
const port = Number(process.env.EXPO_PUBLIC_SHOT_PORT ?? 8765);
const server = createServer((req, res) => {
  const u = new URL(req.url ?? '/', 'http://x');
  const json = (body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
  if (u.pathname === '/scene') return json({ id, n, layout: layoutReq });
  if (u.pathname === '/layout-req') { layoutReq += 1; layout = null; return json({ layout: layoutReq }); }
  if (u.pathname === '/layout' && req.method === 'POST') {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { try { layout = { req: Number(u.searchParams.get('req')), ...JSON.parse(body) }; } catch { layout = { req: Number(u.searchParams.get('req')), error: 'bad json' }; } res.end('ok'); });
    return undefined;
  }
  if (u.pathname === '/set') { id = u.searchParams.get('id') ?? id; n += 1; acked = null; failed = null; truncated = []; measures = {}; layout = null; return json({ id, n }); }
  // Frame samples from the pictures build's probe (one per second); /perf-read returns them and starts a new list.
  if (u.pathname === '/perf') { perf.push({ frames: Number(u.searchParams.get('frames')), ms: Number(u.searchParams.get('ms')), long: Number(u.searchParams.get('long')), max: Number(u.searchParams.get('max')), screen: Number(u.searchParams.get('screen') ?? 0), rows: Number(u.searchParams.get('rows') ?? 0), prose: Number(u.searchParams.get('prose') ?? 0) }); res.end('ok'); return undefined; }
  if (u.pathname === '/perf-read') { const out = perf; perf = []; return json(out); }
  if (u.pathname === '/ack') { acked = u.searchParams.get('id'); res.end('ok'); return undefined; }
  if (u.pathname === '/fail') { failed = { id: u.searchParams.get('id'), why: u.searchParams.get('why') ?? '' }; res.end('ok'); return undefined; }
  if (u.pathname === '/truncated') {
    const text = u.searchParams.get('text') ?? '';
    // cut=0: a later layout drew the whole text, so it is no longer cut.
    if (u.searchParams.get('cut') === '0') truncated = truncated.filter((t) => t !== text);
    else if (text && !truncated.includes(text)) truncated.push(text);
    res.end('ok');
    return undefined;
  }
  if (u.pathname === '/measure') { const name = u.searchParams.get('name'); const pt = Number(u.searchParams.get('pt')); if (name && Number.isFinite(pt)) measures[name] = pt; res.end('ok'); return undefined; }
  if (u.pathname === '/status') return json({ id, n, acked, failed, truncated, measures, layout });
  res.statusCode = 404; res.end();
  return undefined;
});
server.on('error', (e) => { console.error(`scene server cannot listen on ${port}: ${e.message}`); process.exit(1); });
server.listen(port, '127.0.0.1', () => console.log(`port ${server.address().port}\nscene ${id} on 127.0.0.1:${server.address().port}`));
