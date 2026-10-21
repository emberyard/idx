import { useEffect, useState } from 'react'
import { ATTENTION } from '#config'
import { useActions, useIdx } from '../store/context'
import { isUnread, selectActiveSessionId } from '../store/selectors'

/**
 * ticket 416: a finished reply is unread until the chat has been in front of a focused window for `seenAfterMs`, then it is seen: the
 * host's `done` attention item goes (the sidebar check, the tab check, the Dock badge and the window title all follow it). A reply
 * that arrives while he is looking at the chat is therefore marked seen at once; one that arrives in another chat waits for him.
 */
export function useMarkSeen(): void {
  const actions = useActions()
  const front = useIdx((s) => (s.view === 'chat' ? selectActiveSessionId(s) : null))
  const unread = useIdx((s) => (front !== null && isUnread(s, front)))
  const [focused, setFocused] = useState(() => document.hasFocus())
  useEffect(() => {
    const on = (): void => setFocused(true)
    const off = (): void => setFocused(false)
    window.addEventListener('focus', on)
    window.addEventListener('blur', off)
    return () => { window.removeEventListener('focus', on); window.removeEventListener('blur', off) }
  }, [])
  useEffect(() => {
    if (!front || !unread || !focused) return undefined
    const t = window.setTimeout(() => { void actions.dismissAttention(front) }, ATTENTION.seenAfterMs)
    return () => window.clearTimeout(t)
  }, [actions, front, unread, focused])
}
