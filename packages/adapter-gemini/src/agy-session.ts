import { readFile } from 'node:fs/promises'

/** ~/.gemini/antigravity-cli/cache/last_conversations.json = { "<abs cwd>": "<uuid>" } (agy docs, commands/resume). */
export async function readLastConversations(file: string): Promise<Record<string, string>> {
  try {
    const j: unknown = JSON.parse(await readFile(file, 'utf8'))
    if (typeof j !== 'object' || j === null) return {}
    return Object.fromEntries(Object.entries(j).filter((e): e is [string, string] => typeof e[1] === 'string'))
  } catch {
    return {}
  }
}

export interface AgyWatchOptions { file: string; cwd: string; before: string | undefined; intervalMs: number; maxAttempts: number }

export function watchAgyConversation(o: AgyWatchOptions): { result: Promise<string | null>; cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined
  let cancelled = false
  let attempts = 0
  let settle: (v: string | null) => void = () => {}
  const result = new Promise<string | null>((r) => { settle = r })
  const tick = async (): Promise<void> => {
    if (cancelled) return
    attempts++
    const id = (await readLastConversations(o.file))[o.cwd]
    if (cancelled) return
    if (id !== undefined && id !== o.before) { settle(id); return }
    if (attempts >= o.maxAttempts) { settle(null); return }
    timer = setTimeout(() => void tick(), o.intervalMs)
  }
  timer = setTimeout(() => void tick(), o.intervalMs)
  return { result, cancel: () => { cancelled = true; clearTimeout(timer); settle(null) } }
}
