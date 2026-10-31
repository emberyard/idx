import { describe, expect, it } from 'vitest'
import { AcpClosedError, AcpConnection, realAcpSpawn } from './connection.js'

/**
 * IDX-552 fault injection for the shared ACP client (Cursor and Gemini use it; Grok has its own copy, tested in the host suite):
 * a REAL child process misbehaving on the wire. Every case must end with the pending request settled (never a hang), a plain
 * reason, and the process gone or killable.
 */
function spawnNode(script: string) {
  return realAcpSpawn(process.execPath, ['-e', script], { cwd: process.cwd(), env: { PATH: process.env.PATH ?? '' } })
}
const noop = { request: async () => null, notification: () => undefined, exit: () => undefined }
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

describe('AcpConnection against a misbehaving process', () => {
  it('exits 0 after printing garbage: the pending request fails with the exit named, the garbage is kept as junk, framesSeen stays 0', async () => {
    const exits: Array<number | null> = []
    const c = new AcpConnection(spawnNode(`process.stdout.write('not json\\n{broken\\nsegfault\\n', () => process.exit(0))`), { ...noop, exit: (x) => { exits.push(x.code) } }, 'fake agent')
    await expect(c.request('initialize', {}, 5000)).rejects.toMatchObject({ name: 'AcpClosedError', message: 'fake agent exited (code 0)' })
    expect(exits).toEqual([0])
    expect(c.framesSeen).toBe(0)
    expect(c.junkLines).toEqual(['not json', '{broken', 'segfault'])
  })

  it('exits in the middle of a stream: updates before the exit were delivered, then the request is rejected, once', async () => {
    const notes: string[] = []
    const script = `process.stdin.once('data', () => { process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'session/update',params:{n:1}})+'\\n{"jsonrpc":"2.0","meth', () => process.exit(7)) })`
    const c = new AcpConnection(spawnNode(script), { ...noop, notification: (m) => { notes.push(m) } }, 'fake agent')
    await expect(c.request('session/prompt', {}, 5000)).rejects.toThrow('fake agent exited (code 7)')
    expect(notes).toEqual(['session/update'])
    await expect(c.request('again', {})).rejects.toBeInstanceOf(AcpClosedError)
  })

  it('hangs: the request fails at its deadline as a time-out (agent alive), and kill() ends the process', async () => {
    const c = new AcpConnection(spawnNode('setInterval(() => {}, 1000)'), noop, 'fake agent')
    const err = await c.request('initialize', {}, 150).catch((e: unknown) => e) as AcpClosedError
    expect(err.timedOut).toBe(true)
    expect(err.message).toBe('fake agent did not answer initialize within 150 ms')
    c.kill('SIGKILL')
    await c.exited
    expect(c.closed).toBe(true)
  })

  it('sends a 5 MB line of junk and a 5 MB valid frame: the junk is truncated in memory, the frame arrives whole', async () => {
    const big = 5_000_000
    const script = `
      const out = (s) => process.stdout.write(s + '\\n');
      out('J'.repeat(${big}));
      out(JSON.stringify({jsonrpc:'2.0',method:'session/update',params:{text:'x'.repeat(${big})}}));
      process.stdin.once('data', (d) => { const id = JSON.parse(String(d)).id; out(JSON.stringify({jsonrpc:'2.0',id,result:{ok:true}})); });`
    const sizes: number[] = []
    const c = new AcpConnection(spawnNode(script), { ...noop, notification: (_m, p) => { sizes.push(String((p as { text: string }).text).length) } }, 'fake agent')
    await expect(c.request('initialize', {}, 20_000)).resolves.toEqual({ ok: true })
    expect(sizes).toEqual([big])
    expect(c.junkLines).toHaveLength(1)
    expect(c.junkLines[0]!.length).toBeLessThanOrEqual(300)
    c.kill()
    await c.exited
  })

  it('a frame with the wrong shape (result without id, id of a request nobody sent, a number as the whole line) is ignored, not fatal', async () => {
    const script = `
      const out = (o) => process.stdout.write((typeof o === 'string' ? o : JSON.stringify(o)) + '\\n');
      process.stdin.once('data', (d) => { const id = JSON.parse(String(d)).id;
        out('{"result": 5}'); out({jsonrpc:'2.0',id:999,result:1}); out('42'); out('{"jsonrpc":"2.0","method":7}');
        out({jsonrpc:'2.0',id,result:'fine'}); });`
    const c = new AcpConnection(spawnNode(script), noop, 'fake agent')
    await expect(c.request('initialize', {}, 5000)).resolves.toBe('fine')
    c.kill()
    await c.exited
  })

  it('kill() reaches the whole process group, not only the child', async () => {
    const script = `
      const { spawn } = require('node:child_process');
      const g = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
      process.stdout.write(JSON.stringify({jsonrpc:'2.0',method:'grandchild',params:{pid:g.pid}})+'\\n');
      setInterval(() => {}, 1000);`
    let grand = 0
    const c = new AcpConnection(spawnNode(script), { ...noop, notification: (_m, p) => { grand = (p as { pid: number }).pid } }, 'fake agent')
    for (let i = 0; i < 200 && grand === 0; i++) await new Promise((r) => setTimeout(r, 25))
    expect(grand).toBeGreaterThan(0)
    expect(alive(grand)).toBe(true)
    c.kill('SIGKILL')
    await c.exited
    for (let i = 0; i < 100 && alive(grand); i++) await new Promise((r) => setTimeout(r, 25))
    expect(alive(grand)).toBe(false)
  })
})
