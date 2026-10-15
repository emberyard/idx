// @vitest-environment jsdom
import { Terminal } from '@xterm/xterm'
import { describe, expect, it } from 'vitest'
import { bufferText, findSecrets, lastLinesStart, readLines, selectionText, sizeSummary, stripAnsi, type BufferLike } from './copy-text.js'

/** A buffer from rows; a row starting with "~" continues the row before it (soft-wrapped), the "~" is not text. */
function fake(rows: string[], viewportY = 0): BufferLike {
  const lines = rows.map((r) => ({ isWrapped: r.startsWith('~'), raw: r.startsWith('~') ? r.slice(1) : r }))
  return {
    length: lines.length, viewportY,
    getLine: (y) => { const l = lines[y]; return l ? { isWrapped: l.isWrapped, translateToString: (trim?: boolean) => (trim ? l.raw.replace(/\s+$/, '') : l.raw) } : undefined },
  }
}
const noYield = async (): Promise<void> => {}

describe('IDX-304 stripAnsi', () => {
  it('removes colours, cursor moves, titles and stray controls, keeps box-drawing, tabs and emoji', () => {
    expect(stripAnsi('\u001b[1;31merror\u001b[0m: \u001b[38;5;208mfile\u001b[39m')).toBe('error: file')
    expect(stripAnsi('\u001b[2K\u001b[1Gready\u001b[?25h')).toBe('ready')
    expect(stripAnsi('\u001b]0;title\u0007body\u001b]8;;http://x\u001b\\link')).toBe('bodylink')
    expect(stripAnsi('a\u0000b\u0007c\rd\te')).toBe('abcd\te')
    expect(stripAnsi('┌──┬──┐\n│ a│ b│\n└──┴──┘ ✔ 🙂')).toBe('┌──┬──┐\n│ a│ b│\n└──┴──┘ ✔ 🙂')
  })
})

describe('IDX-304 readLines', () => {
  it('joins soft-wrapped rows back into the line the program printed, keeping the spaces at the wrap', () => {
    const buf = fake(['the quick brown ', '~fox jumps', 'next line', '', 'a', '~b', '~c', '', ''])
    return readLines(buf, 0, buf.length, { yieldFn: noYield }).then((l) => expect(l).toEqual(['the quick brown fox jumps', 'next line', '', 'abc']))
  })
  it('trims trailing spaces of a line that did not wrap, and drops the empty rows under the cursor', async () => {
    const buf = fake(['one   ', 'two', '   ', '', ''])
    expect(await readLines(buf, 0, buf.length, { yieldFn: noYield })).toEqual(['one', 'two'])
  })
  it('strips escape sequences that reached a row', async () => {
    const buf = fake(['\u001b[32mgreen\u001b[0m'])
    expect(await readLines(buf, 0, 1, { yieldFn: noYield })).toEqual(['green'])
  })
  it('starts a line even when the range begins inside a wrapped line', async () => {
    const buf = fake(['abc', '~def', 'ghi'])
    expect(await readLines(buf, 1, 3, { yieldFn: noYield })).toEqual(['def', 'ghi'])
  })
  it('yields to the window between slices', async () => {
    const buf = fake(Array.from({ length: 10_001 }, (_, i) => `row ${i}`))
    let yields = 0
    const out = await readLines(buf, 0, buf.length, { sliceRows: 2000, yieldFn: async () => { yields++ } })
    expect(out.length).toBe(10_001)
    expect(yields).toBe(5)
  })
})

describe('IDX-304 scopes', () => {
  const buf = fake(['a1', '~a2', 'b', 'c1', '~c2', 'd', '', ''], 3)
  it('last N lines count printed lines (a wrapped line is one) from the last non-empty row', async () => {
    expect((await bufferText(buf, { kind: 'lastLines', count: 2 }, { yieldFn: noYield })).text).toBe('c1c2\nd')
    expect((await bufferText(buf, { kind: 'lastLines', count: 3 }, { yieldFn: noYield })).text).toBe('b\nc1c2\nd')
    expect((await bufferText(buf, { kind: 'lastLines', count: 99 }, { yieldFn: noYield })).text).toBe('a1a2\nb\nc1c2\nd')
    expect(lastLinesStart(buf, 1)).toBe(5)
  })
  it('whole scrollback is everything; the visible screen is the viewport rows only', async () => {
    expect((await bufferText(buf, { kind: 'scrollback' }, { yieldFn: noYield })).text).toBe('a1a2\nb\nc1c2\nd')
    const s = await bufferText(buf, { kind: 'screen' }, { yieldFn: noYield, rows: 3 })
    expect(s.text).toBe('c1c2\nd')
    expect(s.lines).toBe(2)
    expect(s.chars).toBe(s.text.length)
  })
})

describe('IDX-304 selection', () => {
  it('normalises line ends, trims each line and the empty tail', () => {
    const c = selectionText('first   \r\nsecond\t \n\n')
    expect(c.text).toBe('first\nsecond')
    expect(c.lines).toBe(2)
  })
  it('an empty selection is empty', () => expect(selectionText('').text).toBe(''))
})

describe('IDX-304 secrets guard', () => {
  it('flags keys and tokens, and nothing in ordinary output', () => {
    expect(findSecrets('key sk-ant-api03-abcdefghijklmnopqrstuvwx')).toContain('anthropic-or-openai-key')
    expect(findSecrets('AKIAIOSFODNN7EXAMPLE')).toContain('aws-access-key')
    expect(findSecrets(`token ghp_${'a'.repeat(36)}`)).toContain('github-token')
    expect(findSecrets('-----BEGIN OPENSSH PRIVATE KEY-----')).toContain('private-key')
    expect(findSecrets('export API_KEY="abcd1234efgh5678"')).toContain('assignment')
    expect(findSecrets('Authorization: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijk')).toContain('json-web-token')
    expect(findSecrets('npm test\n✔ 214 passed in 3.2s\nsk-short\npassword: x')).toEqual([])
  })
})

describe('IDX-304 size summary', () => {
  it('says lines and characters with thousands separators', () => {
    expect(sizeSummary({ text: '', lines: 1204, chars: 58311 })).toBe('1,204 lines · 58,311 characters')
    expect(sizeSummary({ text: '', lines: 1, chars: 3 })).toBe('1 line · 3 characters')
  })
})

/** The real xterm buffer: colours, box-drawing and a line wider than the screen, as a program prints them. */
describe('IDX-304 with a real xterm buffer', () => {
  const write = (t: Terminal, data: string): Promise<void> => new Promise((r) => { t.write(data, r) })

  it('copies plain text: ANSI gone, box-drawing kept, wrapped line re-joined', async () => {
    const t = new Terminal({ cols: 20, rows: 6, scrollback: 100, allowProposedApi: true })
    await write(t, '\u001b[1;32mDone\u001b[0m in 3s\r\n')
    await write(t, '┌──────┬─────┐\r\n│ file │ size│\r\n└──────┴─────┘\r\n')
    await write(t, 'this is one long line that wraps over several rows\r\n')
    await write(t, '\u001b[31mred\u001b[0m end\r\n')
    const c = await bufferText(t.buffer.active, { kind: 'scrollback' }, { yieldFn: noYield, rows: t.rows })
    expect(c.text).toBe(['Done in 3s', '┌──────┬─────┐', '│ file │ size│', '└──────┴─────┘', 'this is one long line that wraps over several rows', 'red end'].join('\n'))
    t.dispose()
  })

  it('reads a 50,000-row buffer in slices without holding the window (each slice well under a frame budget)', async () => {
    const t = new Terminal({ cols: 120, rows: 40, scrollback: 50_000, allowProposedApi: true })
    const rows = 50_000
    let chunk = ''
    for (let i = 0; i < rows; i++) {
      chunk += `\u001b[3${i % 8}mline ${String(i).padStart(5, '0')}\u001b[0m ${'x'.repeat(i % 60)}\r\n`
      if (i % 5000 === 4999) { await write(t, chunk); chunk = '' }
    }
    const b = t.buffer.active
    expect(b.length).toBeGreaterThanOrEqual(rows)
    const slices: number[] = []
    let last = performance.now()
    const c = await bufferText(b, { kind: 'scrollback' }, { sliceRows: 2000, rows: t.rows, yieldFn: async () => { const n = performance.now(); slices.push(n - last); await new Promise((r) => setTimeout(r, 0)); last = performance.now() } })
    slices.push(performance.now() - last)
    expect(c.lines).toBe(rows)
    expect(c.text.startsWith('line 00000\n')).toBe(true)
    expect(c.text.split('\n').at(-1)).toContain(`line ${String(rows - 1).padStart(5, '0')}`)
    expect(c.text).not.toContain('\u001b')
    // The longest stretch of work between two yields: the UI thread is free again within this long.
    const longest = Math.max(...slices)
    console.log(`[50k rows] ${slices.length} slices, longest ${longest.toFixed(1)} ms, total ${slices.reduce((a, b) => a + b, 0).toFixed(0)} ms, ${c.chars} chars`)
    expect(longest).toBeLessThan(120)
    t.dispose()
  }, 60_000)
})
