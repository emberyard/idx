const obj = (v: unknown): Record<string, unknown> | undefined => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : undefined)

const pick = (o: Record<string, unknown>, keys: string[]): string | undefined => {
  for (const k of keys) { const v = o[k]; if (typeof v === 'string' && v !== '') return v }
  return undefined
}

/** Model slugs from `agy models --output-format json` (shape undocumented: a list, or `{ models: [...] }`). */
export function parseAgyModels(stdout: string): Array<{ value: string; displayName: string; description: string }> {
  let j: unknown
  try { j = JSON.parse(stdout) } catch {
    // `agy models` prints `<id><TAB><name>` per line after a "Fetching…" line.
    const tabbed = stdout.split('\n').map((l) => l.split('\t')).filter((c) => c.length >= 2 && /^[A-Za-z0-9][\w.:/-]*$/.test(c[0]!.trim()))
    if (tabbed.length > 0) return tabbed.map((c) => ({ value: c[0]!.trim(), displayName: c.slice(1).join(' ').trim() || c[0]!.trim(), description: '' }))
    // Text fallback: one slug per line; a slug has a digit or dash (e.g. "gemini-3-pro"), never a trailing colon.
    return stdout.split('\n').map((l) => l.trim()).filter((l) => /^[A-Za-z0-9][\w.:/-]*[A-Za-z0-9]$/.test(l) && /[\d-]/.test(l))
      .map((v) => ({ value: v, displayName: v, description: '' }))
  }
  const list = Array.isArray(j) ? j : (obj(j)?.models as unknown[] | undefined) ?? []
  const out: Array<{ value: string; displayName: string; description: string }> = []
  for (const m of list) {
    if (typeof m === 'string') { out.push({ value: m, displayName: m, description: '' }); continue }
    const o = obj(m)
    if (!o) continue
    const value = pick(o, ['slug', 'id', 'model', 'name'])
    if (value === undefined) continue
    out.push({ value, displayName: pick(o, ['display_name', 'displayName', 'label', 'name']) ?? value, description: pick(o, ['description']) ?? '' })
  }
  return out
}

/** "1.3.3" from `agy --version`. */
export const parseAgyVersion = (stdout: string): string | undefined => /\d+\.\d+\.\d+[\w.-]*/.exec(stdout)?.[0]
