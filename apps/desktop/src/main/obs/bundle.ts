import { OBSERVABILITY } from '@idx/protocol/config';
import { redact, scrubConfig } from '@idx/protocol/observability';
import type { MethodName } from '@idx/protocol/schemas';
import type { MainObservability } from './main-obs';
import type { ZipEntry } from '@idx/protocol/zip';

/** One file in the bundle as the Report dialog previews it. */
export interface BundleFile { name: string; bytes: number; preview: string }
export interface BundlePreview { fileName: string; files: BundleFile[]; totalBytes: number }

export interface BundleDeps {
  obs: Pick<MainObservability, 'diagnostics' | 'errors' | 'logTail'>;
  /** A host RPC with a short timeout; a host that is down yields `{ unavailable: message }` in the bundle. */
  host(method: MethodName, params: unknown): Promise<unknown>;
  home: string;
  system: () => Record<string, unknown>;
  now: () => Date;
}


const pad = (n: number): string => String(n).padStart(2, '0');
export function bundleFileName(d: Date): string {
  return `${OBSERVABILITY.bundle.namePrefix}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.zip`;
}

/**
 * IDX-67 Help ▸ Report an Issue…: what goes in the zip. Versions, system info, Diagnostics (main + host), the error
 * records, a month of aggregate metrics, the host settings with secrets removed, the newest part of each log
 * (redacted again) and the user's note. Nothing from chats: no transcripts, prompts, answers or file contents.
 */
export async function buildBundle(d: BundleDeps, note: string): Promise<{ fileName: string; entries: ZipEntry[] }> {
  const when = d.now();
  const ask = async (method: MethodName, params: unknown = {}): Promise<unknown> => {
    try { return await d.host(method, params); } catch (err) { return { unavailable: redact(err instanceof Error ? err.message : String(err), { home: d.home }) }; }
  };
  const [hostInfo, claude, gemini, settings, metrics] = await Promise.all([
    ask('diagnostics.info'), ask('claude.check'), ask('gemini.check'), ask('settings.get'), ask('metrics.week', { days: OBSERVABILITY.bundle.metricsDays }),
  ]);
  const json = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;
  // CLI checks hold paths (redacted to ~) and versions; scrubConfig also drops any secret-named field.
  const main = d.obs.diagnostics();
  const entries: ZipEntry[] = [
    { name: 'README.txt', data: readme(when) },
    { name: 'manifest.json', data: json({ createdAt: when.toISOString(), app: main.app, runtime: main.runtime, host: (hostInfo as { hostVersion?: string }).hostVersion ?? null }) },
    { name: 'system.json', data: json(scrubConfig(d.system(), d.home)) },
    { name: 'diagnostics.json', data: json(scrubConfig({ main: { ...main, errors: undefined }, host: hostInfo, claude, gemini }, d.home)) },
    { name: 'errors.json', data: json(d.obs.errors.list(OBSERVABILITY.errors.maxRecords)) },
    { name: 'metrics.json', data: json(metrics) },
    { name: 'config.json', data: json(scrubConfig(settings, d.home)) },
    { name: 'logs/main.jsonl', data: d.obs.logTail(OBSERVABILITY.log.mainFile) },
    { name: 'logs/host.jsonl', data: d.obs.logTail(OBSERVABILITY.log.hostFile) },
    { name: 'logs/host.log', data: d.obs.logTail(OBSERVABILITY.log.hostRawFile) },
  ];
  const trimmed = note.trim().slice(0, OBSERVABILITY.bundle.noteMaxChars);
  if (trimmed) entries.push({ name: 'what-happened.txt', data: `${redact(trimmed, { home: d.home })}\n` });
  return { fileName: bundleFileName(when), entries };
}

export function previewOf(fileName: string, entries: readonly ZipEntry[]): BundlePreview {
  const files = entries.map((e) => {
    const text = typeof e.data === 'string' ? e.data : e.data.toString('utf8');
    return { name: e.name, bytes: Buffer.byteLength(text), preview: text.length > OBSERVABILITY.bundle.previewChars ? `${text.slice(0, OBSERVABILITY.bundle.previewChars)}\n…` : text };
  });
  return { fileName, files, totalBytes: files.reduce((n, f) => n + f.bytes, 0) };
}

function readme(when: Date): string {
  return [
    'IDX diagnostics bundle',
    `Created ${when.toISOString()}. Nothing was uploaded; this file stays on your Mac until you send it.`,
    '',
    'Contains: versions, system info, Settings > About and updates > Diagnostics, recent error records, a month of usage counts,',
    'settings with secrets removed, and the newest part of the app logs (home folder shown as ~, secrets removed).',
    'Log lines written by earlier versions of the app are left out.',
    'Does not contain: chats, prompts, answers or file contents. Secrets are removed by pattern matching, which is best effort:',
    'look through the files before you send them.',
    '',
  ].join('\n');
}
