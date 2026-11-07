import { basename, isAbsolute, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ACP_TURN } from './config.js'

/** One absolute path for a snapshot and for the change list. Relative paths resolve against the chat folder. An empty folder is left unresolved (never the process folder). */
export function resolvedChangePath(cwd: string, file: string): string {
  if (file === '') return file
  if (isAbsolute(file) || cwd === '') return file
  return resolve(cwd, file)
}

export interface PermissionChoice { optionId: string; name?: string | undefined; kind: string }

/**
 * The option to send back for Allow or Deny. Prefer the once-kinds, then any kind with that prefix,
 * then a reject whose name says so. Nothing offered stays unset (the caller cancels).
 * `always` prefers allow-always. Callers that keep "always" inside IDX pass `allow` instead.
 */
export function pickPermissionOption(
  options: readonly PermissionChoice[],
  decision: 'allow' | 'deny' | 'always',
): PermissionChoice | undefined {
  const byKind = (...kinds: string[]): PermissionChoice | undefined => {
    for (const k of kinds) { const o = options.find((x) => x.kind === k); if (o) return o }
    return undefined
  }
  const any = (prefix: string) => options.find((o) => o.kind.startsWith(prefix))
  const named = (word: RegExp) => options.find((o) => word.test(`${o.optionId} ${o.name}`))
  if (decision === 'deny') return byKind('reject_once', 'reject_always') ?? any('reject') ?? named(/\breject\b|\bdeny\b/i)
  if (decision === 'always') return byKind('allow_always', 'allow_once') ?? any('allow') ?? named(/\ballow\b|\bapprove\b|\baccept\b/i)
  return byKind('allow_once', 'allow_always') ?? any('allow') ?? named(/\ballow\b|\bapprove\b|\baccept\b/i)
}

/** The warning when this CLI cannot take pictures at all. One file is named. */
function pictureName(path: string | undefined): string {
  const name = path ? basename(path) : ''
  return name !== '' && name !== '.' && name !== '..' ? name : ''
}

export function picturesLeftOut(label: string, paths: readonly string[]): string {
  const name = paths.length === 1 ? pictureName(paths[0]) : ''
  if (name !== '') return ACP_TURN.imagesLeftOutOne.replaceAll('{cli}', label).replaceAll('{name}', name)
  return ACP_TURN.imagesLeftOut.replaceAll('{cli}', label)
}

/** The warning under a message when one or more pictures could not be read. */
export function unreadablePictures(paths: readonly string[]): string {
  if (paths.length > 1) return ACP_TURN.imageUnreadableMany.replaceAll('{n}', String(paths.length))
  const name = pictureName(paths[0]) || 'a picture'
  return ACP_TURN.imageUnreadable.replaceAll('{name}', name)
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
  let coveredUntil = -1
  for (const m of text.matchAll(re)) {
    if ((m.index ?? 0) < coveredUntil) continue
    const path = (m[2] ?? m[3] ?? '').trim()
    const atSign = text.indexOf('@' + path, m.index ?? 0)
    if (path === '' || !isAbsolute(path) || atSign < 0 || !(await isFile(path))) continue
    hits.push({ at: atSign, path })
    coveredUntil = atSign + 1 + path.length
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
