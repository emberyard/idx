// IDX-868: the small Daytona REST client behind `pnpm check:remote`, `remote:box`, `remote:sweep` and `remote:snapshot`.
// Plain fetch, no SDK dependency. API shapes were read from https://www.daytona.io/docs/openapi.json and toolbox-openapi.json
// on 2026-11-04 (control plane: /sandbox, /snapshots, /organizations/{org}/usage; toolbox: {toolboxProxyUrl}/{sandboxId}/...).
// The API key lives only in memory here. Every error message passes through `scrub` so a key can never reach a log or the ledger.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Replace every occurrence of each secret in `text` with a marker. */
export function scrub(text, secrets) {
  let out = String(text ?? '');
  for (const s of secrets) if (s && s.length >= 8) out = out.split(s).join('[secret]');
  return out;
}

export class DaytonaError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export function createClient({ apiKey, apiUrl, organizationId, target, fetchImpl = fetch }) {
  const secrets = [apiKey];
  const base = apiUrl.replace(/\/+$/, '');
  const headers = (extra = {}) => ({
    Authorization: `Bearer ${apiKey}`,
    ...(organizationId ? { 'X-Daytona-Organization-ID': organizationId } : {}),
    ...extra,
  });

  async function call(method, url, { body, raw, timeoutMs = 120_000, okStatuses = [] } = {}) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        method,
        headers: headers(raw ? { 'Content-Type': 'application/octet-stream' } : body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
        signal: ctl.signal,
      });
      const text = await res.text();
      if (!res.ok && !okStatuses.includes(res.status)) {
        throw new DaytonaError(scrub(`${method} ${url.replace(base, '')} -> ${res.status} ${text.slice(0, 400)}`, secrets), res.status);
      }
      if (!text) return { status: res.status, data: null };
      try { return { status: res.status, data: JSON.parse(text) }; } catch { return { status: res.status, data: text }; }
    } catch (e) {
      if (e instanceof DaytonaError) throw e;
      throw new DaytonaError(scrub(`${method} ${url.replace(base, '')} failed: ${e?.name === 'AbortError' ? `timed out after ${timeoutMs / 1000}s` : e?.message}`, secrets), 0);
    } finally {
      clearTimeout(timer);
    }
  }
  const api = (method, path, opts) => call(method, `${base}${path}`, opts).then((r) => r.data);

  const toolboxBase = new Map();
  async function toolbox(sb, method, path, opts) {
    let tb = toolboxBase.get(sb.id) ?? sb.toolboxProxyUrl;
    if (!tb) tb = (await api('GET', `/sandbox/${sb.id}/toolbox-proxy-url`)).url;
    toolboxBase.set(sb.id, tb);
    return call(method, `${tb.replace(/\/+$/, '')}/${sb.id}${path}`, opts).then((r) => r.data);
  }

  return {
    secrets,
    target,
    /** POST /sandbox. Returns the sandbox once it is `started` (or throws with its error reason). */
    async createSandbox(spec, { waitMs = 600_000 } = {}) {
      const sb = await api('POST', '/sandbox', { body: { target, ...spec }, timeoutMs: 120_000 });
      return this.waitState(sb.id, ['started'], waitMs, sb);
    },
    async waitState(id, states, waitMs, first) {
      const until = Date.now() + waitMs;
      let sb = first;
      for (;;) {
        if (sb && states.includes(String(sb.state))) return sb;
        if (sb && ['error', 'build_failed', 'destroyed'].includes(String(sb.state))) {
          throw new DaytonaError(scrub(`sandbox ${id} is ${sb.state}: ${sb.errorReason ?? 'no reason given'}`, secrets), 0);
        }
        if (Date.now() > until) throw new DaytonaError(`sandbox ${id} did not reach ${states.join('/')} in ${waitMs / 1000}s (last state ${sb?.state})`, 0);
        await sleep(1000);
        sb = await api('GET', `/sandbox/${id}`);
      }
    },
    getSandbox: (id) => api('GET', `/sandbox/${encodeURIComponent(id)}`),
    /** Lists sandboxes, following the cursor. `labels` is matched server side. */
    async listSandboxes(labels) {
      const out = [];
      let cursor;
      for (let page = 0; page < 50; page++) {
        const q = new URLSearchParams({ limit: '100' });
        if (labels) q.set('labels', JSON.stringify(labels));
        if (cursor) q.set('cursor', cursor);
        const r = await api('GET', `/sandbox?${q}`);
        const items = Array.isArray(r) ? r : r?.items ?? [];
        out.push(...items);
        cursor = Array.isArray(r) ? null : r?.nextCursor;
        if (!cursor || !items.length) break;
      }
      return out;
    },
    /** DELETE /sandbox/{id}. A 404 counts as already gone. */
    async deleteSandbox(id) {
      const r = await call('DELETE', `${base}/sandbox/${encodeURIComponent(id)}`, { okStatuses: [404], timeoutMs: 60_000 });
      return r.status === 404 ? 'gone' : 'deleted';
    },
    stopSandbox: (id) => api('POST', `/sandbox/${id}/stop`, { timeoutMs: 120_000 }),
    setLabels: (id, labels) => api('PUT', `/sandbox/${id}/labels`, { body: { labels } }),
    usage: () => api('GET', `/organizations/${organizationId}/usage`),
    // Snapshots: a stopped container sandbox can be captured as a cold (filesystem) snapshot.
    snapshotFromSandbox: (id, name) => api('POST', `/sandbox/${id}/snapshot`, { body: { name, includeMemory: false }, timeoutMs: 120_000 }),
    async listSnapshots(name) {
      const q = new URLSearchParams({ limit: '100' });
      if (name) q.set('name', name);
      const r = await api('GET', `/snapshots?${q}`);
      return Array.isArray(r) ? r : r?.items ?? [];
    },
    getSnapshot: (id) => api('GET', `/snapshots/${encodeURIComponent(id)}`),
    createSnapshot: (spec) => api('POST', '/snapshots', { body: spec, timeoutMs: 120_000 }),
    deleteSnapshot: (id) => call('DELETE', `${base}/snapshots/${encodeURIComponent(id)}`, { okStatuses: [404] }).then((r) => r.status),

    /** A port-bound, expiring, revocable URL that needs no headers (docs: daytona.io/docs/en/preview). */
    signedPreviewUrl: (id, port, expiresInSeconds) => api('GET', `/sandbox/${id}/ports/${port}/signed-preview-url?expiresInSeconds=${expiresInSeconds}`),
    expireSignedPreviewUrl: (id, port, token) => api('POST', `/sandbox/${id}/ports/${port}/signed-preview-url/${token}/expire`),
    // Toolbox (inside a sandbox).
    exec: (sb, command, { cwd, env, timeoutSec = 120 } = {}) =>
      toolbox(sb, 'POST', '/process/execute', { body: { command, cwd, envs: env, timeout: timeoutSec }, timeoutMs: (timeoutSec + 30) * 1000 }),
    createSession: (sb, sessionId) => toolbox(sb, 'POST', '/process/session', { body: { sessionId } }),
    sessionExec: (sb, sessionId, command) => toolbox(sb, 'POST', `/process/session/${sessionId}/exec`, { body: { command, runAsync: true, async: true } }),
    sessionCommand: (sb, sessionId, cmdId) => toolbox(sb, 'GET', `/process/session/${sessionId}/command/${cmdId}`),
    upload: (sb, path, bytes) => toolbox(sb, 'POST', `/files/upload-v2?path=${encodeURIComponent(path)}`, { raw: bytes, timeoutMs: 600_000 }),
    async download(sb, path) {
      let tb = toolboxBase.get(sb.id) ?? sb.toolboxProxyUrl;
      if (!tb) tb = (await api('GET', `/sandbox/${sb.id}/toolbox-proxy-url`)).url;
      const res = await fetchImpl(`${tb.replace(/\/+$/, '')}/${sb.id}/files/download?path=${encodeURIComponent(path)}`, { headers: headers() });
      if (!res.ok) throw new DaytonaError(`download ${path} -> ${res.status}`, res.status);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}
