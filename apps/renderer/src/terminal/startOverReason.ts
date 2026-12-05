import { START_OVER } from '@idx/protocol/config'
import { stripAnsi } from './copy-text.js'

export type StartOverReason = 'inUse' | 'noConversation' | 'otherAccount'

/** ticket 375: does the end of a terminal's output show the Claude CLI refusing to open the chat? */
export function startOverReason(tail: string): StartOverReason | null {
  const text = stripAnsi(tail)
  if (START_OVER.patterns.inUse.test(text)) return 'inUse'
  if (START_OVER.patterns.noConversation.test(text)) return 'noConversation'
  if (START_OVER.patterns.otherAccount.test(text)) return 'otherAccount'
  return null
}
