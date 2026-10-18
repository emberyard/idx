import { describe, expect, it } from 'vitest'
import { findFilePaths } from './file-links.js'

describe('IDX-317 findFilePaths', () => {
  const find = (s: string) => findFilePaths(s).map((h) => [s.slice(h.start, h.end), h.path, h.line, h.col])
  it('finds src/a.ts:12:5, a.ts(3,4), absolute paths and bare names with a line', () => {
    expect(find('error at src/app/App.tsx:42:7 failed')).toEqual([['src/app/App.tsx:42:7', 'src/app/App.tsx', 42, 7]])
    expect(find('foo.ts(3,4): error TS2322')).toEqual([['foo.ts(3,4)', 'foo.ts', 3, 4]])
    expect(find('see /Users/r/proj/README.md.')).toEqual([['/Users/r/proj/README', '/Users/r/proj/README', undefined, undefined]].slice(0, 0).concat([['/Users/r/proj/README.md', '/Users/r/proj/README.md', undefined, undefined]]))
    expect(find('index.ts:9: warning')).toEqual([['index.ts:9', 'index.ts', 9, undefined]])
    expect(find('./scripts/run.sh and ../x/y.py:1')).toEqual([['./scripts/run.sh', './scripts/run.sh', undefined, undefined], ['../x/y.py:1', '../x/y.py', 1, undefined]])
  })
  it('leaves URLs, versions and unknown extensions alone', () => {
    expect(find('https://example.com/a/b.html and v1.2.3 and file.unknownext')).toEqual([])
    expect(find('3.14 and 1.0.0')).toEqual([])
  })
  it('a trailing comma or full stop is not part of the path', () => {
    expect(find('edited src/x.ts, then src/y.ts.')).toEqual([['src/x.ts', 'src/x.ts', undefined, undefined], ['src/y.ts', 'src/y.ts', undefined, undefined]])
  })
})
