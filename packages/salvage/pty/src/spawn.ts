import { spawn as ptySpawn } from 'node-pty'

export interface Disposable { dispose(): void }
export interface PtyExit { exitCode: number; signal?: number | undefined }
export interface PtyLike {
  readonly pid: number
  write(data: string): void
  resize(cols: number, rows: number): void
  kill(signal?: string): void
  onData(cb: (data: string) => void): Disposable
  onExit(cb: (e: PtyExit) => void): Disposable
}
export interface SpawnRequest { file: string; args: string[]; cwd: string; cols: number; rows: number; env: Record<string, string> }
export type SpawnFn = (req: SpawnRequest) => PtyLike

/** What a driver (e.g. Gemini) gets back from the host TerminalService. */
export interface TerminalHandle {
  terminalId: string
  write(data: string): void
  kill(): void
  onData(cb: (data: string) => void): () => void
  onInput(cb: (data: string) => void): () => void
  onExit(cb: (e: PtyExit) => void): () => void
}

export const nodePtySpawn: SpawnFn = (req) => {
  const p = ptySpawn(req.file, req.args, { name: 'xterm-256color', cols: req.cols, rows: req.rows, cwd: req.cwd, env: req.env })
  return {
    get pid() { return p.pid },
    write: (d) => p.write(d),
    resize: (c, r) => { try { p.resize(c, r) } catch { /* pty already exited */ } },
    kill: (s) => { try { p.kill(s) } catch { /* already dead */ } },
    onData: (cb) => p.onData(cb),
    onExit: (cb) => p.onExit(({ exitCode, signal }) => cb(signal === undefined ? { exitCode } : { exitCode, signal })),
  }
}
