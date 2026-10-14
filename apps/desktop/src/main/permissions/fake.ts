import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { PERMISSIONS, type PermissionStatus } from '@idx/protocol/config';
import type { PermissionState } from '../../shared/bridge';

/** What the Settings page uses: the real `PermissionBackend` or this fake. */
export interface PermissionApi {
  list(): Promise<PermissionState[]>;
  grant(id: string): Promise<PermissionState>;
  openPane(id: string): Promise<boolean>;
}

interface FakeFile { status?: Record<string, PermissionStatus>; grantResults?: Record<string, PermissionStatus> }

/**
 * IDX-209 test backend (live checks only: main builds it when IDX_PERMISSIONS_FAKE names a file AND the build is the dev
 * flavour). Statuses come from the file, re-read on every call so a test can "revoke" one; `grant` applies
 * `grantResults[id]` (default granted) to the file's status and records the call; `openPane` records the URL and opens nothing.
 * Calls go to `<file>.calls` as JSON lines. No macOS API is touched, so no real question can appear.
 */
export function fakePermissions(file: string): PermissionApi {
  const read = (): FakeFile => { try { return JSON.parse(readFileSync(file, 'utf8')) as FakeFile; } catch { return {}; } };
  const record = (call: Record<string, unknown>): void => { appendFileSync(`${file}.calls`, JSON.stringify(call) + '\n'); };
  const state = (id: string, f: FakeFile): PermissionState => ({ id, status: f.status?.[id] ?? 'not-asked' });
  return {
    list: async () => { const f = read(); return PERMISSIONS.defs.map((d) => state(d.id, f)); },
    grant: async (id) => {
      record({ call: 'grant', id });
      const f = read();
      const next = f.grantResults?.[id] ?? 'granted';
      try { writeFileSync(file, JSON.stringify({ ...f, status: { ...f.status, [id]: next } })); } catch { /* a test file */ }
      return { id, status: next };
    },
    openPane: async (id) => {
      const d = PERMISSIONS.defs.find((x) => x.id === id);
      record({ call: 'openPane', id, url: d?.pane ? PERMISSIONS.panes[d.pane] : null });
      return d?.pane != null;
    },
  };
}
