import { basename, isAbsolute, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** One absolute path for a snapshot and for the change list. Relative paths resolve against the chat folder. */
export function resolvedChangePath(cwd: string, file: string): string {
  if (file === '') return file
  return isAbsolute(file) ? file : resolve(cwd === '' ? '.' : cwd, file)
}

export interface FileMention {
  path: string
  uri: string
  name: string
}

/**
 * `@/absolute/path` mentions that exist on disk become file URIs. Each match is removed by its index, from the end,
 * so a repeated path only drops the mention that was checked.
 */
export async function takeFileMentions(
  text: string,
  isFile: (path: string) => Promise<boolean>,
): Promise<{ body: string; mentions: FileMention[] }> {
  const hits: Array<{ at: number; path: string }> = []
  // A mention on its own line may contain spaces (`@/Users/r/notes for review.pdf`). An inline mention stops at a space.
  const re = /(?:^|\n)([ \t]*)@(\/[^\n]+)|(?:^|[ \t])@(\/\S+)/g
  for (const m of text.matchAll(re)) {
    const path = (m[2] ?? m[3] ?? '').trim()
    const atSign = text.indexOf('@' + path, m.index ?? 0)
    if (path !== '' && isAbsolute(path) && await isFile(path) && atSign >= 0) hits.push({ at: atSign, path })
  }
  let body = text
  const mentions: FileMention[] = []
  for (const h of [...hits].reverse()) {
    mentions.unshift({ path: h.path, uri: pathToFileURL(h.path).href, name: basename(h.path) })
    const token = `@${h.path}`
    body = body.slice(0, h.at) + body.slice(h.at + token.length)
  }
  return { body, mentions }
}
