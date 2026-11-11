import type { MacRoom } from './room.js';

export interface RelayEnv {
  MAC_ROOM: DurableObjectNamespace<MacRoom>;
}

declare global {
  namespace Cloudflare {
    interface Env {
      MAC_ROOM: DurableObjectNamespace<MacRoom>;
    }
  }
}
