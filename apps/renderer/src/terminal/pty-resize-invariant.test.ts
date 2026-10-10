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
})
