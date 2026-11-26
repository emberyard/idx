import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { TOOLBOX } from '@idx/protocol/config-toolbox';
import { redact } from '@idx/protocol/toolbox';

export interface UpstreamTool { name: string; description: string; readOnly: boolean }
export interface SpawnSpec { id: string; command: string; args: string[]; env: Record<string, string>; secrets: string[] }

interface Pending { resolve: (value: unknown) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
interface Live {
  child: ChildProcessWithoutNullStreams;
  pending: Map<number, Pending>;
  buf: Buffer;
  next: number;
  stderr: string;
  dead: boolean;
  secrets: string[];
}

/** One short-lived process per tool server. Started on the first list or call, closed after it sits idle. */
export class UpstreamPool {
  private live = new Map<string, Live>();
  private idle: ReturnType<typeof setTimeout> | null = null;

  constructor(private timeoutMs: number = TOOLBOX.probeTimeoutMs, private idleMs: number = TOOLBOX.idleMs) {}

  async list(spec: SpawnSpec): Promise<UpstreamTool[]> {
    const live = await this.open(spec);
    const result = await this.request(live, 'tools/list', {}) as { tools?: Array<{ name?: string; description?: string; annotations?: { readOnlyHint?: boolean } }> };
    const tools = Array.isArray(result?.tools) ? result.tools : [];
    return tools.filter((t) => typeof t.name === 'string').map((t) => ({
      name: t.name as string,
      description: typeof t.description === 'string' ? t.description : '',
      readOnly: t.annotations?.readOnlyHint === true,
    }));
  }

  async call(spec: SpawnSpec, name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
    const live = await this.open(spec);
    const result = await this.request(live, 'tools/call', { name, arguments: args }) as { content?: Array<{ text?: string }>; isError?: boolean };
    const text = (result?.content ?? []).map((c) => (typeof c.text === 'string' ? c.text : '')).join('\n').trim();
    return { text, isError: result?.isError === true };
  }

  stop(): void {
    if (this.idle) clearTimeout(this.idle);
    for (const live of this.live.values()) this.kill(live, TOOLBOX.copy.stopped(''));
    this.live.clear();
  }

  private async open(spec: SpawnSpec): Promise<Live> {
    const key = `${spec.id}\0${spec.command}\0${spec.args.join('\0')}`;
    const cur = this.live.get(key);
    if (cur && !cur.dead && cur.child.exitCode === null) return cur;
    if (cur) this.kill(cur, TOOLBOX.copy.stopped(''));
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(spec.command, spec.args, {
        env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...spec.env },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      throw new Error(this.fail(err, spec));
    }
    const live: Live = { child, pending: new Map(), buf: Buffer.alloc(0), next: 1, stderr: '', dead: false, secrets: spec.secrets };
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { live.stderr = (live.stderr + chunk).slice(-800); });
    child.stdout.on('data', (chunk: Buffer) => this.onData(live, chunk));
    child.on('error', (err: NodeJS.ErrnoException) => this.kill(live, err.code === 'ENOENT' ? TOOLBOX.copy.programMissing(spec.command) : this.fail(err, spec)));
    child.on('exit', () => { if (!live.dead) this.kill(live, TOOLBOX.copy.stopped(redact(live.stderr, live.secrets))); });
    // IDX-1420: a server that closed its input (or exited) makes the next write fail with EPIPE on stdin. Unhandled, that error is thrown
    // out of the host; handled, the server is stopped like any other end and the waiting request gets the plain reason.
    child.stdin.on('error', () => { if (!live.dead) this.kill(live, TOOLBOX.copy.stopped(redact(live.stderr, live.secrets))); });
    this.live.set(key, live);
    try {
      await this.request(live, 'initialize', {
        protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'toolbox', version: '1' },
      });
      this.send(live, { jsonrpc: '2.0', method: 'notifications/initialized', params: {} });
    } catch (err) {
      this.live.delete(key);
      this.kill(live, err instanceof Error ? err.message : TOOLBOX.copy.badProtocol);
      throw err;
    }
    this.armIdle();
    return live;
  }

  private request(live: Live, method: string, params: unknown): Promise<unknown> {
    if (live.dead) return Promise.reject(new Error(TOOLBOX.copy.stopped(redact(live.stderr, live.secrets))));
    const id = live.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        live.pending.delete(id);
        reject(new Error(TOOLBOX.copy.timedOut));
      }, this.timeoutMs);
      live.pending.set(id, { resolve, reject, timer });
      this.send(live, { jsonrpc: '2.0', id, method, params });
      this.armIdle();
    });
  }

  private send(live: Live, msg: unknown): void {
    live.child.stdin.write(`${JSON.stringify(msg)}\n`);
  }

  private onData(live: Live, chunk: Buffer): void {
    live.buf = Buffer.concat([live.buf, chunk]);
    let nl = live.buf.indexOf(0x0a);
    while (nl >= 0) {
      const line = live.buf.slice(0, nl).toString('utf8').replace(/\r$/, '');
      live.buf = live.buf.slice(nl + 1);
      if (line.trim() !== '') this.onMessage(live, line);
      nl = live.buf.indexOf(0x0a);
    }
  }

  private onMessage(live: Live, body: string): void {
    let msg: { id?: number; result?: unknown; error?: { message?: string } };
    try { msg = JSON.parse(body) as typeof msg; } catch { return; }
    if (typeof msg.id !== 'number') return;
    const pending = live.pending.get(msg.id);
    if (!pending) return;
    live.pending.delete(msg.id);
    clearTimeout(pending.timer);
    if (msg.error) pending.reject(new Error(redact(msg.error.message || TOOLBOX.copy.badProtocol, live.secrets)));
    else pending.resolve(msg.result);
  }

  private kill(live: Live, why: string): void {
    if (live.dead) return;
    live.dead = true;
    for (const [id, pending] of live.pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error(why));
      live.pending.delete(id);
    }
    try { live.child.kill('SIGTERM'); } catch { /* already gone */ }
  }

  private fail(err: unknown, spec: SpawnSpec): string {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';
    if (code === 'ENOENT') return TOOLBOX.copy.programMissing(spec.command);
    const message = err instanceof Error ? err.message : String(err);
    return redact(message, spec.secrets) || TOOLBOX.copy.badProtocol;
  }

  private armIdle(): void {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      for (const [key, live] of this.live) {
        if (live.pending.size > 0) continue;
        this.kill(live, TOOLBOX.copy.stopped(''));
        this.live.delete(key);
      }
    }, this.idleMs);
    this.idle.unref?.();
  }
}
