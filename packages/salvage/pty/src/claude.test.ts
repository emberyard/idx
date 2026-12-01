import { describe, expect, it } from 'vitest'
import { buildClaudeLaunchCommand, buildExecLine, shellQuote } from './claude.js'

describe('buildClaudeLaunchCommand env', () => {
  it('puts quoted NAME=value in front of the command and refuses odd names', () => {
    expect(buildClaudeLaunchCommand({ env: { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: '1' }, resumeId: 'abc-1' })).toBe("CLAUDE_CODE_EXPERIMENTAL_CODE_MODE='1' command claude --resume abc-1")
    expect(() => buildClaudeLaunchCommand({ env: { 'a b': '1' } })).toThrow(/unsafe variable/)
  })
})

describe('buildClaudeLaunchCommand', () => {
  it('uses `command claude` so a zsh alias cannot override profile env (Yantra fix)', () => {
    expect(buildClaudeLaunchCommand()).toBe('command claude')
  })
  it('adds --resume <id>', () => {
    expect(buildClaudeLaunchCommand({ resumeId: '81ac8133-50a6-46ee-8cb7-9ee120db94ad' }))
      .toBe('command claude --resume 81ac8133-50a6-46ee-8cb7-9ee120db94ad')
  })
  it('adds --remote-control when asked', () => {
    expect(buildClaudeLaunchCommand({ resumeId: 'abc-1', remoteControl: true })).toBe('command claude --resume abc-1 --remote-control')
  })
  it('IDX-287: --mcp-config takes the shared servers file, quoted', () => {
    expect(buildClaudeLaunchCommand({ resumeId: 'abc-1', mcpConfig: "/d/it's here/idx-mcp.json" })).toBe("command claude --resume abc-1 --mcp-config '/d/it'\\''s here/idx-mcp.json'")
  })
  it('IDX-1566: --chrome only when asked', () => {
    expect(buildClaudeLaunchCommand({ resumeId: 'abc-1' })).toBe('command claude --resume abc-1')
    expect(buildClaudeLaunchCommand({ resumeId: 'abc-1', chrome: false })).toBe('command claude --resume abc-1')
    expect(buildClaudeLaunchCommand({ resumeId: 'abc-1', chrome: true })).toBe('command claude --resume abc-1 --chrome')
  })
  it('refuses shell-unsafe ids', () => {
    expect(() => buildClaudeLaunchCommand({ resumeId: 'a; rm -rf ~' })).toThrow(/unsafe/)
  })
})

describe('buildExecLine', () => {
  it('execs through `command` with single-quoted args', () => {
    expect(buildExecLine('gemini', ['--resume', 'x y'])).toBe("exec command 'gemini' '--resume' 'x y'")
  })
  it('escapes single quotes', () => expect(shellQuote("it's")).toBe("'it'\\''s'"))
  it('strips control bytes before quoting', () => {
    const q = shellQuote('a\x03b c')
    expect(q).toBe("'ab c'")
    expect(q).not.toMatch(/[\u0000-\u001f\u007f]/)
  })
})
