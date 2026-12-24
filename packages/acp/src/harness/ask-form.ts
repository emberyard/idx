import type { DriverElicitationValue, PermissionAnswer } from '@idx/protocol/driver'

/** An ACP `elicitation/create` request (form mode), the subset IDX reads. */
export interface AskForm {
  message: string
  toolCallId: string | undefined
  schema: Record<string, unknown>
  /** Set when every field is a choice (with or without "own words"): shown as the ordinary question card. */
  questions: Array<{ key: string; ownKey: string | undefined; question: string; header: string; multiSelect: boolean; options: Array<{ value: string; label: string; description: string }> }> | null
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {})
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const OWN = '_custom'

export function askForm(params: Obj): AskForm {
  const schema = obj(params.requestedSchema)
  const props = obj(schema.properties)
  const keys = Object.keys(props)
  const isOwn = (k: string): boolean => k.endsWith(OWN) && keys.includes(k.slice(0, -OWN.length))
  const questions = keys.filter((k) => !isOwn(k)).map((key) => {
    const p = obj(props[key])
    const multiSelect = p.type === 'array'
    const raw = multiSelect ? obj(p.items).anyOf : p.oneOf
    if (!Array.isArray(raw) || raw.length === 0) return null
    const title = str(p.title)
    return {
      key, ownKey: keys.includes(key + OWN) ? key + OWN : undefined, question: str(p.description) || title || str(params.message), header: title || 'Question', multiSelect,
      options: raw.map((o) => ({ value: str(obj(o).const), label: str(obj(o).title) || str(obj(o).const), description: str(obj(o).description) })),
    }
  })
  return {
    message: str(params.message), toolCallId: str(params.toolCallId) || undefined, schema,
    questions: questions.length > 0 && questions.every((q) => q !== null) ? questions : null,
  }
}

/** The person's answer as the CLI wants it. Words that are not one of the choices go in the question's own-words field; with no such field they are not sent. */
export function askAnswer(f: AskForm, a: PermissionAnswer): { action: 'accept' | 'decline' | 'cancel'; content?: Record<string, DriverElicitationValue> } {
  if (a.decision === 'elicitation') return a.action === 'accept' ? { action: 'accept', content: a.content ?? {} } : { action: a.action }
  if (a.decision !== 'allow' || !f.questions) return { action: 'decline' }
  const given = a.answers ?? {}
  const content: Record<string, DriverElicitationValue> = {}
  f.questions.forEach((q, i) => {
    const said = given[q.question] ?? (i === 0 && a.response ? a.response : undefined)
    if (said === undefined) return
    const picks: string[] = []
    const own: string[] = []
    // A multi-select answer may come joined with ", " (as Claude's cards send it): a joined text that is one option stays whole.
    const words = Array.isArray(said) ? said : q.multiSelect && !q.options.some((o) => o.label === said) ? said.split(', ') : [said]
    for (const w of words) { const o = q.options.find((x) => x.label === w || x.value === w); if (o) picks.push(o.value); else if (w.trim() !== '') own.push(w) }
    if (q.multiSelect) { if (picks.length > 0) content[q.key] = picks } else if (picks[0] !== undefined) content[q.key] = picks[0]
    if (own.length > 0 && q.ownKey !== undefined) content[q.ownKey] = own.join(', ')
  })
  return Object.keys(content).length > 0 ? { action: 'accept', content } : { action: 'decline' }
}
