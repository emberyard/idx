import { basename } from 'node:path'
import { CURSOR_CLI } from '@idx/protocol/config'
import type { DriverPermission, PermissionAnswer } from '@idx/protocol/driver'
import { AcpHarnessDriver, type AcpHarnessConfig, type AcpHarnessDeps, type HarnessHost, type RawSetup } from '@idx/acp'
import {
  CURSOR_MODES, blockedReply, classifySetup, cursorFailureText, describeModelOptions, isChatId, isIncludedModel, isRouterModel,
  launchArgs, parseModelId, pickIncludedModel, presentTool,
} from './cursor-map.js'

export type CursorDeps = Omit<AcpHarnessDeps, 'binaryPath' | 'cliVersion' | 'busyRetryMs'> & {
  /** The `cursor-agent` to spawn (host: the resolved path; throws CursorNotFound when there is none). */
  cursorPath: () => string | Promise<string>
  /** The installed CLI's build id (host: from `--version`), shown in the hint on an unexplained failure. */
  cursorVersion?: (() => string | undefined) | undefined
}

/** IDX-949: a `cursor/ask_question`. `options` maps each question's labels back to the ids Cursor wants in the answer. */
interface Question { id: string; prompt: string; multi: boolean; options: Array<{ id: string; label: string }> }

/** The answers are keyed by question text (as for Claude); Cursor wants option ids, in the `{ outcome: { outcome } }` shape of its docs (5 Nov 2026). Typed "Other" text has no id: it goes in the reason. */
function questionOutcome(questions: readonly Question[], answer: PermissionAnswer): unknown {
  if (answer.decision !== 'allow') return { outcome: { outcome: 'skipped', reason: 'The person chose not to answer.' } }
  const given = answer.answers ?? {}
  const answers: Array<{ questionId: string; selectedOptionIds: string[] }> = []
  const typed: string[] = []
  for (const question of questions) {
    const v = given[question.prompt]
    const labels = v === undefined ? [] : Array.isArray(v) ? v : [v]
    const ids: string[] = []
    for (const label of labels) {
      const hit = question.options.find((o) => o.label === label)
      if (hit) ids.push(hit.id)
      else typed.push(`${question.prompt}: ${label}`)
    }
    if (ids.length > 0) answers.push({ questionId: question.id, selectedOptionIds: ids })
  }
  if (answers.length === 0) return { outcome: { outcome: 'skipped', reason: typed.length > 0 ? `The person answered in their own words. ${typed.join('; ')}` : 'No choice was made.' } }
  return { outcome: { outcome: 'answered', answers } }
}

/** IDX-949: Cursor's multiple-choice question shows as the same question card as Claude's; the picks go back as option ids. */
function askQuestion(params: Record<string, unknown>, host: HarnessHost): Promise<unknown> {
  if (!host.turnOpen()) return Promise.resolve({ outcome: { outcome: 'cancelled' } })
  const raw = Array.isArray(params.questions) ? params.questions as Array<Record<string, unknown>> : []
  const questions: Question[] = raw.map((q, i) => ({
    id: String(q.id ?? i),
    prompt: String(q.prompt ?? ''),
    multi: q.allowMultiple === true,
    options: (Array.isArray(q.options) ? q.options as Array<Record<string, unknown>> : []).map((o) => ({ id: String(o.id ?? ''), label: String(o.label ?? o.id ?? '') })),
  }))
  if (questions.length === 0) return Promise.resolve({ outcome: { outcome: 'skipped', reason: 'The question had no choices.' } })
  const id = host.newId()
  const title = typeof params.title === 'string' && params.title.trim() !== '' ? params.title : undefined
  const permission: Omit<DriverPermission, 'sessionId'> = {
    id, tool: 'AskUserQuestion',
    input: { questions: questions.map((q) => ({ question: q.prompt, header: title ?? 'Question', multiSelect: q.multi, options: q.options.map((o) => ({ label: o.label, description: '' })) })) },
    suggestions: [], toolUseId: String(params.toolCallId ?? id), displayName: 'Question', allowAlways: false, defaultToNo: false, isQuestion: true,
  }
  return host.ask({
    permission, attention: 'question', cancelled: { outcome: { outcome: 'cancelled' } },
    answer: (a) => ({ result: questionOutcome(questions, a), resolvedAs: a.decision === 'allow' ? 'allow' : 'deny' }),
  })
}

function askPlan(params: Record<string, unknown>, host: HarnessHost): Promise<unknown> {
  if (!host.turnOpen()) return Promise.resolve({ outcome: 'cancelled' })
  const id = host.newId()
  return host.ask({
    permission: {
      id, tool: 'ExitPlanMode', input: { plan: String(params.plan ?? ''), ...(typeof params.name === 'string' ? { title: params.name } : {}) },
      suggestions: [], toolUseId: String(params.toolCallId ?? id), displayName: 'Plan', allowAlways: false, defaultToNo: false, isQuestion: false,
    },
    cancelled: { outcome: 'cancelled' },
    answer: (a) => ({ result: { outcome: a.decision === 'deny' ? 'rejected' : 'accepted' }, resolvedAs: a.decision === 'elicitation' ? 'cancelled' : a.decision }),
  })
}

/** Cursor's to-do list shows as the checklist step, one per turn. */
function todos(params: Record<string, unknown>, host: HarnessHost): void {
  const startedAt = host.turnStartedAt()
  const list = Array.isArray(params.todos) ? params.todos as Array<Record<string, unknown>> : []
  if (startedAt === undefined || list.length === 0) return
  const id = `cursor-plan:${startedAt}`
  const ts = host.now()
  const items = list.map((t) => ({ content: String(t.content ?? t.title ?? ''), activeForm: String(t.content ?? t.title ?? ''), status: String(t.status ?? 'pending') }))
  host.emit({ id, sessionId: host.sessionId, role: 'assistant', parts: [{ type: 'tool_use', id, name: 'TodoWrite', input: { todos: items } }], ts, partial: false })
  host.emit({ id: `tool:${id}`, sessionId: host.sessionId, role: 'tool', parts: [{ type: 'tool_result', id, output: '', isError: false }], ts })
}

/**
 * IDX-459 / IDX-1966: Cursor CLI over the Agent Client Protocol (`cursor-agent acp`), as a config of the shared harness.
 * Cursor reports no token usage over ACP (re-tested on 2026.10.22), so there is no usage line.
 * Design note and the evidence for every choice: docs/adapters/cursor.md.
 */
export const CURSOR_HARNESS: AcpHarnessConfig = {
  kind: 'cursor',
  label: 'Cursor',
  clientName: 'idx',
  acpProtocolVersion: CURSOR_CLI.acpProtocolVersion,
  args: ({ mode, resumeId }) => launchArgs(mode, resumeId),
  timing: {
    handshakeTimeoutMs: CURSOR_CLI.handshakeTimeoutMs, killGraceMs: CURSOR_CLI.killGraceMs, stopWaitExtraMs: CURSOR_CLI.stopWaitExtraMs,
    quietHintMs: CURSOR_CLI.quietHintMs, cancelGraceMs: CURSOR_CLI.cancelGraceMs,
  },
  // `--resume <chat id>`; the chat id is the first ACP session's id, then the id passed to `--resume`.
  capabilities: { midTurn: 'cancels', interrupt: true, resume: 'flag', images: true, acceptsContext: true, fork: false },
  providerIdIsSessionId: false,
  isResumeId: isChatId,
  models: {
    from: 'auto',
    switchWith: ['session/set_config_option', 'session/set_model', 'session/set_mode'],
    hidden: isRouterModel,
    describe: (m) => [m.description, describeModelOptions(parseModelId(m.id).options), isIncludedModel(m) ? CURSOR_CLI.copy.includedBadge : CURSOR_CLI.copy.meteredBadge].filter(Boolean).join(' · '),
    // Plan caveat: the person's pick wins; otherwise a model outside the included set is never left running silently.
    policy: {
      none: isRouterModel,
      allowed: isIncludedModel,
      preferred: pickIncludedModel,
      copy: {
        unknownList: CURSOR_CLI.copy.modelUnknown,
        switched: (name) => `Using ${name} (included in your plan).`,
        blocked: (current) => `${CURSOR_CLI.copy.noIncludedModel} (Cursor is set to ${current}.)`,
        picked: CURSOR_CLI.copy.meteredWarning,
      },
    },
  },
  modes: CURSOR_MODES,
  // IDX-515: 2026.10.22 has modes and three ways to name a model; 2026.01.23 lists its models as modes.
  setup: (raw: RawSetup) => ({ ...classifySetup(raw as Parameters<typeof classifySetup>[0]), modeConfigId: undefined }),
  // IDX-1411: Always binds the command the card shows. Cursor's allow-always is never forwarded (it would edit the person's permissions file).
  approvals: { kindFromRequest: true },
  present: presentTool,
  extensions: {
    // Cursor extension methods (cursor.com/docs/cli/acp). Newer builds only; response shapes are from the docs, not seen live.
    request: (method, params, host) => {
      if (method === 'cursor/create_plan') return askPlan(params, host)
      if (method === 'cursor/ask_question') return askQuestion(params, host)
      if (method === 'cursor/generate_image') {
        host.emit({ id: `img:${host.newId()}`, sessionId: host.sessionId, role: 'system', ts: host.now(), parts: [{ type: 'notice', kind: 'info', title: CURSOR_CLI.copy.imageDeclined, tone: 'warning' }] })
        return Promise.resolve({ outcome: 'rejected' })
      }
      return undefined
    },
    notification: (method, params, host) => {
      if (method !== 'cursor/update_todos') return false
      todos(params, host)
      return true
    },
  },
  copy: { quietHint: CURSOR_CLI.quietHint, signInHint: CURSOR_CLI.signInHint, updateHint: CURSOR_CLI.updateHint },
  classifyError: (message, bin) => cursorFailureText(message, basename(bin || CURSOR_CLI.binaryNames[0]!)),
  // Cursor reports a blocked account as ordinary reply text and still ends the turn normally.
  blockedReply: (text) => {
    const hit = blockedReply(text)
    return hit?.startsWith('Please sign in') ? 'Please sign in to continue' : hit
  },
}

export class CursorAcpDriver extends AcpHarnessDriver {
  constructor(sessionId: string, deps: CursorDeps) {
    const { cursorPath, cursorVersion, ...rest } = deps
    super(sessionId, CURSOR_HARNESS, { ...rest, binaryPath: cursorPath, cliVersion: cursorVersion })
  }
}
