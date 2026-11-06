import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { picturesLeftOut, pickPermissionOption, resolvedChangePath, takeFileMentions, unreadablePictures } from '../src/acp-share.js'

describe('shared ACP paths', () => {
  it('resolves a relative change once and keeps an absolute path', () => {
    expect(resolvedChangePath('/proj', 'src/a.ts')).toBe('/proj/src/a.ts')
    expect(resolvedChangePath('/proj', '/tmp/a.ts')).toBe('/tmp/a.ts')
    expect(resolvedChangePath('/proj', '')).toBe('')
    expect(resolvedChangePath('', 'src/a.ts')).toBe('src/a.ts')
  })

  it('picks an allow whose name says so when the kind is missing', () => {
    const options = [{ optionId: 'y', name: 'Allow this once', kind: 'other' }]
    expect(pickPermissionOption(options, 'allow')?.optionId).toBe('y')
    expect(pickPermissionOption([], 'allow')).toBeUndefined()
    expect(picturesLeftOut('Sample', ['/tmp/shot.png'])).toContain('shot.png')
    expect(picturesLeftOut('Sample', ['/'])).toContain('pictures')
    expect(picturesLeftOut('Sample', ['/a.png', '/b.png'])).toContain('pictures')
    expect(unreadablePictures(['/'])).toContain('a picture')
    expect(unreadablePictures(['/tmp/shot.png'])).toContain('shot.png')
    expect(unreadablePictures(['/a.png', '/b.png'])).toContain('2')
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
