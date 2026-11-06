import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { resolvedChangePath, takeFileMentions } from '../src/acp-share.js'

describe('shared ACP paths', () => {
  it('resolves a relative change once and keeps an absolute path', () => {
    expect(resolvedChangePath('/proj', 'src/a.ts')).toBe('/proj/src/a.ts')
    expect(resolvedChangePath('/proj', '/tmp/a.ts')).toBe('/tmp/a.ts')
    expect(resolvedChangePath('/proj', '')).toBe('')
  })

  it('encodes a file mention and removes only that match', async () => {
    const path = '/tmp/my file#.txt'
    const text = `see\n@${path}\n@${path}`
    const { body, mentions } = await takeFileMentions(text, async (p) => p === path)
    expect(mentions.map((m) => m.uri)).toEqual([pathToFileURL(path).href, pathToFileURL(path).href])
    expect(body).toBe('see\n\n')
    expect(mentions[0]!.name).toBe('my file#.txt')
  })
})
