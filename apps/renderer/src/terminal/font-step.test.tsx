import { beforeEach, describe, expect, it } from 'vitest'
import { TERMINAL } from '@idx/protocol/config'
import { usePrefs } from '../theme/prefs'
import { stepTerminalFont } from './TerminalCopyKeys.js'

describe('IDX-320 stepTerminalFont', () => {
  beforeEach(() => usePrefs.getState().update({ terminalFontStep: 0 }))
  it('steps one at a time, stops at the limits, and 0 goes back to the design size', () => {
    stepTerminalFont(1); stepTerminalFont(1)
    expect(usePrefs.getState().terminalFontStep).toBe(2)
    stepTerminalFont(0)
    expect(usePrefs.getState().terminalFontStep).toBe(0)
    for (let i = 0; i < 40; i++) stepTerminalFont(-1)
    expect(usePrefs.getState().terminalFontStep).toBe(TERMINAL.fontStepMin)
    for (let i = 0; i < 60; i++) stepTerminalFont(1)
    expect(usePrefs.getState().terminalFontStep).toBe(TERMINAL.fontStepMax)
  })
})
