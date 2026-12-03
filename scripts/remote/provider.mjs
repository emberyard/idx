// IDX-1623: one place that turns "--provider ovh|daytona" (or IDX_REMOTE_PROVIDER, or `provider` in the config) into a client.
// Daytona stays the default. An OVH failure BEFORE any step ran (no key, no quota after the queue wait, create failed) falls back to Daytona.
import { NoKeyError, resolveCredentials, resolveOvhCredentials } from './credentials.mjs';
import { createClient } from './daytona.mjs';
import { createOvhClient } from './ovh.mjs';

export const PROVIDERS = ['daytona', 'ovh'];

export function chooseProvider(arg, cfg) {
  const p = arg ?? cfg.provider ?? 'daytona';
  if (!PROVIDERS.includes(p)) throw new Error(`--provider must be ${PROVIDERS.join(' or ')}, got ${p}`);
  return p;
}

/** Returns { provider, creds, client }. Throws NoKeyError when that provider has no credentials here. */
export function openProvider(cfg, provider, { log } = {}) {
  if (provider === 'ovh') {
    const c = resolveOvhCredentials(cfg);
    const client = createOvhClient({ appKey: c.applicationKey, appSecret: c.applicationSecret, consumerKey: c.consumerKey, apiBase: c.apiBase, projectId: c.projectId, cfg, log });
    return { provider, creds: c, client };
  }
  const creds = resolveCredentials(cfg);
  return { provider, creds, client: createClient({ ...creds, target: cfg.target }) };
}

export { NoKeyError };
