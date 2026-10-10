/** Subsystem E wire schemas: terminal.*, files.*, profile.list and their events (spec §5). */
import { z } from 'zod'

const id = z.string().min(1)
const cols = z.number().int().min(1).max(1000)
const rows = z.number().int().min(1).max(500)
const safeSessionId = z.string().regex(/^[A-Za-z0-9-]+$/)

export const SubsystemEOkSchema = z.object({ ok: z.literal(true) })

export const TerminalLaunchSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('shell') }),
  z.object({ type: z.literal('claude'), resumeId: safeSessionId.optional(), remoteControl: z.boolean().optional() }),
  z.object({ type: z.literal('claude-handoff'), sessionId: id, remoteControl: z.boolean().optional() }),
  z.object({ type: z.literal('command'), file: id, args: z.array(z.string()) }),
])
export const TerminalOpenParamsSchema = z.object({
  terminalId: id.optional(),
  projectId: id,
  cwd: id,
  cols,
  rows,
  profileId: id.optional(),
  launch: TerminalLaunchSchema.optional(),
})
export const TerminalOpenResultSchema = z.object({
  terminalId: id,
  replay: z.string(),
  replayEnd: z.number().int().nonnegative(),
  cols,
  rows,
  reattached: z.boolean(),
})
export const TerminalWriteParamsSchema = z.object({ terminalId: id, data: z.string() })
export const TerminalResizeParamsSchema = z.object({ terminalId: id, cols, rows })
export const TerminalCloseParamsSchema = z.object({ terminalId: id })
export const TerminalExitSchema = z.object({ exitCode: z.number().int(), signal: z.number().int().optional() })
export const TerminalDataEventSchema = z.object({
  terminalId: id,
  offset: z.number().int().nonnegative().optional(),
  data: z.string().optional(),
  exit: TerminalExitSchema.optional(),
  providerSessionId: z.string().optional(),
})

export const FileEntrySchema = z.object({
  path: z.string(), name: z.string(), kind: z.enum(['file', 'dir']),
  size: z.number().int().nonnegative(), mtimeMs: z.number(),
})
export const FilesTreeParamsSchema = z.object({ root: id, dir: z.string().default(''), depth: z.number().int().min(1).max(8).default(1) })
export const FilesTreeResultSchema = z.object({ root: z.string(), dir: z.string(), entries: z.array(FileEntrySchema), truncated: z.boolean() })
export const FilesReadParamsSchema = z.object({ root: id, path: id, as: z.enum(['text', 'base64']).default('text') })
export const FilesReadResultSchema = z.object({
  path: z.string(), size: z.number().int().nonnegative(),
  kind: z.enum(['text', 'binary', 'too_large']),
  encoding: z.enum(['utf8', 'base64']).optional(),
  content: z.string().optional(),
})
export const FilesWatchParamsSchema = z.object({ root: id, on: z.boolean() })
/** Named FsChange (not FileChange): driver.ts already exports a FileChange for diff stats. */
export const FsChangeSchema = z.object({ type: z.enum(['add', 'change', 'unlink', 'addDir', 'unlinkDir']), path: z.string() })
export const FilesChangedEventSchema = z.object({ root: z.string(), changes: z.array(FsChangeSchema) })
export const FilesRevealParamsSchema = z.object({ path: id, app: z.enum(['finder', 'cursor']) })

export const ProfileSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  label: z.string().min(1),
  provider: z.enum(['claude', 'gemini']),
  env: z.record(z.string(), z.string()),
  model: z.string().min(1).optional(), // an alias chosen from supportedModels() at runtime; never seeded
})
export const ProfilesFileSchema = z.object({ version: z.literal(1), profiles: z.array(ProfileSchema).min(1) })
export const ProfileListResultSchema = z.object({ profiles: z.array(ProfileSchema) })

export const SUBSYSTEM_E_METHODS = {
  'terminal.open': { params: TerminalOpenParamsSchema, result: TerminalOpenResultSchema },
  'terminal.write': { params: TerminalWriteParamsSchema, result: SubsystemEOkSchema },
  'terminal.resize': { params: TerminalResizeParamsSchema, result: SubsystemEOkSchema },
  'terminal.close': { params: TerminalCloseParamsSchema, result: SubsystemEOkSchema },
  'files.tree': { params: FilesTreeParamsSchema, result: FilesTreeResultSchema },
  'files.read': { params: FilesReadParamsSchema, result: FilesReadResultSchema },
  'files.watch': { params: FilesWatchParamsSchema, result: z.object({ watching: z.boolean() }) },
  'files.reveal': { params: FilesRevealParamsSchema, result: SubsystemEOkSchema },
  'profile.list': { params: z.object({}).optional(), result: ProfileListResultSchema },
} as const
export const SUBSYSTEM_E_EVENTS = {
  'terminal.data': TerminalDataEventSchema,
  'files.changed': FilesChangedEventSchema,
} as const

export type TerminalLaunch = z.infer<typeof TerminalLaunchSchema>
export type TerminalOpenParams = z.infer<typeof TerminalOpenParamsSchema>
export type TerminalOpenParamsInput = z.input<typeof TerminalOpenParamsSchema>
export type TerminalOpenResult = z.infer<typeof TerminalOpenResultSchema>
export type TerminalExit = z.infer<typeof TerminalExitSchema>
export type TerminalDataEvent = z.infer<typeof TerminalDataEventSchema>
export type FileEntry = z.infer<typeof FileEntrySchema>
export type FilesTreeParams = z.infer<typeof FilesTreeParamsSchema>
export type FilesTreeResult = z.infer<typeof FilesTreeResultSchema>
export type FilesReadParams = z.infer<typeof FilesReadParamsSchema>
export type FilesReadResult = z.infer<typeof FilesReadResultSchema>
export type FsChange = z.infer<typeof FsChangeSchema>
export type FilesChangedEvent = z.infer<typeof FilesChangedEventSchema>
export type FilesRevealParams = z.infer<typeof FilesRevealParamsSchema>
export type Profile = z.infer<typeof ProfileSchema>
export type ProfilesFile = z.infer<typeof ProfilesFileSchema>
