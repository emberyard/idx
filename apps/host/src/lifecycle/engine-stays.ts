import { ENGINE_STAYS } from '@idx/protocol/config-engine';

/** IDX-1838: the app started this engine so that it may outlive the app (Labs `engine.stays`). */
export const engineMayStay = (env: NodeJS.ProcessEnv = process.env): boolean => env[ENGINE_STAYS.env.stays] === '1';

/** What host.json says about it, so the next app knows which build it finds. */
export const engineLockFields = (env: NodeJS.ProcessEnv = process.env, entry: string | undefined = process.argv[1]): { stays?: true; entry?: string } =>
  (engineMayStay(env) && entry ? { stays: true, entry } : {});

/** A path inside this engine's own copy of the app, as the same file in the installed app: a line the person keeps must not name a copy that is removed later. */
export function installedPath(path: string, env: NodeJS.ProcessEnv = process.env): string {
  const copy = env[ENGINE_STAYS.env.copy];
  const bundle = env[ENGINE_STAYS.env.bundle];
  return copy && bundle && path.startsWith(`${copy}/`) ? bundle + path.slice(copy.length) : path;
}
