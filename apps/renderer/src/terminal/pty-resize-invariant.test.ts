import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// Regression guard for Yantra's root-cause terminal bug (known-bugs.md, 2026-08-25): four of seven
// fit() paths resized xterm without telling the PTY, so TUIs drew for a stale width.
const HERE = dirname(fileURLToPath(import.meta.url))
const SRC = join(HERE, '..')
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n)
  return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) ? [p] : []
})
const code = (p: string) => readFileSync(p, 'utf8').split('\n').map((l, i) => [l, i] as const).filter(([l]) => !/^\s*(\/\/|\*|\/\*)/.test(l))
const REGISTRY = join(HERE, 'terminal-registry.ts')

describe('PTY-resize invariant', () => {
  it('fit() is called only in terminal-registry.ts, inside fitAndSync, followed by #syncPtySize', () => {
    const hits = files(SRC).flatMap((f) => code(f).filter(([l]) => /\bfit\.fit\(\)|\.fit\(\)/.test(l)).map(([, i]) => [f, i] as const))
    expect(hits.map(([f]) => relative(SRC, f))).toEqual(['terminal/terminal-registry.ts'])
    const lines = readFileSync(REGISTRY, 'utf8').split('\n')
    const [, idx] = hits[0] ?? ['', -1]
    const enclosing = lines.slice(0, idx + 1).reverse().find((l) => /^\s{2}(#?\w+)\(.*\).*\{\s*$/.test(l))
    expect(enclosing).toMatch(/fitAndSync\(/)
    expect(lines.slice(idx, idx + 3).join('\n')).toContain('#syncPtySize(')
  })
  it('the PTY is resized from exactly one place, inside #syncPtySize', () => {
    const hits = files(SRC).flatMap((f) => code(f).filter(([l]) => /transport\.resize\(|'terminal\.resize'/.test(l)).map(([, i]) => [f, i] as const))
    const inRegistry = hits.filter(([f]) => f === REGISTRY)
    const elsewhere = hits.filter(([f]) => f !== REGISTRY).map(([f]) => relative(SRC, f))
    expect(elsewhere).toEqual(['terminal/transport.ts']) // the wire adapter itself
    expect(inRegistry).toHaveLength(1)
    const lines = readFileSync(REGISTRY, 'utf8').split('\n')
    const [, idx] = inRegistry[0] ?? ['', -1]
    const enclosing = lines.slice(0, idx + 1).reverse().find((l) => /^\s{2}(#?\w+)\(.*\).*\{\s*$/.test(l))
    expect(enclosing).toMatch(/#syncPtySize\(/)
  })

  // Stricter (multi-window counter-example, 2026-10-11): a per-window "last sent" cache let a refit skip the PTY after
  // another window had resized it. The ONLY skip allowed is "local size already equals the HOST-KNOWN size", and the
  // host-known size must be fed by the host's terminal.resized broadcast.
  const methodBody = (name: string): string[] => {
    const lines = readFileSync(REGISTRY, 'utf8').split('\n')
    const start = lines.findIndex((l) => new RegExp(`^\\s{2}${name.replace(/[#()]/g, '\\$&')}\\(`).test(l))
    expect(start, `${name} not found`).toBeGreaterThanOrEqual(0)
    let depth = 0
    const body: string[] = []
    for (const l of lines.slice(start)) {
      body.push(l)
      depth += (l.match(/\{/g) ?? []).length - (l.match(/\}/g) ?? []).length
      if (depth === 0 && body.length > 1) break
    }
    return body
  }

  it('#syncPtySize skips only when not ready or when the local size equals the host-known size', () => {
    const body = methodBody('#syncPtySize').filter((l) => !/^\s*(\/\/|\*)/.test(l))
    const returns = body.filter((l) => /\breturn\b/.test(l))
    expect(returns).toHaveLength(2)
    expect(returns[0]).toMatch(/if \(!e\.ready\) return/)
    expect(returns[1]).toMatch(/e\.hostSize/)
    expect(returns[1]).toMatch(/e\.hostSize\.cols === cols/)
    expect(returns[1]).toMatch(/e\.hostSize\.rows === rows/)
    // IDX-181: only an explicit Redraw terminal (`nudge`) goes through a narrower size first; the target is always cols x rows.
    expect(returns[1]).toMatch(/^\s*if \(!nudge && e\.hostSize/)
    // ticket 733: the narrow size goes alone; #widthBack sends the real width later, through this same method (hostSize is then the narrow one).
    expect(body.join('\n')).toMatch(/const c = narrow \? cols - 1 : cols[\s\S]*this\.#deps\.transport\.resize\(e\.id, c, rows\)/)
    expect(methodBody('#widthBack').join('\n')).toMatch(/this\.#syncPtySize\(e\)/)
  })

  it('the host-known size is updated from every terminal.resized broadcast and from the open result; no per-window cache exists', () => {
    const src = readFileSync(REGISTRY, 'utf8')
    expect(src).not.toMatch(/lastSent/)
    expect(src).toMatch(/ev\.type === 'resized'\) \{ e\.hostSize = \{ cols: ev\.cols, rows: ev\.rows \}/)
    expect(src).toMatch(/e\.hostSize = \{ cols: res\.cols, rows: res\.rows \}/)
    const transport = readFileSync(join(HERE, 'transport.ts'), 'utf8')
    expect(transport).toMatch(/client\.on\('terminal\.resized'/)
  })

  it('every refit path goes through fitAndSync (views never call fit or resize directly)', () => {
    const views = files(SRC).filter((f) => /\.tsx$/.test(f))
    for (const f of views) {
      const src = code(f).map(([l]) => l).join('\n')
      expect(src, relative(SRC, f)).not.toMatch(/\.fit\(\)|transport\.resize|'terminal\.resize'/)
    }
    const view = readFileSync(join(HERE, 'TerminalView.tsx'), 'utf8')
    expect(view).toMatch(/registry\.fitAndSync\(terminalId\)/)
  })
})
