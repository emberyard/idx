import type { RelayEnv } from './env.js';
import { MAC_ID_RE } from './limits.js';
import { MacRoom } from './room.js';

export { MacRoom };
export type { RelayEnv };

export default {
  async fetch(request: Request, env: RelayEnv): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') {
      return Response.json({ ok: true, service: 'idx-relay' });
    }
    const mac = url.pathname.match(/^\/v1\/(?:mac|dev)\/([^/]+)$/);
    if (!mac) return new Response('not found', { status: 404 });
    const macId = decodeURIComponent(mac[1] ?? '');
    if (!MAC_ID_RE.test(macId)) return new Response('bad mac', { status: 400 });
    const stub = env.MAC_ROOM.get(env.MAC_ROOM.idFromName(macId));
    return stub.fetch(request);
  },
};
