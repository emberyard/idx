import { describe, expect, it } from 'vitest'
import { lineCounts } from '../src/codex-map.js'

describe('lineCounts', () => {
  it('counts a line whose text starts with ++ or -- and still skips diff headers', () => {
    expect(lineCounts({ path: 'a.ts', kind: { type: 'update' }, diff: '@@ -1,2 +1,2 @@\n----old\n+++new\n' })).toEqual({ add: 1, del: 1 })
    expect(lineCounts({ path: 'a.ts', kind: { type: 'update' }, diff: '--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n' })).toEqual({ add: 1, del: 1 })
  })
})
