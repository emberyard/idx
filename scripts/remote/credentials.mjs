// IDX-868: where the Daytona API key comes from, at run time only. Order: DAYTONA_API_KEY in the environment, then the
// `keyCommand` from the user config (an argv list, run without a shell; it prints the key, or JSON with api_key / api_url /
// organization_id). The key is checked by LENGTH, never by truthiness, and is never printed, logged or written anywhere.
import { execFileSync } from 'node:child_process';

export const MIN_KEY_LENGTH = 20;

export class NoKeyError extends Error {}

export const NO_KEY_HELP = [
  'Remote runs are not set up on this machine: no Daytona API key was found.',
  'Either export DAYTONA_API_KEY (and DAYTONA_ORGANIZATION_ID if your key needs it), or name a command that prints it in the',
  'remote config file, for example {"keyCommand": ["op", "read", "op://vault/daytona/api_key"]}.',
  'Nothing was created and nothing was charged. Run the same checks locally with: pnpm check:pr',
].join('\n');

/** Pure: turn the output of a key command into fields. Accepts a bare key or a JSON object. */
export function parseKeyOutput(text) {
  const t = String(text ?? '').trim();
  if (t.startsWith('{')) {
    const j = JSON.parse(t);
    return { apiKey: j.api_key ?? j.apiKey ?? '', apiUrl: j.api_url ?? j.apiUrl, organizationId: j.organization_id ?? j.organizationId };
  }
  return { apiKey: t };
}

export function resolveCredentials(cfg, { env = process.env, run = execFileSync } = {}) {
  let creds = { apiKey: env.DAYTONA_API_KEY ?? '', organizationId: env.DAYTONA_ORGANIZATION_ID, apiUrl: env.DAYTONA_API_URL };
  let source = 'DAYTONA_API_KEY';
  if (creds.apiKey.length < MIN_KEY_LENGTH && Array.isArray(cfg.keyCommand) && cfg.keyCommand.length) {
    source = 'keyCommand';
    let out = '';
    try {
      out = run(cfg.keyCommand[0], cfg.keyCommand.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, maxBuffer: 1 << 20 });
    } catch (e) {
      // The command's stderr can be shown (it never holds the key), the stdout is not.
      throw new NoKeyError(`The key command failed (exit ${e.status ?? '?'}): ${String(e.stderr ?? '').trim().slice(0, 200)}\n${NO_KEY_HELP}`);
    }
    try { creds = { ...creds, ...stripEmpty(parseKeyOutput(out)) }; } catch { throw new NoKeyError(`The key command printed something that is neither a key nor JSON.\n${NO_KEY_HELP}`); }
  }
  const len = (creds.apiKey ?? '').length;
  if (len < MIN_KEY_LENGTH) throw new NoKeyError(len ? `The Daytona key from ${source} is too short (${len} characters) to be real.\n${NO_KEY_HELP}` : NO_KEY_HELP);
  return { apiKey: creds.apiKey, organizationId: creds.organizationId || undefined, apiUrl: creds.apiUrl || cfg.apiUrl, source };
}

function stripEmpty(o) {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));
}

export const NO_OVH_KEY_HELP = [
  'OVH is not set up on this machine: no OVH API credentials were found.',
  'Either export OVH_APPLICATION_KEY, OVH_APPLICATION_SECRET, OVH_CONSUMER_KEY and OVH_PROJECT_ID (and OVH_API_BASE if the account is not on the default endpoint),',
  'or name a command in the remote config file (key "ovhKeyCommand", an argv list) that prints JSON with application_key, application_secret, consumer_key, project_id and optionally api_base.',
  'Nothing was created and nothing was charged.',
].join('\n');

/** OVH credentials, same rules as the Daytona key: environment first, then the command; every field checked by LENGTH. */
export function resolveOvhCredentials(cfg, { env = process.env, run = execFileSync } = {}) {
  let c = { applicationKey: env.OVH_APPLICATION_KEY ?? '', applicationSecret: env.OVH_APPLICATION_SECRET ?? '', consumerKey: env.OVH_CONSUMER_KEY ?? '', projectId: env.OVH_PROJECT_ID ?? '', apiBase: env.OVH_API_BASE ?? '' };
  let source = 'OVH_* environment';
  const complete = () => c.applicationKey.length >= 8 && c.applicationSecret.length >= 16 && c.consumerKey.length >= 16 && c.projectId.length >= 16;
  if (!complete() && Array.isArray(cfg.ovhKeyCommand) && cfg.ovhKeyCommand.length) {
    source = 'ovhKeyCommand';
    let out = '';
    try {
      out = run(cfg.ovhKeyCommand[0], cfg.ovhKeyCommand.slice(1), { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, maxBuffer: 1 << 20 });
    } catch (e) {
      throw new NoKeyError(`The OVH key command failed (exit ${e.status ?? '?'}): ${String(e.stderr ?? '').trim().slice(0, 200)}\n${NO_OVH_KEY_HELP}`);
    }
    try {
      const j = JSON.parse(String(out).trim());
      c = { ...c, ...stripEmpty({ applicationKey: j.application_key, applicationSecret: j.application_secret, consumerKey: j.consumer_key, projectId: j.project_id, apiBase: j.api_base }) };
    } catch { throw new NoKeyError(`The OVH key command printed something that is not JSON.\n${NO_OVH_KEY_HELP}`); }
  }
  if (!complete()) {
    const lens = `application_key ${c.applicationKey.length}, application_secret ${c.applicationSecret.length}, consumer_key ${c.consumerKey.length}, project_id ${c.projectId.length} characters`;
    throw new NoKeyError(`The OVH credentials from ${source} are missing or too short (${lens}).\n${NO_OVH_KEY_HELP}`);
  }
  return { ...c, apiBase: c.apiBase || cfg.ovh.apiBase, source };
}
