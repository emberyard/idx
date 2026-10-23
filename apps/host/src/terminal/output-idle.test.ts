import { afterEach, describe, expect, it, vi } from 'vitest'
import { TERMINAL_ACTIVITY } from '@idx/protocol/config'
import { OutputIdle, type ActivityKind } from './output-idle.js'

afterEach(() => { vi.useRealTimers() })

/** ticket 476: a quiet screen that looks like an approval prompt needs you; any other quiet screen is a finished turn. */
describe('OutputIdle: working / done / needs', () => {
  const run = (screen: string) => {
    vi.useFakeTimers()
    const seen: ActivityKind[] = []
    const idle = new OutputIdle((_id, k) => { seen.push(k) })
    idle.input('t', 'do it\r')
    idle.output('t', TERMINAL_ACTIVITY.startBytes + 1, screen)
    vi.advanceTimersByTime(TERMINAL_ACTIVITY.idleMs + 10)
    return { seen, idle }
  }
  it('answer then quiet = working then done', () => {
    expect(run('Here is the answer.\n> ').seen).toEqual(['working', 'done'])
  })
  it.each(['Run this command? [y/n]', '\u001b[1mAllow once\u001b[0m  Allow always  Reject once', 'Do you want to proceed?'])('approval-looking screen %j = working then needs', (screen) => {
    expect(run(screen).seen).toEqual(['working', 'needs'])
  })
  it('typing after an approval screen marks it seen', () => {
    const { seen, idle } = run('Run this command? [y/n]')
    idle.input('t', 'y')
    expect(seen).toEqual(['working', 'needs', 'seen'])
  })
  it('only the end of the screen counts: an old prompt scrolled away does not', () => {
    expect(run(`Allow once\n${'x'.repeat(TERMINAL_ACTIVITY.approvalTailChars + 50)}\nAll done.`).seen).toEqual(['working', 'done'])
  })
})
