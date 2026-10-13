import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/** The SDKs whose versions Settings ▸ Diagnostics shows: package name → which workspace package depends on it. */
const SDKS: ReadonlyArray<[label: string, pkg: string, via: string]> = [
  ['claude-agent-sdk', '@anthropic-ai/claude-agent-sdk', '@idx/adapter-claude'],
];

let cached: Record<string, string> | null = null;

/** Installed SDK versions, read from their package.json (walks up from the resolved entry; exports maps hide it). */
export function sdkVersions(): Record<string, string> {
  if (cached) return cached;
  const out: Record<string, string> = {};
  const req = createRequire(import.meta.url);
  for (const [label, pkg, via] of SDKS) {
    try {
      const viaReq = createRequire(req.resolve(via));
      let dir = dirname(viaReq.resolve(pkg));
      for (let i = 0; i < 8; i++) {
        const pj = join(dir, 'package.json');
        if (existsSync(pj)) {
          const j = JSON.parse(readFileSync(pj, 'utf8')) as { name?: string; version?: string };
          if (j.name === pkg && j.version) { out[label] = j.version; break; }
        }
        dir = dirname(dir);
      }
    } catch { /* not installed */ }
  }
  cached = out;
  return out;
}
