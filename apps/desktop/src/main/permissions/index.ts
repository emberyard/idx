import { join } from 'node:path';
import { PermissionBackend } from './backend';
import { electronProbes } from './electron-probes';
import { fakePermissions, type PermissionApi } from './fake';

export type { PermissionApi };

/** IDX-209: the real backend, or (dev flavour only, IDX_PERMISSIONS_FAKE=<file>) the recording fake for live checks. */
export function createPermissions(e: Omit<Parameters<typeof electronProbes>[0], 'memoryFile'> & { flavor: string; env: Readonly<Record<string, string | undefined>>; userData: string }): PermissionApi {
  const fake = e.env.IDX_PERMISSIONS_FAKE;
  if (fake && e.flavor === 'dev') return fakePermissions(fake);
  return new PermissionBackend(electronProbes({ ...e, memoryFile: join(e.userData, 'permissions.json') }));
}
